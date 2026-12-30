// What the host is told when the players changed, or a request makes no sense.
import { expect } from "@playwright/test";
import { holdReplies, press, withBreakableDatabase } from "./breaking";
import {
  addPlayers,
  ageSession,
  button,
  callDatabase,
  createSession,
  field,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  main,
  saveEntry,
  test,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

/** Removes one of the players that `addPlayers` added, counting from 0. */
const removeFiller = (session: Session, index: number) =>
  callDatabase("remove_pickup_entry", {
    p_join_code: session.joinCode,
    p_device_token: `filler-${index}`.padEnd(40, "-"),
  });

test("PICK-4 a number of teams that has become impossible is explained, and nothing is saved", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 14);
  await page.goto(hostPath(session));
  await field(page, "Number of teams").selectOption({ label: "1 team of 14" });
  await addPlayers(session, 15);
  await button(page, "Assign positions").click();
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveText(
    "That number of teams isn't possible anymore. Choose again.",
  );
  await expect(heading(page, "Players (15)")).toBeVisible();
  await expect(field(page, "Number of teams").locator("option:checked")).toHaveText(
    "2 teams of 8 and 7",
  );
  expect((await getAsHost(session)).teamsStatus).toBeNull();

  await button(page, "Assign positions").click();
  await expect(heading(page, "Team 2")).toBeVisible();
  await expect(page.getByRole("status").filter({ hasText: "The teams are ready." })).toHaveCount(1);
});

test("PICK-6 QUAL-2 when too few players are left, focus moves to the reason", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 5);
  await page.goto(hostPath(session));
  await expect(button(page, "Assign positions")).toBeVisible();
  await removeFiller(session, 0);
  await press(page, "Assign positions");
  await expect(page.getByText("You need at least 5 players. 1 more to go.")).toBeFocused();
  await expect(button(page, "Assign positions")).toHaveCount(0);
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveCount(0);
});

test("PICK-4 the host is told after 3 tries that the players keep changing", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await addPlayers(session, 5);
  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, _setLink, _address, beforeCalls) => {
      await page.goto(site + hostPath(session));
      let tries = 0;
      beforeCalls(async (name) => {
        if (name === "save_pickup_teams") await saveEntry(session, `rush-${++tries}`, "Rush");
      });
      await button(page, "Assign positions").click();
      await expect(
        page.getByText("The players keep changing. Please try again."),
      ).toBeVisible();
      expect(tries).toBe(3);
      await expect(heading(page, "Players (8)")).toBeVisible();
    },
  );
});

test("PICK-4 QUAL-3 asking the server for teams with bad arguments changes nothing", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 12);
  await page.goto(hostPath(session));
  const sent = page.waitForRequest((request) => request.method() === "POST");
  await button(page, "Assign positions").click();
  const headers = await (await sent).allHeaders();
  await expect(heading(page, "Team 2")).toBeVisible();
  const before = await getAsHost(session);

  const impossible = "That number of teams isn't possible anymore";
  const unavailable = "This session isn't available";
  for (const [body, answer] of [
    ["[]", unavailable],
    ["[null,2]", unavailable],
    [`["${session.joinCode}",2]`, unavailable],
    [`["${session.hostToken}"]`, impossible],
    [`["${session.hostToken}","2"]`, impossible],
    [`["${session.hostToken}",[2]]`, impossible],
    [`["${session.hostToken}",3]`, impossible],
    [`["${session.hostToken}",1.5]`, impossible],
    [`["${session.hostToken}",1e99]`, impossible],
  ]) {
    const response = await page.context().request.post(hostPath(session), {
      headers: {
        "next-action": headers["next-action"],
        accept: "text/x-component",
        origin: new URL(page.url()).origin,
        "content-type": "text/plain;charset=UTF-8",
      },
      data: body,
    });
    expect(response.status(), body).toBe(200);
    expect(await response.text(), body).toContain(answer);
  }
  expect(await getAsHost(session)).toEqual(before);
  await expect(main(page)).toContainText("Reshuffle");
});

