// The host's forms when something changes or goes wrong around them: lost replies,
// a second host, and pages that update. See "Host tools" in docs/design/pickup.md.
import { expect, type Locator, type Page } from "@playwright/test";
import { connectionProblem, openWithClock } from "./breaking";
import {
  addByHost,
  addPlayers,
  button,
  callDatabase,
  createSession,
  field,
  fillHostForm,
  getAsHost,
  heading,
  hostForm,
  hostList,
  hostPath,
  runAsOwner,
  settle,
  startAdding,
  startChanging,
  test,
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
      // It does nothing for the first half second.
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

/** Presses at 0, 400 and 800 ms. Each one is too soon, because it starts the half second again. */
async function pressTooSoon(page: Page, press: () => Promise<unknown>) {
  await press();
  for (let presses = 1; presses < 3; presses += 1) {
    await page.clock.runFor(400);
    await press();
  }
  await settle(page);
}
/** Half a second after the last press, and not later or earlier. */
async function expectReadyAgain(page: Page, target: Locator) {
  await page.clock.runFor(450);
  await settle(page);
  await expect.soft(target, "shortly before half a second").toHaveAttribute("aria-disabled", "true");
  await page.clock.runFor(100);
  await expect(target, "shortly after half a second").not.toHaveAttribute("aria-disabled", "true");
}

test("PICK-3 a double tap can't remove a player before the host has seen the question", async ({
  page,
}) => {
  const session = await createSession();
  await addByHost(session, "Marlowe", "setter", "outside", true);
  await openWithClock(page, hostPath(session), button(page, "Change"));
  await startChanging(page, 1);
  await button(page, "Remove player").click();
  const yes = button(page, "Yes, remove");
  // Playwright normally waits until a button can be used.
  await pressTooSoon(page, () => yes.click({ force: true, timeout: 2000 }));
  expect(await namesIn(session)).toEqual(["Marlowe"]);
  const question = page.locator("form").filter({ has: yes });
  await expect(question).toContainText("Remove Marlowe?");
  await expect(question).toContainText("Setter, then Outside");

  await expectReadyAgain(page, yes);
  await yes.click();
  await expect(page.getByText("Marlowe removed.")).toBeVisible();
  expect(await namesIn(session)).toEqual([]);
  // It is old news as soon as the host does something else.
  await button(page, "Add a player").click();
  await expect(page.getByText("Marlowe removed.")).toHaveCount(0);
});
