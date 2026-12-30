// What players see when the host closes a session to new players, or removes them.
// See "Join page" under "Host tools" in docs/design/pickup.md.
import { expect, type Page } from "@playwright/test";
import {
  addPlayers,
  ageSession,
  button,
  callDatabase,
  comeBack,
  createSession,
  field,
  fillForm,
  getAsHost,
  heading,
  join,
  joinPath,
  main,
  removeByHost,
  saveEntry,
  setOpen,
  test,
  told,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const aster: Player = { name: "Aster", first: "Libero", second: "Middle", sub: true };
const REMOVED = "Your entry has been removed. If that's a mistake, ask the host.";
const CLOSED = "This session is closed to new players";
const ASK = "If you'd like to play, ask the host to add you.";

async function expectAsterTyped(page: Page) {
  await expect(field(page, "Your name")).toHaveValue("Aster");
  await expect(field(page, "First choice")).toHaveValue("libero");
  await expect(field(page, "Second choice")).toHaveValue("middle");
  await expect(field(page, "I'm willing to be a sub")).toBeChecked();
}

for (const way of ["coming back", "pressing Join"] as const) {
  test(`PICK-3 someone who had started the form keeps it when the session closes to new players (told by ${way})`, async ({
    page,
  }) => {
    const session = await createSession();
    await saveEntry(session, "other", "Bramble");
    await page.goto(joinPath(session));
    await fillForm(page, aster);
    await field(page, "I'm 18 or older").check();
    await field(page, "Your name").focus();
    await setOpen(session, false);
    await saveEntry(session, "other", "Bramble B");
    if (way === "coming back") await comeBack(page);
    else await button(page, "Join").click();

    await expect(told(page, /closed to new players/i)).toBeVisible();
    await expectAsterTyped(page);
    await expect(field(page, "I'm 18 or older")).toBeChecked();
    if (way === "coming back") await expect(field(page, "Your name")).toBeFocused();
    // The list agrees, and nothing was kept about someone who isn't in it.
    await expect(main(page)).toContainText("Bramble B");
    expect(await page.context().cookies()).toEqual([]);

    await setOpen(session, true);
    if (way === "coming back") {
      await comeBack(page);
      await expect(told(page, /closed to new players/i)).toHaveCount(0);
      await expectAsterTyped(page);
    }
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    expect((await getAsHost(session)).players).toHaveLength(2);
  });
}

test("PICK-3 PICK-6 being closed to new players is shown even if the session is also full", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 42);
  await setOpen(session, false);
  await page.goto(joinPath(session));
  await expect(heading(page, CLOSED)).toBeVisible();
  await expect(main(page)).toContainText(ASK);
  await expect(main(page)).toContainText("Filler 42");
  await expect(main(page)).not.toContainText(/session is full/i);
  await expect(button(page, "Join")).toHaveCount(0);

  await setOpen(session, true);
  await comeBack(page);
  await expect(heading(page, "This session is full")).toBeVisible();
  await expect(main(page)).not.toContainText(ASK);
});

test("PICK-3 PICK-7 the lineup is shown too when a session is closed to new players", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 5);
  await setOpen(session, false);
  const { error } = await callDatabase("save_pickup_teams", {
    p_host_token: session.hostToken,
    p_entries_version: (await getAsHost(session)).entriesVersion,
    p_placements: ["setter", "outside", "outside", "middle", "middle"].map((position) => ({
      team: 1,
      position,
      isSub: false,
    })),
  });
  expect(error).toBeNull();
  await page.goto(joinPath(session));
  await expect(heading(page, CLOSED)).toBeVisible();
  await expect(heading(page, "Lineup")).toBeVisible();
  await expect(main(page)).toContainText("Filler 5");
});

// What takes the place of the form for someone who can't join again.
const INSTEAD = {
  "closed to new players": { title: CLOSED, text: ASK },
  full: { title: "This session is full", text: "Every place is taken." },
};
for (const [state, { title, text }] of Object.entries(INSTEAD)) {
  test(`PICK-3 PICK-8 someone the host removed is told so when the session is ${state}`, async ({
    page,
  }) => {
    const session = await createSession();
    await join(page, session, aster);
    if (state !== "full") await setOpen(session, false);
    await removeByHost(session, "Aster");
    if (state === "full") await addPlayers(session, 42);
    await comeBack(page);
    await expect(heading(page, title)).toBeVisible();
    const [message, below] = [page.getByText(REMOVED), main(page).getByText(text)];
    await expect(message).toBeVisible();
    expect((await message.boundingBox())!.y).toBeLessThan((await below.boundingBox())!.y);
    await expect(button(page, "Join")).toHaveCount(0);
    await expect(button(page, "Change my entry")).toHaveCount(0);
  });
}

for (const way of ["coming back", "saving"] as const) {
  test(`PICK-8 someone changing an entry that the host removes keeps what they typed (told by ${way})`, async ({
    page,
  }) => {
    const session = await createSession();
    await join(page, session, { ...aster, name: "Aster A" });
    await button(page, "Change my entry").click();
    await field(page, "Your name").fill("Aster");
    await setOpen(session, false);
    await removeByHost(session, "Aster A");
    if (way === "coming back") await comeBack(page);
    else await button(page, "Save changes").click();
    await expect(page.getByText(REMOVED)).toBeVisible();
    await expect(told(page, /closed to new players/i)).toBeVisible();
    await expectAsterTyped(page);
    expect((await getAsHost(session)).players).toEqual([]);

    await setOpen(session, true);
    await comeBack(page);
    await expect(told(page, /closed to new players/i)).toHaveCount(0);
    await expectAsterTyped(page);
    await field(page, "I'm 18 or older").check();
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
    await expect(page.getByText(REMOVED)).toHaveCount(0);
  });
}

test("PICK-8 only someone else's removal is explained", async ({ page }) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Remove my entry").click();
  await button(page, "Yes, remove me").click();
  await expect(heading(page, "Join this pickup session")).toBeVisible();
  await expect(page.getByText("Your entry has been removed.")).toHaveCount(0);
  await saveEntry(session, "other", "Bramble");
  await comeBack(page);
  await expect(main(page)).toContainText("Bramble");
  await expect(page.getByText("Your entry has been removed.")).toHaveCount(0);

  // After joining again on the same page, it's news once more.
  await fillForm(page, aster);
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
  await removeByHost(session, "Aster");
  await comeBack(page);
  await expect(page.getByText(REMOVED)).toBeVisible();
});

test("PICK-6 Keep my entry after the session closed shows that it isn't available", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, aster);
  await button(page, "Remove my entry").click();
  await ageSession(session, 7 * 24);
  await button(page, "Yes, remove me").click();
  await expect(told(page, "This session isn't available")).toBeVisible();
  await button(page, "Keep my entry").click();
  await expect(heading(page, "This session isn't available")).toBeVisible();
  await expect(heading(page, "You're in")).toHaveCount(0);
});
