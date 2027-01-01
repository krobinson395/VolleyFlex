// Players say whether they're coming to a game and what they'd like to play. Who can see it,
// and what the pages say about it. See "Answering, in part 2" in docs/design/schedule.md. What
// the database gives to whom is in supabase/tests/answers.test.sql.
import { expect, type Response } from "@playwright/test";
import { newAccount, putSession } from "./accounts";
import {
  answer,
  answerForm,
  cancelGame,
  dayIn,
  expectClosed,
  expectLists,
  expectOwnAnswer,
  FILL,
  GAME_UNAVAILABLE,
  gamePath,
  generated,
  newGame,
  NOT_COMING,
  saveAnswer,
  startIn,
  tabPath,
  type Answer,
} from "./games";
import { button, main, pageSource, settle, test, visibleText } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, handOver, joinTeam, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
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
    const text = generated({ day: game.day, time: closes });
    await expect.soft(main(page), `${game.day} ${game.time}`).toContainText(text);
  }
});
