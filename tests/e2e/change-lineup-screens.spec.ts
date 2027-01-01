// How changing a lineup looks in each of its states, on a phone, with a full team of people with
// long names. See "Changing the lineup, in part 2" in docs/design/lineups.md.
import { expect, type Page } from "@playwright/test";
import { newAccount } from "./accounts";
import {
  addButton,
  AGAIN,
  CHANGE,
  choiceField,
  choose,
  INCOMPLETE,
  LINEUP_CHANGED,
  NO_PLACE,
  NUMBERS_CHANGED,
  openChange,
  OUT,
  PUBLISH,
  PUBLISH_NONE,
  publish,
  REPLACES,
  SEES_NOTHING,
} from "./change-lineup";
import { answerForOthers, dayIn, expectNoOldWords, gamePath, newGame, NOT_COMING, saveAnswer, startIn, type Answer } from "./games";
import { HAS_LEFT, lockGame, NOT_PLAYING, REASONS, type Plan } from "./lineups";
import { button, expectFitsLargeText, expectScreenPasses, main, runAsOwner, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, joinTeam, newTeam, openAs, removePlayer } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "One column at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

// As long as they can be, with nowhere to break the line. The others have a number at the end.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";
const other = (number: number) => `${longName.slice(0, 37)} ${number}`;
const longest: Answer = { isComing: true, first: "Opposite", second: "Libero", sub: true };
// For the 13 people who are coming. The captain is the first one. Marlowe isn't.
const PLACES = [
  "setter", "outside", "outside", "middle", "middle", "opposite", "libero",
  "outside sub", "outside sub", "middle sub", "middle sub", "opposite sub", "libero sub",
];

for (const colorScheme of ["light", "dark"] as const) {
  const check = async (page: Page, screen: string) => {
    // Buttons that just appeared wait for half a second.
    await page.clock.runFor(1000);
    await expectNoOldWords(page, screen);
    await expectScreenPasses(page, colorScheme, screen);
    if (colorScheme === "light") await expectFitsLargeText(page, screen);
  };
  /** A full team with a game that has a lineup, and which Marlowe can't come to. */
  const start = async (page: Page) => {
    await page.clock.install();
    const [captain, marlowe] = await Promise.all([longName, "Marlowe"].map(newAccount));
    const team = await newTeam(captain, longName);
    await joinTeam(marlowe, team.code);
    await addTeammates(team, 12, longName);
    const details = { location: longName.repeat(2), opponent: longName };
    const game = await newGame(captain, team, { ...details, day: dayIn(3) });
    await saveAnswer(marlowe, game, NOT_COMING);
    await answerForOthers(game, longest);
    const names = (
      await runAsOwner(`
        select p.display_name from public.team_members m join public.profiles p using (user_id)
        where m.team_id = '${team.id}' and p.display_name <> 'Marlowe' order by m.joined_at, m.user_id`)
    ).split("\n");
    const plan: Plan = Object.fromEntries(names.map((name, index) => [name.trim(), PLACES[index]]));
    await startIn(60, game);
    await lockGame(game, plan);
    // The made-up players joined at the same moment, so it can be anyone.
    const last = Object.entries(plan).find(([, place]) => place === "libero sub")![0];
    return { captain, marlowe, team, game, last, path: gamePath(team, game.id) };
  };
  const shows = (page: Page, text: string) => expect(main(page)).toContainText(text, { useInnerText: true });

  test(`LOCK-6 LOCK-7 QUAL-1 QUAL-2 the form for changing a full lineup fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { captain, path } = await start(page);
    await openAs(page, captain, path);
    await expect(button(page, CHANGE)).toBeVisible();
    await openChange(page);
    await check(page, "The form for changing a lineup");

    await addButton(page, "Marlowe").click();
    await choiceField(page, "Marlowe", "First choice").selectOption({ label: "Setter" });
    await choose(page, other(1), NO_PLACE);
    await choose(page, other(2), "Setter");
    await shows(page, `${other(1)} and Marlowe have no place yet.`);
    await page.clock.runFor(1000);
    await button(page, PUBLISH).click({ force: true });
    await shows(page, INCOMPLETE);
    await check(page, "The form with a player who was added, and with what doesn't fit");

    await choiceField(page, "Marlowe", "Second choice").selectOption({ label: "Libero" });
    await page.clock.runFor(1000);
    await button(page, AGAIN).click();
    await shows(page, REPLACES);
    await check(page, "The question before places are replaced");
  });

  test(`LOCK-13 LOCK-10 QUAL-1 QUAL-2 the form with too few players, and when the lineup has changed, fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { captain, team, path } = await start(page);
    await openAs(page, captain, path);
    await openChange(page);
    for (let number = 4; number <= 12; number += 1) await choose(page, other(number), OUT);
    await shows(page, "Only 4 players are coming, and it takes 5.");
    await check(page, "The form with too few players");
    await removePlayer(captain, team, other(1));
    await page.clock.runFor(1000);
    await button(page, PUBLISH_NONE).click();
    await expect(told(page, LINEUP_CHANGED)).toBeVisible();
    await check(page, "The form when the lineup has changed since");
  });

  test(`LOCK-8 LOCK-11 LOCK-12 QUAL-1 QUAL-2 what the page says after a change by the captain fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const { captain, marlowe, team, game, last, path } = await start(page);
    await removePlayer(captain, team, last);
    // As after a change to an earlier game that day.
    await runAsOwner(`update public.lineup_players set miss_points = 7 where game_id = '${game.id}' and user_id = '${captain.id}'`);
    await openAs(page, captain, path);
    await shows(page, HAS_LEFT);
    await shows(page, NUMBERS_CHANGED);
    await check(page, "The captain's notes above the button");

    await openChange(page);
    await addButton(page, "Marlowe").click();
    await choose(page, "Marlowe", "Libero (sub)");
    await publish(page);
    await expect(main(page)).not.toContainText(SEES_NOTHING);
    await openAs(page, marlowe, path);
    await shows(page, REASONS.added);
    await check(page, "The reason for a player whom the captain added");
    await openAs(page, captain, path);
    await openChange(page);
    await choose(page, "Marlowe", OUT);
    await page.clock.runFor(1000);
    await publish(page);
    await openAs(page, marlowe, path);
    await shows(page, NOT_PLAYING);
    await check(page, "The page for a player whom the captain took out again");
  });
}