test("PICK-4 when only one team is possible now, the host isn't asked to choose", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 10);
  await page.goto(hostPath(session));
  await removeFiller(session, 0);
  await button(page, "Assign positions").click();
  await expect(page.getByRole("alert").filter({ hasText: /\w/ })).toHaveText(
    "Only one team is possible now.",
  );
  await expect(main(page)).toContainText("One team of 9.");
  await expect(button(page, "Assign positions")).toBeFocused();
});

test("PICK-4 a message about the number of teams goes when it no longer fits the group", async ({
  page,
}) => {
  const session = await createSession();
  const message = page.getByRole("alert").filter({ hasText: /\w/ });
  const onlyOne = "Only one team is possible now.";
  const impossible = "That number of teams isn't possible anymore. Choose again.";
  /** Brings the page up to date, and waits until it is. */
  const update = async (playerCount: number) => {
    await button(page, "Refresh").click();
    await expect(heading(page, `Players (${playerCount})`)).toBeVisible();
  };
  await addPlayers(session, 10);
  await page.goto(hostPath(session));
  await removeFiller(session, 0);
  await button(page, "Assign positions").click();
  await expect(message).toHaveText(onlyOne);
  await removeFiller(session, 1);
  await update(8);
  await expect(message).toHaveText(onlyOne);
  await addPlayers(session, 10);
  await update(10);
  await expect(field(page, "Number of teams")).toBeVisible();
  await expect(message).toHaveCount(0);
  // It was about an earlier press, so it doesn't come back by itself.
  await removeFiller(session, 0);
  await update(9);
  await expect(message).toHaveCount(0);

  await addPlayers(session, 15);
  await update(15);
  await field(page, "Number of teams").selectOption("3");
  await removeFiller(session, 0);
  await button(page, "Assign positions").click();
  await expect(message).toHaveText(impossible);
  await removeFiller(session, 1);
  await update(13);
  await expect(message).toHaveText(impossible);
  await addPlayers(session, 15);
  await update(15);
  await expect(message).toHaveCount(0);

  await field(page, "Number of teams").selectOption("3");
  await removeFiller(session, 0);
  await button(page, "Assign positions").click();
  await expect(message).toHaveText(impossible);
  for (let index = 1; index < 6; index++) await removeFiller(session, index);
  await update(9);
  await expect(main(page)).toContainText("One team of 9.");
  await expect(message).toHaveCount(0);
});

test("PICK-4 the host isn't told to reshuffle when there are too few players for it", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 5);
  await page.goto(hostPath(session));
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  await removeFiller(session, 0);
  await page.reload();
  await expect(main(page)).toContainText("The players have changed since.");
  await expect(main(page)).not.toContainText("Reshuffle");
});

test("PICK-6 pressing the button after the session closed shows that it isn't available", async ({
  page,
}) => {
  const session = await createSession();
  await addPlayers(session, 7);
  await page.goto(hostPath(session));
  await expect(button(page, "Assign positions")).toBeVisible();
  await ageSession(session, 7 * 24);
  await button(page, "Assign positions").click();
  await expect(heading(page, "This session isn't available")).toBeVisible();
  await expect(page).toHaveTitle("This session isn't available | VolleyFlex");
  await expect(heading(page, "Your pickup session")).toHaveCount(0);
});

test("PICK-4 after assigning, the host is asked to tell everyone", async ({ page }) => {
  const tell = "Tell everyone to open the join link again to see where they play.";
  const session = await createSession();
  await addPlayers(session, 7);
  await page.goto(hostPath(session));
  await expect(main(page)).not.toContainText(tell);
  await button(page, "Assign positions").click();
  await expect(main(page)).toContainText(tell);
  await expect(main(page)).toContainText("Everyone with the join link can see the result.");
});

