// Adding, changing and removing players as the host, and closing a session to new
// players. See "Host tools" in docs/design/pickup.md.
import { expect } from "@playwright/test";
import {
  PLAYER_ID,
  addByHost,
  addPlayers,
  button,
  callDatabase,
  comeBack,
  createSession,
  expectFieldError,
  expectFocusKept,
  expectNoOtherTeams,
  field,
  fillHostForm,
  getAsHost,
  heading,
  hostForm,
  hostList,
  hostPath,
  join,
  joinPath,
  main,
  pageSource,
  removeByHost,
  saveEntry,
  setOpen,
  startAdding,
  startChanging,
  test,
  told,
  visibleText,
  type Player,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const FILL = "Fill (any position)";
const marlowe: Player = { name: "Marlowe", first: "Setter", second: "Outside", sub: true };
const nettle: Player = { name: "Nettle", first: FILL };
const REMOVED = "Your entry has been removed. If that's a mistake, ask the host.";

test("PICK-3 PICK-9 the host adds several people in a row", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await expect(field(page, "Name")).toHaveCount(0);
  await button(page, "Add a player").click();
  const form = hostForm(page, "add");
  await expect(form).toContainText(/can't change/i);
  await expect(form).toContainText(/check with them/i);
  // These people aren't the ones reading the form.
  for (const label of ["Your name", "I'm willing to be a sub", "I'm 18 or older"]) {
    await expect(field(page, label)).toHaveCount(0);
  }

  for (const [number, player] of [marlowe, nettle, { ...marlowe, name: "Fern" }].entries()) {
    // The form is as good as new each time, and asks about age for everyone.
    await expect(field(page, "Name")).toHaveValue("");
    await expect(field(page, "First choice")).toHaveValue("");
    await expect(field(page, "Second choice")).toHaveValue("");
    await expect(field(page, "Willing to be a sub")).not.toBeChecked();
    await expect(field(page, "They're 18 or older")).not.toBeChecked();
    await fillHostForm(form, player);
    await field(page, "They're 18 or older").check();
    if (number === 1) await field(page, "Name").press("Enter");
    else await button(page, "Add player").click();

    // Only the last one is news.
    await expect(form.getByText(/ added\.$/)).toHaveText(`${player.name} added.`);
    await expect(field(page, "Name")).toBeFocused();
    await expect(heading(page, `Players (${number + 1})`)).toBeVisible();
  }
  await expect(hostList(page).nth(0)).toContainText("Marlowe");
  await expect(hostList(page).nth(0)).toContainText("Setter, then Outside");
  await expect(hostList(page).nth(0)).toContainText("Willing to be a sub");
  await expect(hostList(page).nth(1)).toContainText("Nettle");

  const { players } = await getAsHost(session);
  const saved = { id: PLAYER_ID, placement: null };
  const choices = { firstChoice: "setter", secondChoice: "outside", willingToSub: true };
  expect(players).toEqual([
    { ...saved, name: "Marlowe", ...choices },
    { ...saved, name: "Nettle", firstChoice: "fill", secondChoice: null, willingToSub: false },
    { ...saved, name: "Fern", ...choices },
  ]);
  expect(new Set(players.map(({ id }: { id: string }) => id)).size).toBe(3);

  await form.getByRole("button", { name: "Done", exact: true }).click();
  await expect(field(page, "Name")).toHaveCount(0);
  await expect(button(page, "Add a player")).toBeVisible();
});

test("PICK-3 PICK-9 mistakes while adding are explained, and nothing typed is lost", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await button(page, "Add a player").click();
  await button(page, "Add player").click();
  await expectFieldError(field(page, "Name"));
  await expectFieldError(field(page, "First choice"));
  await expectFieldError(field(page, "They're 18 or older"));

  // Everything is right except the age.
  await fillHostForm(hostForm(page, "add"), marlowe);
  await button(page, "Add player").click();
  await expectFieldError(field(page, "They're 18 or older"));
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await expect(field(page, "First choice")).toHaveValue("setter");
  await expect(field(page, "Second choice")).toHaveValue("outside");
  await expect(field(page, "Willing to be a sub")).toBeChecked();
  expect((await getAsHost(session)).players).toEqual([]);

  await field(page, "They're 18 or older").check();
  await field(page, "Name").fill("q".repeat(41));
  await button(page, "Add player").click();
  await expectFieldError(field(page, "Name"));
  await expect(field(page, "Name")).toHaveValue("q".repeat(41));
  await expect(field(page, "They're 18 or older")).toBeChecked();

  // A second choice from before switching to Fill doesn't get in the way.
  await field(page, "Name").fill("Marlowe");
  await field(page, "First choice").selectOption({ label: FILL });
  await expect(field(page, "Second choice")).toBeHidden();
  await button(page, "Add player").click();
  await expect(page.getByText("Marlowe added.")).toBeVisible();
  expect((await getAsHost(session)).players).toMatchObject([
    { name: "Marlowe", firstChoice: "fill", secondChoice: null },
  ]);
});

