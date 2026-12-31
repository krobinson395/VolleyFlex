// Players say whether they're coming to a game and what they'd like to play. Who can see it,
// and what the pages say about it. See "Answering, in part 2" in docs/design/schedule.md. What
// the database gives to whom is in supabase/tests/answers.test.sql.
import { expect, type Page, type Response } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import {
  answer,
  answerForm,
  answerForOthers,
  backToTeam,
  cancelGame,
  closing,
  COMING,
  dayIn,
  expectAnswerFilled,
  expectClosed,
  expectGames,
  expectLists,
  expectOwnAnswer,
  FILL,
  GAME_UNAVAILABLE,
  gameItems,
  gamePath,
  newGame,
  NOT_COMING,
  pastGames,
  saveAnswer,
  shown,
  startIn,
  storedAnswers,
  tabPath,
  toForm,
  type Answer,
} from "./games";
import { button, main, pageSource, settle, test, visibleText } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, handOver, joinTeam, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const NO_ANSWER = "You didn't answer";

test("PREF-1 PREF-2 PREF-5 TEAM-7 two players answer, the team sees who is coming, and only the captain what they chose", { tag: "@quick" }, async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe, clover, aster] = await Promise.all(
    ["Juniper", "Marlowe", "Clover", "Aster"].map(newAccount),
  );
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await joinTeam(clover, team.code);
  const path = gamePath(team, (await newGame(juniper, team)).id);
  const people = [marlowe, clover, aster];
  const [first, second, outsider] = await Promise.all(
    people.map(async (account) => {
      const one = await newPerson();
      await openAs(one, account, path);
      return one;
    }),
  );
  await expectLists(first, [
    ["Coming", []],
    ["No answer yet", ["Juniper", "Marlowe You", "Clover"]],
  ]);
  await answer(first, { isComing: true, first: "Setter", second: "Libero" });
  await answer(second, NOT_COMING);
  await expectLists(second, [
    ["Coming", ["Marlowe"]],
    ["Not coming", ["Clover You"]],
    ["No answer yet", ["Juniper"]],
  ]);
  await expect(main(second)).not.toContainText(/Setter|Libero/);

  await openAs(page, juniper, path);
  await expectLists(page, [
    ["Coming", ["Marlowe Setter, then Libero"]],
    ["Not coming", ["Clover"]],
    ["No answer yet", ["Juniper You"]],
  ]);
  await expect(main(outsider)).toContainText(GAME_UNAVAILABLE);
  await outsider.reload();
  await expect(main(outsider)).toContainText(GAME_UNAVAILABLE);
  await expect(main(outsider)).not.toContainText(/Marlowe|coming/i);
});

test("PREF-5 SCH-2 the page of a game has everything in its place, for the captain and for a player", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const game = await newGame(juniper, team, { opponent: "Crows", notes: "Side door" });
  const player = await newPerson();
  await openAs(page, juniper, gamePath(team, game.id));
  await openAs(player, marlowe, gamePath(team, game.id));
  const order = async (one: Page, ...parts: string[]) => {
    const text = (await main(one).innerText()).replace(/\s+/g, " ");
    // A part that is missing is at -1.
    const places = parts.map((part) => text.indexOf(part));
    expect(places, `${parts.join(" / ")} in: ${text}`).toEqual([...places].sort((a, b) => a - b));
    expect(places[0]).toBeGreaterThan(-1);
  };
  const details = [shown(game), "Main gym", "vs. Crows", "Side door"];
  const isAsked = [
    "Are you coming?",
    "Your teammates see whether you're coming. Only your captain sees your choices.",
    "Save",
  ];
  const top = ["Back to team", closing(game)];
  // For the captain, the two are beside each other, so that entering a season is quick.
  const captainsTop = ["Back to team", "Add another game", closing(game)];
  const tools = ["Change game", "Cancel game"];
  await expect(answerForm(page)).toBeVisible();
  await expect(answerForm(player)).toBeVisible();
  // The time zone and the link with the team's name can be anywhere among the details.
  await order(page, ...details, ...captainsTop, ...isAsked, "Nobody yet.", "No answer yet (2)", ...tools);
  await order(player, ...details, ...top, ...isAsked, "Nobody yet.", "No answer yet (2)");
  await expect(toForm(player, "Add another game")).toHaveCount(0);

  await answer(page, { isComing: true, first: "Middle", second: FILL });
  await player.reload();
  await answer(player, NOT_COMING);
  await order(page, ...details, ...captainsTop, "You're coming", "Change my answer", "Coming (1)", ...tools);
  await order(player, ...top, "You're not coming", "Change my answer", "Coming (1)", "Not coming (1)");
});

