// The host's forms when something changes or goes wrong around them: lost replies,
// a second host, and pages that update. See "Host tools" in docs/design/pickup.md.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, press, withBreakableDatabase } from "./breaking";
import {
  addByHost,
  addPlayers,
  ageSession,
  button,
  callDatabase,
  comeBack,
  countSent,
  createSession,
  expectFocusKept,
  field,
  fillHostForm,
  getAsHost,
  heading,
  hostForm,
  hostList,
  hostPath,
  main,
  removeByHost,
  runAsOwner,
  saveEntry,
  settle,
  startAdding,
  startChanging,
  test,
  told,
  type Player,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const FILL = "Fill (any position)";
const marlowe: Player = { name: "Marlowe", first: "Setter", second: "Outside", sub: true };

const namesIn = async (session: Session): Promise<string[]> =>
  (await getAsHost(session)).players.map(({ name }: { name: string }) => name);

/** Loses the reply to the next form a page sends, after the work is done. */
async function loseNextReply(page: Page, session: Session) {
  let isLost = false;
  await page.route("**" + hostPath(session), async (route) => {
    if (route.request().method() !== "POST" || isLost) return route.fallback();
    isLost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
}

test("PICK-3 pressing Add player again after a lost reply adds one player, not two", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await loseNextReply(page, session);
  await button(page, "Add player").click();
  await expect(connectionProblem(page)).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await expect(field(page, "First choice")).toHaveValue("setter");
  await expect(field(page, "Second choice")).toHaveValue("outside");
  await expect(field(page, "Willing to be a sub")).toBeChecked();
  await expect(field(page, "They're 18 or older")).toBeChecked();

  // A choice may be put right in between.
  await field(page, "Second choice").selectOption("middle");
  await button(page, "Add player").click();
  await expect(page.getByText("Marlowe added.")).toBeVisible();
  await expect(connectionProblem(page)).toHaveCount(0);
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  expect((await getAsHost(session)).players[0].secondChoice).toBe("middle");

  // The next person is someone else, not another change to the last one.
  await fillHostForm(hostForm(page, "add"), { name: "Nettle", first: FILL });
  await field(page, "They're 18 or older").check();
  await button(page, "Add player").click();
  await expect(page.getByText("Nettle added.")).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

test("PICK-3 PICK-9 a different name after a lost reply is a new person, and needs a new tick", async ({
  page,
}) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await loseNextReply(page, session);
  await button(page, "Add player").click();
  await expect(connectionProblem(page)).toBeVisible();
  await field(page, "Name").fill("Nettle");
  await button(page, "Add player").click();
  // The tick was for Marlowe, so nobody is added until it is given again.
  await expect(page.getByText("Tick this box to confirm they're 18 or older.")).toBeVisible();
  await expect(field(page, "They're 18 or older")).not.toBeChecked();
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  await field(page, "They're 18 or older").check();
  await button(page, "Add player").click();
  await expect(page.getByText("Nettle added.")).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

test("PICK-3 a form opened again after a lost reply is for someone new", async ({ page }) => {
  const session = await createSession();
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await loseNextReply(page, session);
  await button(page, "Add player").click();
  await expect(connectionProblem(page)).toBeVisible();
  await hostForm(page, "add").getByRole("button", { name: "Cancel", exact: true }).click();

  await startAdding(page, { name: "Nettle", first: FILL });
  await button(page, "Add player").click();
  await expect(page.getByText("Nettle added.")).toBeVisible();
  expect(await namesIn(session)).toEqual(["Marlowe", "Nettle"]);
});

test("PICK-3 a database that saved a player but never answered doesn't lead to two", async ({
  page,
}, testInfo) => {
  const session = await createSession();
  await withBreakableDatabase(page, testInfo.parallelIndex, async (site, setLink) => {
    await page.goto(site + hostPath(session));
    await startAdding(page, marlowe);
    setLink("down");
    await button(page, "Add player").click();
    await expect(page.getByText("We can't reach our database")).toBeVisible();
    await expect(field(page, "Name")).toHaveValue("Marlowe");
    expect(await namesIn(session)).toEqual([]);

    setLink("loses saving answers");
    await button(page, "Add player").click();
    await expect.poll(() => namesIn(session)).toEqual(["Marlowe"]);
    await expect(button(page, "Add player")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText("We can't reach our database")).toBeVisible();

    setLink("up");
    await button(page, "Add player").click();
    await expect(page.getByText("Marlowe added.")).toBeVisible();
    expect(await namesIn(session)).toEqual(["Marlowe"]);
  });
});

const GONE = "Marlowe isn't in this session anymore.";

for (const way of ["saving", "coming back"] as const) {
  test(`PICK-3 one host removes the player whom the other is changing (told by ${way})`, async ({
    newPerson,
  }) => {
    const session = await createSession();
    await addByHost(session, "Marlowe", "setter", "outside");
    await addByHost(session, "Nettle");
    const [first, second] = await Promise.all([newPerson(), newPerson()]);
    await first.goto(hostPath(session));
    await second.goto(hostPath(session));
    await startChanging(first, 1);
    await fillHostForm(hostForm(first, "change"), { name: "Typed", first: "Libero", second: FILL });

    await startChanging(second, 1);
    await button(second, "Remove player").click();
    await button(second, "Yes, remove").click();
    await expect(heading(second, "Players (1)")).toBeVisible();

    if (way === "saving") await button(first, "Save changes").click();
    else await comeBack(first);
    await expect(first.getByText(GONE)).toBeVisible();
    await expect(heading(first, "Players (1)")).toBeVisible();
    const expectTyped = async () => {
      await expect(field(first, "Name")).toHaveValue("Typed");
      await expect(field(first, "First choice")).toHaveValue("libero");
      await expect(field(first, "Second choice")).toHaveValue("fill");
    };
    await expectTyped();
    expect(await namesIn(session)).toEqual(["Nettle"]);

    // It stays until the host has seen it, whatever else happens.
    await addByHost(session, "Fern");
    await comeBack(first);
    await expect(heading(first, "Players (2)")).toBeVisible();
    await expect(first.getByText(GONE)).toBeVisible();
    await expectTyped();

    await main(first).getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(field(first, "Name")).toHaveCount(0);
    await expect(first.getByText(GONE)).toHaveCount(0);
    await expect(hostList(first)).toHaveCount(2);
    await expect(hostList(first).nth(0)).toContainText("Nettle");
    expect(await namesIn(session)).toEqual(["Nettle", "Fern"]);
  });
}

test("PICK-3 two hosts removing the same player is not a problem", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await startChanging(page, 1);
  await button(page, "Remove player").click();
  await removeByHost(session, "Marlowe");
  await button(page, "Yes, remove").click();
  await expect(heading(page, "Players (1)")).toBeVisible();
  await expect(hostList(page)).toHaveCount(1);
  await expect(hostList(page)).toContainText("Nettle");
  await expect(told(page, /\w/)).toHaveCount(0);
  expect(await namesIn(session)).toEqual(["Nettle"]);
});

test("PICK-8 when the host and a player change the same entry, the last to save wins", async ({
  page,
}) => {
  const session = await createSession();
  await saveEntry(session, "marlowe", "Marlowe", "setter", "outside");
  await page.goto(hostPath(session));
  await startChanging(page, 1);
  await field(page, "Name").fill("Named by the host");
  await saveEntry(session, "marlowe", "Named by the player", "libero", "fill");
  await comeBack(page);
  await expect(field(page, "Name")).toHaveValue("Named by the host");
  await button(page, "Save changes").click();
  await expect(hostList(page)).toContainText("Named by the host");
  expect(await namesIn(session)).toEqual(["Named by the host"]);
  await saveEntry(session, "marlowe", "Named by the player", "libero", "fill");
  await comeBack(page);
  await expect(hostList(page)).toContainText("Named by the player");
});

/** Opens three forms at once, with something typed in each. */
async function openThree(page: Page, session: Session) {
  for (const name of ["Aster", "Bramble", "Clover", "Dahlia"]) {
    expect(await addByHost(session, name, "setter", "outside")).toBeNull();
  }
  await page.goto(hostPath(session));
  await startAdding(page, { name: "Someone new", first: "Middle", second: "Libero", sub: true });
  // From the bottom, because an open form has no "Change" button.
  await startChanging(page, 4);
  await startChanging(page, 2);
  const forms = hostForm(page, "change");
  await expect(forms).toHaveCount(2);
  await fillHostForm(forms.nth(0), { name: "Bramble B", first: "Libero", second: "Middle" });
  await fillHostForm(forms.nth(1), { name: "Dahlia B", first: "Opposite", second: FILL, sub: true });

  const expectTyped = async (form: ReturnType<typeof hostForm>, name: string, first: string) => {
    await expect(form.getByLabel("Name", { exact: true })).toHaveValue(name);
    await expect(form.getByLabel("First choice", { exact: true })).toHaveValue(first);
  };
  return {
    bramble: () => expectTyped(forms.nth(0), "Bramble B", "libero"),
    dahlia: (index = 1) => expectTyped(forms.nth(index), "Dahlia B", "opposite"),
    async adding() {
      await expectTyped(hostForm(page, "add"), "Someone new", "middle");
      await expect(field(page, "They're 18 or older")).toBeChecked();
    },
  };
}

test("QUAL-2 an update keeps every open form, everything typed in it, and focus", async ({
  page,
}) => {
  const session = await createSession();
  const typed = await openThree(page, session);
  const dahliaName = hostForm(page, "change").nth(1).getByLabel("Name", { exact: true });
  await dahliaName.focus();

  // The list gets shorter above both players, and longer below them.
  await removeByHost(session, "Aster");
  await saveEntry(session, "late", "Juniper");
  await comeBack(page);
  await expect(main(page)).toContainText("Juniper");
  await expect(main(page)).not.toContainText("Aster");
  await expect(heading(page, "Players (4)")).toBeVisible();
  await settle(page);
  await typed.bramble();
  await typed.dahlia();
  await typed.adding();
  await expect(dahliaName).toBeFocused();

  // Closing to new players, or teams, make no difference either.
  await button(page, "Close to new players").click();
  await expect(button(page, "Open to new players")).toBeVisible();
  await addByHost(session, "Nettle");
  await button(page, "Refresh").first().click();
  await expect(heading(page, "Players (5)")).toBeVisible();
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  await typed.bramble();
  await typed.dahlia();
  await typed.adding();
});

test("PICK-3 saving one form leaves the others as they are", async ({ page }) => {
  const session = await createSession();
  const typed = await openThree(page, session);
  await hostForm(page, "change").nth(0).getByRole("button", { name: "Save changes" }).click();
  await expect(hostForm(page, "change")).toHaveCount(1);
  await expect(hostList(page).nth(1)).toContainText("Bramble B");
  await typed.dahlia(0);
  await typed.adding();

  await button(page, "Add player").click();
  await expect(page.getByText("Someone new added.")).toBeVisible();
  await typed.dahlia(0);

  await button(page, "Remove player").click();
  await button(page, "Yes, remove").click();
  await expect(heading(page, "Players (4)")).toBeVisible();
  expect(await namesIn(session)).toEqual(["Aster", "Bramble B", "Clover", "Someone new"]);
});

test("PICK-6 a form for adding someone stays when the session fills up", async ({ page }) => {
  const session = await createSession();
  await addPlayers(session, 41);
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await field(page, "Name").focus();
  await addPlayers(session, 42);
  await comeBack(page);
  await expect(heading(page, "Players (42)")).toBeVisible();
  await expect(page.getByText("This session is full.").first()).toBeVisible();
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await expect(field(page, "Name")).toBeFocused();
  await expect(field(page, "They're 18 or older")).toBeChecked();
});

test("PICK-6 a host's form stays, and says so, when the session has closed", async ({ page }) => {
  const session = await createSession();
  await addByHost(session, "Nettle");
  await page.goto(hostPath(session));
  await startAdding(page, marlowe);
  await ageSession(session, 7 * 24);
  await comeBack(page);
  await expect(told(page, "This session isn't available").first()).toBeVisible();
  await expect(field(page, "Name")).toHaveValue("Marlowe");
  await button(page, "Add player").click();
  await expect(button(page, "Add player")).toBeVisible();
  await expect(told(page, "This session isn't available").first()).toBeVisible();
  await expect(field(page, "Name")).toHaveValue("Marlowe");
});

// Every button that sends something. `open` brings the page to where it is.
const SENDING: {
  send: string;
  waiting: string;
  open: (page: Page) => Promise<unknown>;
  done: (page: Page) => Promise<void>;
}[] = [
  {
    send: "Add player",
    waiting: "Adding…",
    open: (page) => startAdding(page, { name: "Fern", first: FILL }),
    done: (page) => expect(page.getByText("Fern added.")).toBeVisible(),
  },
  {
    send: "Save changes",
    waiting: "Saving…",
    open: async (page) => {
      await startChanging(page, 1);
      await field(page, "Name").fill("Marlowe B");
    },
    done: (page) => expect(hostList(page).first()).toContainText("Marlowe B"),
  },
  {
    send: "Yes, remove",
    waiting: "Removing…",
    open: async (page) => {
      await startChanging(page, 1);
      await button(page, "Remove player").click();
      // It does nothing for the first second.
      await expect(button(page, "Yes, remove")).toBeEnabled();
    },
    done: (page) => expect(heading(page, "Players (1)")).toBeVisible(),
  },
  {
    send: "Close to new players",
    waiting: "Closing…",
    open: async () => {},
    done: (page) => expect(button(page, "Open to new players")).toBeVisible(),
  },
  {
    send: "Open to new players",
    waiting: "Opening…",
    open: async (page) => {
      await button(page, "Close to new players").click();
      await expect(button(page, "Open to new players")).toBeVisible();
    },
    done: (page) => expect(button(page, "Close to new players")).toBeVisible(),
  },
];

for (const { send, waiting, open, done } of SENDING) {
  test(`PICK-3 QUAL-2 "${send}" says that it is waiting, sends once, and explains a lost connection`, async ({
    page,
  }) => {
    const session = await createSession();
    await addByHost(session, "Marlowe");
    await addByHost(session, "Nettle");
    await page.goto(hostPath(session));
    await expect(field(page, "Host link")).toHaveValue(/^http/);
    await open(page);
    const before = await getAsHost(session);
    const nextReply = await holdReplies(page, hostPath(session));
    const sent = countSent(page);

    // Closing just before pauses the button for a second.
    await expect(button(page, send)).toBeEnabled();
    await press(page, send);
    await expect(button(page, waiting)).toBeFocused();
    await page.keyboard.press("Enter");
    // An update now could take away what is being sent, so it waits too.
    await comeBack(page, "both");
    await settle(page);
    expect(sent.count).toBe(1);
    await nextReply("is lost");
    await expect(connectionProblem(page)).toBeVisible();
    await expect(button(page, send)).toBeFocused();
    expect(await getAsHost(session)).toEqual(before);

    await page.keyboard.press("Enter");
    await expect(button(page, waiting)).toBeVisible();
    await expect(connectionProblem(page)).toHaveCount(0);
    await nextReply("arrives");
    await done(page);
    await expect(connectionProblem(page)).toHaveCount(0);
    await expectFocusKept(page);
  });

  test(`PICK-6 "${send}" after the session closed says that it isn't available`, async ({
    page,
  }) => {
    const session = await createSession();
    await addByHost(session, "Marlowe");
    await page.goto(hostPath(session));
    await open(page);
    await ageSession(session, 7 * 24);
    await button(page, send).click();
    await expect(page.getByText("This session isn't available").first()).toBeVisible();
    await expect(page.getByText(/ added\.$/)).toHaveCount(0);
  });
}

test("QUAL-3 calling the host's tools directly with bad arguments changes nothing and never crashes", async ({
  page,
}) => {
  const session = await createSession();
  await addByHost(session, "Marlowe");
  const other = await createSession();
  await addByHost(other, "Clover");
  const actions: string[] = [];
  page.on("request", (request) => {
    const action = request.headers()["next-action"];
    if (action) actions.push(action);
  });
  await page.goto(hostPath(session));
  for (const { send, open, done } of SENDING) {
    await open(page);
    await button(page, send).click();
    await done(page);
    if (send === "Add player") {
      await hostForm(page, "add").getByRole("button", { name: "Done", exact: true }).click();
    }
    if (send === "Close to new players") {
      await button(page, "Open to new players").click();
      await expect(button(page, "Close to new players")).toBeVisible();
    }
  }
  expect(actions).not.toEqual([]);

  const [before, otherBefore] = [await getAsHost(session), await getAsHost(other)];
  const { id } = before.players[0];
  const otherId = otherBefore.players[0].id;
  for (const action of new Set(actions)) {
    for (const args of [
      [],
      [null, null, null],
      [{ a: 1 }, "text"],
      [session.joinCode, id, {}],
      [session.hostToken],
      [session.hostToken, "not-an-id"],
      [session.hostToken, otherId],
      [session.hostToken, [id], "maybe"],
      [other.hostToken, id],
      ["x".repeat(5000), "x".repeat(5000)],
    ]) {
      const body = JSON.stringify(args);
      const response = await page.context().request.post(hostPath(session), {
        headers: {
          "next-action": action,
          accept: "text/x-component",
          origin: new URL(page.url()).origin,
          "content-type": "text/plain;charset=UTF-8",
        },
        data: body,
      });
      expect(response.status(), body.slice(0, 100)).toBe(200);
    }
  }
  expect(await getAsHost(session)).toEqual(before);
  expect(await getAsHost(other)).toEqual(otherBefore);
});

test("PICK-3 PICK-4 a change by the host while teams are saved can't slip past", async () => {
  const session = await createSession();
  await addPlayers(session, 6);
  const calls = (id: string) => [
    `add_pickup_player('${session.hostToken}', gen_random_uuid(), 'Laurel', 'fill', null, false, true)`,
    `change_pickup_player('${session.hostToken}', '${id}', 'Laurel', 'setter', 'fill', false)`,
    `remove_pickup_player('${session.hostToken}', '${id}')`,
  ];
  for (const index of [0, 1, 2]) {
    const { entriesVersion, players } = await getAsHost(session);
    // Halfway through its change when the save starts, which has to wait and notice.
    const changing = runAsOwner(
      `begin; select public.${calls(players[index].id)[index]}; select pg_sleep(1.5); commit;`,
    );
    await isAsleep(session.hostToken);
    const { error } = await callDatabase("save_pickup_teams", {
      p_host_token: session.hostToken,
      p_entries_version: entriesVersion,
      p_placements: players.map(() => ({ team: 1, position: "middle", isSub: false })),
    });
    expect(error).toBe("players_changed");
    await changing;
  }
});

/** Waits until the SQL that has this text in it is in the middle of its sleep. */
const isAsleep = (text: string) =>
  expect
    .poll(() =>
      runAsOwner(
        `select count(*) from pg_stat_activity
         where wait_event = 'PgSleep' and query like '%${text}%'`,
      ),
    )
    .toBe("1");

test("PICK-3 someone joining while the host closes the session to new players is refused", async () => {
  const session = await createSession();
  const closing = runAsOwner(
    `begin; select public.set_pickup_open('${session.hostToken}', false); select pg_sleep(1.5); commit;`,
  );
  await isAsleep(session.hostToken);
  expect((await saveEntry(session, "late", "Juniper")).error).toBe("not_open");
  await closing;
  expect(await namesIn(session)).toEqual([]);
});

// Whoever locks a player first and then the session would wait for someone who
// does it the other way around, and the database would stop one of them.
test("PICK-3 the host's changes never get stuck behind someone else's", async () => {
  const session = await createSession();
  const id = "11111111-1111-4111-8111-111111111111";
  await addByHost(session, "Marlowe", "fill", null, false, id);
  const args = { p_host_token: session.hostToken, p_player_id: id };
  const entry = { p_name: "Marlowe B", p_first_choice: "setter", p_second_choice: "fill", p_willing_to_sub: true };
  for (const [name, call] of [
    ["add_pickup_player", { ...args, ...entry, p_is_adult: true }],
    ["change_pickup_player", { ...args, ...entry }],
    ["remove_pickup_player", args],
  ] as const) {
    const busy = runAsOwner(
      `begin;
       select id from public.pickup_sessions where join_code = '${session.joinCode}' for update;
       select pg_sleep(1.5);
       update public.pickup_players p set name = 'Busy' from public.pickup_sessions s
       where s.id = p.session_id and s.join_code = '${session.joinCode}';
       commit;`,
    );
    await isAsleep(session.joinCode);
    expect((await callDatabase(name, call)).error, name).toBeNull();
    await busy;
  }
  expect(await namesIn(session)).toEqual([]);
});