test("PICK-3 PICK-4 seven friends, two of them without a phone, get one lineup", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player, visitor] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  for (const [name, first, second] of [
    ["Bramble", "outside", "middle"],
    ["Clover", "outside", "middle"],
    ["Dahlia", "middle", "outside"],
    ["Gorse", "opposite", "setter"],
  ]) {
    expect((await saveEntry(session, name, name, first, second)).error).toBeNull();
  }

  await host.goto(hostPath(session));
  await expect(main(host)).toContainText("One team of 5.");
  await startAdding(host, { name: "Marlowe", first: "Middle", second: "Opposite" });
  await button(host, "Add player").click();
  await expect(host.getByText("Marlowe added.")).toBeVisible();
  await fillHostForm(hostForm(host, "add"), { name: "Nettle", first: "Libero", second: FILL });
  await field(host, "They're 18 or older").check();
  await button(host, "Add player").click();
  await expect(host.getByText("Nettle added.")).toBeVisible();
  await expect(main(host)).toContainText("One team of 7.");
  await expectNoOtherTeams(host);

  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  await expectNoOtherTeams(host);
  // Everyone can have their first choice, so there is only one best lineup.
  const places = (await getAsHost(session)).players.map(
    (one: { name: string; placement: { position: string } }) =>
      `${one.name}: ${one.placement.position}`,
  );
  expect(places).toEqual([
    "Aster: setter",
    "Bramble: outside",
    "Clover: outside",
    "Dahlia: middle",
    "Gorse: opposite",
    "Marlowe: middle",
    "Nettle: libero",
  ]);

  await comeBack(player);
  await visitor.goto(joinPath(session));
  await expect(main(player)).toContainText("You're playing Setter");
  for (const page of [player, visitor]) {
    await expect(heading(page, "Lineup")).toBeVisible();
    await expect(main(page)).toContainText(/Middle\s+Dahlia\s+Marlowe\s+Opposite\s+Gorse\s+Libero\s+Nettle/, {
      useInnerText: true,
    });
    await expectNoOtherTeams(page);
  }
});

test("PICK-3 PICK-4 someone added after the lineup was made has no place until a reshuffle", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 6);
  await page.goto(hostPath(session));
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  const outdated = page.getByText("The players have changed since. Reshuffle to include everyone.");

  // A new name is only a new name.
  await startChanging(page, 1);
  await hostForm(page, "change").getByLabel("Name", { exact: true }).fill("Renamed");
  await button(page, "Save changes").click();
  await expect(hostList(page).nth(0)).toContainText("Renamed");
  await expect(outdated).toHaveCount(0);

  await startAdding(page, marlowe);
  await button(page, "Add player").click();
  await expect(page.getByText("Marlowe added.")).toBeVisible();
  await expect(outdated).toBeVisible();
  await expect(main(page)).toContainText(/Not placed yet\s*Marlowe/);
  await button(page, "Reshuffle").click();
  await expect(outdated).toHaveCount(0);
  await expect(main(page)).not.toContainText("Not placed yet");
  expect((await getAsHost(session)).teamsStatus).toBe("current");
});