test("SCH-1 SCH-2 QUAL-1 'Add another game' is beside 'Back to team', also for games that are cancelled, closed or over", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const [open, off, closed, past] = await Promise.all([1, 2, 3, 4].map(() => newGame(juniper, team)));
  await cancelGame(juniper, off);
  await startIn(60, closed);
  await startIn(-60, past);
  await putSession(page.context(), juniper.session);
  for (const width of [360, 390, 1280]) {
    await page.setViewportSize({ width, height: 740 });
    for (const [what, { id }] of Object.entries({ open, off, closed, past })) {
      await page.goto(gamePath(team, id));
      const another = toForm(page, "Add another game");
      await expect(another, `${what} at ${width}`).toHaveCount(1);
      const [back, add, names] = await Promise.all(
        [backToTeam(page), another, main(page).getByRole("heading", { name: /^Coming/ })].map(
          async (one) => (await one.boundingBox())!,
        ),
      );
      const isBeside = add.y === back.y && add.x >= back.x + back.width;
      const isBelow = add.x === back.x && add.y >= back.y + back.height && add.y < back.y + back.height + 32;
      // They only go below each other where there is no room.
      expect.soft(width > 390 ? isBeside : isBeside || isBelow, `${what} at ${width}`).toBe(true);
      expect.soft(add.y + add.height, `${what} at ${width}, above the names`).toBeLessThan(names.y);
      expect.soft(add.x + add.width, `${what} at ${width}, on the screen`).toBeLessThanOrEqual(width);
    }
  }
});

test("PREF-5 TEAM-2 nothing that a player's browser gets tells what others chose, also after handing over", async ({
  page,
  context,
}) => {
  const [juniper, marlowe, clover] = await Promise.all(["Juniper", "Marlowe", "Clover"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await joinTeam(clover, team.code);
  // With 8 players there are subs too.
  await addTeammates(team, 5);
  const game = await newGame(juniper, team);
  const path = gamePath(team, game.id);
  await putSession(context, marlowe.session);

  // The words in the form are there anyway. So this counts them while others choose one thing
  // and then something else: any difference would come from their choices.
  const got = async (chosen: Answer) => {
    await saveAnswer(juniper, game, chosen);
    await saveAnswer(clover, game, chosen);
    await saveAnswer(marlowe, game, { isComing: true, first: "Setter", second: FILL });
    const pages = [await pageSource(context, path), await pageSource(context, tabPath(team, "Schedule"))];
    await page.goto(path);
    await button(page, "Change my answer").click();
    const answers: Promise<string>[] = [];
    const keep = (response: Response) => {
      const request = response.request();
      // Next.js may load the home page early, for the link to it. The browser never sends the
      // session there, so it can't tell anything about anyone.
      if (new URL(request.url()).pathname === "/") return;
      if (request.method() === "POST" || "rsc" in request.headers()) answers.push(response.text());
    };
    page.on("response", keep);
    await answer(page, { isComing: true, first: "Setter", second: FILL });
    await settle(page);
    page.off("response", keep);
    const answered = (await Promise.all(answers)).join();
    expect(pages[0]).toContain("Clover");
    expect(answered, "the new page after saving").toContain("Clover");
    // Whether someone is willing to be a sub is only a "true" somewhere.
    const words = ["setter", "outside", "middle", "opposite", "libero", "fill", "true"];
    return [...pages, answered].map((text) =>
      Object.fromEntries(words.map((word) => [word, text.toLowerCase().split(word).length - 1])),
    );
  };
  const one = await got({ isComing: true, first: "Middle", second: "Libero", sub: false });
  const other = await got({ isComing: true, first: "Opposite", second: "Outside", sub: true });
  expect(one).toEqual(other);
  await expect(main(page)).not.toContainText(/Opposite|Outside|Willing/);

  await handOver(juniper, team, "Marlowe");
  await page.reload();
  await expect(main(page)).toContainText(/Clover\s*Opposite, then Outside\s*Willing to be a sub/, { useInnerText: true });
  await openAs(page, juniper, path);
  await expectOwnAnswer(page, { isComing: true, first: "Opposite", second: "Outside" });
  await expect(main(page)).not.toContainText("Setter");
  expect((await visibleText(page)).match(/Willing to be a sub/g), "only Juniper's own").toHaveLength(1);
});

test("PREF-1 PREF-4 SCH-4 LOCK-1 a game that is closed, cancelled or over takes no answers, and still shows the ones it has", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const games = await Promise.all(
    ["Soon gym", "Off gym", "Past gym", "Past off gym"].map((location) => newGame(juniper, team, { location })),
  );
  const mine: Answer = { isComing: true, first: "Setter", second: FILL };
  for (const game of games) await saveAnswer(marlowe, game, mine);
  const [soon, off, past, pastOff] = games;
  await cancelGame(juniper, off);
  await cancelGame(juniper, pastOff);
  // It starts in an hour, so answers closed an hour ago.
  await startIn(60, soon);
  await startIn(-1, past);
  await startIn(-60 * 24, pastOff);

  const player = await newPerson();
  await putSession(page.context(), juniper.session);
  await putSession(player.context(), marlowe.session);
  for (const { id, location } of games) {
    await test.step(location, async () => {
      await page.goto(gamePath(team, id));
      await player.goto(gamePath(team, id));
      await expectOwnAnswer(player, mine);
      await expect(main(page)).toContainText(NO_ANSWER);
      await expectLists(page, [
        ["Coming", ["Marlowe Setter, then Fill (any position)"]],
        ["No answer", ["Juniper You"]],
      ]);
      await expectLists(player, [
        ["Coming", ["Marlowe You"]],
        ["No answer", ["Juniper"]],
      ]);
      for (const one of [page, player]) {
        await expect(answerForm(one)).toHaveCount(0);
        await expect(button(one, "Change my answer")).toHaveCount(0);
        if (id === soon.id) await expectClosed(one);
        else await expect(main(one)).not.toContainText(/Answers (are closed|close )|captain decides/);
      }
    });
  }
});

test("PREF-1 SCH-2 SCH-4 the team's list says your own answer and how many are coming, but not for cancelled and past games", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  await addTeammates(team, 4);
  const [first, second, third, off, past] = await Promise.all(
    [3, 4, 5, 6, 7].map((days) => newGame(juniper, team, { day: dayIn(days), location: `Gym ${days}` })),
  );
  await saveAnswer(marlowe, first, NOT_COMING);
  await saveAnswer(juniper, second, COMING);
  await saveAnswer(marlowe, third, COMING);
  for (const game of [off, past]) await saveAnswer(marlowe, game, COMING);
  // Everyone else is coming to these.
  for (const game of [first, off]) await answerForOthers(game, COMING);
  await cancelGame(juniper, off);
  const over = await startIn(-60, past);

  const player = await newPerson();
  await openAs(page, juniper, tabPath(team, "Schedule"));
  await openAs(player, marlowe, tabPath(team, "Schedule"));
  const says = (...answers: [string, string][]) => [
    ...[first, second, third].map((game, index) => [shown(game), game.location, ...answers[index]]),
    [shown(off), "Gym 6", "Cancelled"],
    [shown(over), "Gym 7"],
  ];
  for (const one of [page, player]) await pastGames(one).click();
  await expectGames(page, says(["You're coming", "5 coming"], ["You're coming", "1 coming"], ["You haven't answered", "1 coming"]));
  await expectGames(player, says(["You're not coming", "5 coming"], ["You haven't answered", "1 coming"], ["You're coming", "1 coming"]));
  for (const one of [page, player]) {
    for (const number of [3, 4]) await expect(gameItems(one).nth(number)).not.toContainText(/coming|answer/i);
  }
});