test("PICK-4 PICK-7 a player always sees at the top how things stand", async ({ newPerson }) => {
  const session = await createSession();
  const [player, late, host] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  /** The text above the list of players or the lineup. */
  const top = async (page: typeof player) =>
    (await main(page).innerText()).split(/^(?:Players \(|\d+ players)/m)[0];

  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  expect(await top(player)).toContain(
    "The host will assign positions. Come back to this page to see yours.",
  );
  await addPlayers(session, 6);
  await host.goto(hostPath(session));
  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  await player.reload();
  expect(await top(player)).toContain("You're playing Setter");
  expect(await top(player)).not.toMatch(/The host will|have changed/);

  await join(late, session, { name: "Ivy", first: "Middle", second: "Outside" });
  expect(await top(late)).toContain("You don't have a place yet. The host needs to reshuffle.");
  await player.reload();
  expect(await top(player)).toMatch(
    /You're playing Setter\s+The players have changed since, so this may change\./,
  );
});

test("PICK-4 a place that nobody has anymore is shown as open", async ({ newPerson }) => {
  const session = await createSession();
  const [setter, host] = await Promise.all([newPerson(), newPerson()]);
  await join(setter, session, { name: "Aster", first: "Setter", second: "Libero" });
  await addPlayers(session, 6);
  await host.goto(hostPath(session));
  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  await expect(main(host)).not.toContainText("Open");
  await button(setter, "Remove my entry").click();
  await button(setter, "Yes, remove me").click();
  await host.reload();
  for (const page of [host, setter]) {
    await expect(main(page)).toContainText(/Setter\s+Open\s+Outside\s+Filler/, {
      useInnerText: true,
    });
    await expect(page.getByText("Open", { exact: true })).toHaveCount(1);
  }
});

test("PICK-7 the join form says who can see what, and when there are subs", async ({ page }) => {
  await page.goto(joinPath(await createSession()));
  await expect(main(page)).toContainText(
    "Everyone with the link can see your name and, once positions are assigned, your team, your position and whether you're a sub. Only the host can see your choices.",
  );
  await expect(main(page)).toContainText(/I'm willing to be a sub\s+.*8 or more/, {
    useInnerText: true,
  });
});

test("PICK-4 an old pick never comes back to the dropdown", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 15);
  await page.goto(hostPath(session));
  const teams = field(page, "Number of teams");
  await teams.selectOption({ label: "3 teams of 5" });
  await button(page, "Assign positions").click();
  await expect(heading(page, "Team 3")).toBeVisible();
  await expect(teams).toHaveValue("3");

  await removeFiller(session, 0);
  await button(page, "Reshuffle").click();
  await expect(page.getByText("isn't possible anymore")).toBeVisible();
  await expect(teams).toHaveValue("2");
  await button(page, "Reshuffle").click();
  await expect(heading(page, "Team 3")).toHaveCount(0);

  await addPlayers(session, 15);
  await button(page, "Reshuffle").click();
  await expect(heading(page, "Players (15)")).toBeVisible();
  await expect(teams).toHaveValue("2");
});

test("QUAL-2 the dropdown keeps focus and a new pick when the answer arrives", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 15);
  await page.goto(hostPath(session));
  const teams = field(page, "Number of teams");
  await teams.selectOption("3");
  const nextReply = await holdReplies(page, hostPath(session));
  await press(page, "Assign positions");
  await expect(button(page, "Assigning…")).toBeVisible();
  await teams.focus();
  await nextReply("arrives");
  await expect(heading(page, "Team 3")).toBeVisible();
  await expect(teams).toBeFocused();
  await expect(teams).toHaveValue("3");

  // A pick made while waiting is newer than what was sent.
  await expect(button(page, "Reshuffle")).toBeEnabled();
  await press(page, "Reshuffle");
  await expect(button(page, "Assigning…")).toBeVisible();
  await teams.selectOption("2");
  await nextReply("arrives");
  await expect(button(page, "Reshuffle")).toBeVisible();
  await expect(teams).toHaveValue("2");
});

test("PICK-4 a pick made before the page is ready counts", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 12);
  let release = () => {};
  const released = new Promise<void>((resolve) => (release = resolve));
  await page.route("**/*.js", async (route) => {
    await released;
    await route.fallback();
  });
  await page.goto(hostPath(session), { waitUntil: "commit" });
  await field(page, "Number of teams").selectOption({ label: "1 team of 12" });
  release();
  await expect(button(page, "Copy join link")).toBeEnabled();
  await page.context().setOffline(true);
  await button(page, "Assign positions").click();
  await expect(page.getByText("Check your connection")).toBeVisible();
  await expect(field(page, "Number of teams")).toHaveValue("1");
  await page.context().setOffline(false);
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
});