test("PICK-3 PICK-8 the host changes and removes someone who joined on their own phone", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  await saveEntry(session, "first", "Bramble");
  await join(player, session, marlowe);
  await host.goto(hostPath(session));

  await startChanging(host, 2);
  const form = hostForm(host, "change");
  await expect(form).toHaveCount(1);
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Marlowe");
  await expect(field(host, "First choice")).toHaveValue("setter");
  await expect(field(host, "Second choice")).toHaveValue("outside");
  await expect(field(host, "Willing to be a sub")).toBeChecked();
  await expect(field(host, "They're 18 or older")).toHaveCount(0);
  await fillHostForm(form, { name: "Marlowe B", first: "Libero", second: "Middle" });
  await button(host, "Save changes").click();
  await expect(form).toHaveCount(0);
  await expect(hostList(host).nth(1)).toContainText("Marlowe B");
  await expect(hostList(host).nth(1)).toContainText("Libero, then Middle");
  await expect(hostList(host).nth(0)).toContainText("Bramble");

  // The player sees it, and can still make changes of their own.
  await comeBack(player);
  await expect(main(player)).toContainText("Libero, then Middle");
  await expect(heading(player, "You're in")).toBeVisible();
  await button(player, "Change my entry").click();
  await expect(field(player, "Your name")).toHaveValue("Marlowe B");
  await field(player, "Your name").fill("Marlowe C");
  await button(player, "Save changes").click();
  await expect(heading(player, "You're in")).toBeVisible();

  // Removing asks first. The page doesn't know the new name yet.
  await startChanging(host, 2);
  await button(host, "Remove player").click();
  await expect(main(host)).toContainText("Remove Marlowe B?");
  await button(host, "Keep player").click();
  await expect(button(host, "Yes, remove")).toHaveCount(0);
  expect((await getAsHost(session)).players).toHaveLength(2);
  const remove = button(host, "Remove player");
  const change = hostList(host).nth(1).getByRole("button", { name: "Change", exact: true });
  await expect(remove.or(change)).toBeVisible();
  if (await change.isVisible()) await change.click();
  await remove.click();
  await button(host, "Yes, remove").click();
  await expect(heading(host, "Players (1)")).toBeVisible();
  await expect(hostList(host)).toHaveCount(1);
  await expect(hostList(host)).toContainText("Bramble");

  // The player is told, and may join again.
  await comeBack(player);
  await expect(heading(player, "Join this pickup session")).toBeVisible();
  const message = player.getByText(REMOVED);
  await expect(message).toBeVisible();
  const [top, below] = [await message.boundingBox(), await field(player, "Your name").boundingBox()];
  expect(top!.y).toBeLessThan(below!.y);
  await fillAndJoin(player);
  await expect(message).toHaveCount(0);
  expect((await getAsHost(session)).players).toHaveLength(2);
});

async function fillAndJoin(page: Parameters<typeof field>[0]) {
  await field(page, "Your name").fill("Marlowe");
  await field(page, "First choice").selectOption({ label: FILL });
  await field(page, "I'm 18 or older").check();
  await button(page, "Join").click();
  await expect(heading(page, "You're in")).toBeVisible();
}