test("PREF-4 LOCK-1 TEAM-6 the page says when answers close by the team's clock, on a phone set to another time zone, also when the clocks change", async ({
  newPerson,
}) => {
  const page = await newPerson({ timezoneId: "Asia/Tokyo" });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await putSession(page.context(), juniper.session);
  // The next days when the clocks change in Denver: the second Sunday in March, and the first
  // one in November.
  const next = (month: string, week: number) => {
    const year = Number(dayIn(0).slice(0, 4));
    const days = [year, year + 1].map((one) => {
      const first = new Date(`${one}-${month}-01`);
      const sunday = 1 + ((7 - first.getUTCDay()) % 7) + 7 * (week - 1);
      return `${one}-${month}-${String(sunday).padStart(2, "0")}`;
    });
    return days.find((day) => day > dayIn(2))!;
  };
  const [spring, autumn] = [next("03", 2), next("11", 1)];
  for (const [game, closes] of [
    [{ day: spring, time: "19:00" }, "08:00"],
    [{ day: spring, time: "10:00" }, "08:00"],
    // Two real hours before: 2:00 AM became 3:00 AM.
    [{ day: spring, time: "03:30" }, "00:30"],
    [{ day: autumn, time: "19:00" }, "08:00"],
    // 1:00 AM was there twice, and this is the second time.
    [{ day: autumn, time: "03:00" }, "01:00"],
  ] as const) {
    const { id } = await newGame(juniper, team, game);
    await page.goto(gamePath(team, id));
    const text = `Answers close ${shown({ day: game.day, time: closes })}.`;
    await expect.soft(main(page), `${game.day} ${game.time}`).toContainText(text);
  }
});

test("PREF-1 PREF-2 the captain answers like everyone else, and an answer is still there after coming back later", async ({
  page,
}) => {
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  const game = await newGame(juniper, team);
  await openAs(page, juniper, gamePath(team, game.id));
  await expectAnswerFilled(page, null);
  await answer(page, { isComing: true, first: FILL });
  expect(await storedAnswers(game)).toBe("Juniper fill");
  await expectLists(page, [["Coming", [`Juniper You ${FILL}`]]]);
  await page.reload();
  await expectOwnAnswer(page, COMING);
  await expectLists(page, [["Coming", [`Juniper You ${FILL}`]]]);
  await backToTeam(page).click();
  await expectGames(page, [[shown(game), "You're coming", "1 coming"]]);
});