test("PICK-3 closing to new players and opening again is seen from both sides", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player, visitor] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  await join(player, session, marlowe);
  await visitor.goto(joinPath(session));
  await host.goto(hostPath(session));
  const open = host.getByText("Players can join with this link.");
  const closed = host.getByText("Closed to new players. You can still add people yourself.");
  await expect(open).toBeVisible();
  await expect(closed).toHaveCount(0);

  // It belongs with the join link, not with the private one.
  const top = async (target: ReturnType<typeof field>) => (await target.boundingBox())!.y;
  const close = button(host, "Close to new players");
  expect(await top(close)).toBeGreaterThan(await top(field(host, "Join link")));
  expect(await top(close)).toBeLessThan(await top(field(host, "Host link")));

  await close.click();
  await expect(closed).toBeVisible();
  await expect(open).toHaveCount(0);
  await expect(button(host, "Close to new players")).toHaveCount(0);
  await expect(button(host, "Open to new players")).toBeVisible();
  await expectFocusKept(host);

  await comeBack(visitor);
  await expect(heading(visitor, "This session is closed to new players")).toBeVisible();
  await expect(main(visitor)).toContainText("If you'd like to play, ask the host to add you.");
  await expect(main(visitor)).toContainText("Marlowe");
  await expect(field(visitor, "Your name")).toHaveCount(0);
  await expect(button(visitor, "Join")).toHaveCount(0);

  // The host still can, and people who have joined notice nothing.
  await startAdding(host, nettle);
  await button(host, "Add player").click();
  await expect(host.getByText("Nettle added.")).toBeVisible();
  await comeBack(player);
  await expect(heading(player, "Players (2)")).toBeVisible();
  await expect(heading(player, "You're in")).toBeVisible();
  await expect(main(player)).not.toContainText(/closed to new players/i);
  await button(player, "Change my entry").click();
  await field(player, "Your name").fill("Marlowe B");
  await button(player, "Save changes").click();
  await expect(heading(player, "You're in")).toBeVisible();
  await expect(main(player)).toContainText("Marlowe B");

  // It is the same after opening the page again.
  await host.reload();
  await expect(closed).toBeVisible();
  await button(host, "Open to new players").click();
  await expect(open).toBeVisible();
  await expect(button(host, "Close to new players")).toBeVisible();
  await comeBack(visitor);
  await expect(heading(visitor, "Join this pickup session")).toBeVisible();
  await fillAndJoin(visitor);
  expect((await getAsHost(session)).players).toHaveLength(3);
});

test("PICK-6 with 42 players nobody can be added, and a full session can still be managed", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(hostPath(session));
  await expect(page.getByText("This session is full.")).toHaveCount(0);
  await startAdding(page, marlowe);
  await button(page, "Add player").click();
  await expect(heading(page, "Players (42)")).toBeVisible();
  await expect(page.getByText("This session is full.").first()).toBeVisible();
  await expectFocusKept(page);

  await page.reload();
  await expect(page.getByText("This session is full.")).toBeVisible();
  await expect(button(page, "Add a player")).toHaveCount(0);
  await startChanging(page, 42);
  await field(page, "Name").fill("Marlowe B");
  await button(page, "Save changes").click();
  await expect(hostList(page).nth(41)).toContainText("Marlowe B");
  await startChanging(page, 42);
  await button(page, "Remove player").click();
  await button(page, "Yes, remove").click();
  await expect(heading(page, "Players (41)")).toBeVisible();
  await expect(button(page, "Add a player")).toBeVisible();
  await expect(page.getByText("This session is full.")).toHaveCount(0);
});

test("PICK-6 a session that fills up while the host is adding someone is explained", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await addPlayers(session, 42);
  await button(page, "Add player").click();
  await expect(told(page, /full/i)).toBeVisible();
  await expect(heading(page, "Players (42)")).toBeVisible();
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await expect(field(page, "Second choice")).toHaveValue("outside");
  await expect(field(page, "They're 18 or older")).toBeChecked();
  expect(JSON.stringify(await getAsHost(session))).not.toContain("Marlowe");

  await removeByHost(session, "Filler 1");
  await button(page, "Add player").click();
  await expect(hostList(page).filter({ hasText: "Marlowe" })).toHaveCount(1);
});

test("PICK-7 the join side never shows who the host added, their choices or any ID", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [player, visitor] = await Promise.all([newPerson(), newPerson()]);
  await join(player, session, marlowe);
  /** What the page is made of, with words that come and go counted. */
  const look = async (page: typeof player) => {
    const source = await pageSource(page.context(), joinPath(session));
    expect(source).toContain("Nettle");
    expect(source).not.toContain(session.hostToken);
    for (const { id } of (await getAsHost(session)).players) expect(source).not.toContain(id);
    return ["setter", "outside", "middle", "opposite", "libero", "sub\\W{0,6}true"].map(
      (word) => source.match(new RegExp(word, "gi"))?.length ?? 0,
    );
  };
  const id = "11111111-1111-4111-8111-111111111111";
  expect(await addByHost(session, "Nettle", "fill", null, false, id)).toBeNull();
  const before = await Promise.all([look(player), look(visitor)]);
  expect(await addByHost(session, "Nettle", "opposite", "libero", true, id)).toBeNull();
  expect(await Promise.all([look(player), look(visitor)])).toEqual(before);

  await visitor.goto(joinPath(session));
  for (const tool of ["Add a player", "Change", "Close to new players"]) {
    await expect(button(visitor, tool)).toHaveCount(0);
  }
});

test("PICK-3 a name containing HTML is shown as plain text by the host's tools", async ({
  page,
}) => {
  const name = `<b>Fen</b> & "Tib"`;
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, { ...nettle, name });
  await button(page, "Add player").click();
  await expect(page.getByText(`${name} added.`)).toBeVisible();
  await startChanging(page, 1);
  await button(page, "Remove player").click();
  expect(await visibleText(page)).toContain(`Remove ${name}?`);
  await expect(page.locator("b", { hasText: "Fen" })).toHaveCount(0);
});

test("PICK-3 someone the host added can also join on their own phone, and is then listed twice", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  await addByHost(session, "Marlowe", "middle", "fill");
  await join(player, session, marlowe);
  await host.goto(hostPath(session));
  await expect(hostList(host).filter({ hasText: "Marlowe" })).toHaveCount(2);

  await startChanging(host, 1);
  await button(host, "Remove player").click();
  await button(host, "Yes, remove").click();
  await expect(heading(host, "Players (1)")).toBeVisible();
  await comeBack(player);
  await expect(heading(player, "Players (1)")).toBeVisible();
  await expect(heading(player, "You're in")).toBeVisible();
  await expect(player.getByText(REMOVED)).toHaveCount(0);
});

test("PICK-6 the host and players adding at the same moment cannot go over 42", async () => {
  const session = await createSession();
  await addPlayers(session, 36);
  const errors = await Promise.all(
    Array.from({ length: 20 }, async (_, index) =>
      index % 2 === 0
        ? addByHost(session, `Added ${index}`)
        : (await saveEntry(session, `rush-${index}`, `Rush ${index}`)).error,
    ),
  );
  expect(errors.filter((error) => error === null)).toHaveLength(6);
  expect(new Set(errors)).toEqual(new Set([null, "session_full"]));
  expect((await getAsHost(session)).players).toHaveLength(42);
});

test("PICK-3 adding one person several times at the same moment adds them once", async () => {
  const session = await createSession();
  const id = "11111111-1111-4111-8111-111111111111";
  const errors = await Promise.all(
    Array.from({ length: 10 }, () => addByHost(session, "Marlowe", "fill", null, false, id)),
  );
  expect(errors).toEqual(Array(10).fill(null));
  expect((await getAsHost(session)).players).toMatchObject([{ id, name: "Marlowe" }]);
});

test("QUAL-3 an ID that makes no sense changes nothing", async () => {
  const session = await createSession();
  await addPlayers(session, 2);
  const before = await getAsHost(session);
  for (const id of ["", "1", "not-an-id", "%", "' or true --", {}, [before.players[0].id, "x"]]) {
    const args = { p_host_token: session.hostToken, p_player_id: id };
    const entry = { p_name: "Fen", p_first_choice: "fill", p_second_choice: null, p_willing_to_sub: false };
    const answers = await Promise.all([
      callDatabase("remove_pickup_player", args),
      callDatabase("change_pickup_player", { ...args, ...entry }),
      callDatabase("add_pickup_player", { ...args, ...entry, p_is_adult: true }),
    ]);
    // A missing function would also fail, but that is no protection.
    for (const { ok, error } of answers) {
      expect(ok, JSON.stringify(id)).toBe(false);
      expect(error).not.toMatch(/could not find the function/i);
    }
  }
  expect(await getAsHost(session)).toEqual(before);
});

test("PICK-3 someone who removes their own entry while it is closed to new players can't rejoin", async ({
  page,
}) => {
  const session = await createSession();
  await join(page, session, marlowe);
  await setOpen(session, false);
  await button(page, "Remove my entry").click();
  await button(page, "Yes, remove me").click();
  // They did this themselves, so nobody needs to tell them.
  await expect(heading(page, "This session is closed to new players")).toBeVisible();
  await expect(page.getByText("Your entry has been removed.")).toHaveCount(0);
  await expect(button(page, "Join")).toHaveCount(0);
  expect((await getAsHost(session)).players).toEqual([]);
});
