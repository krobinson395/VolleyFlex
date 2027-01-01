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
  NO_PLACE,
  openChange,
  PUBLISH,
  REPLACES,
} from "./change-lineup";
import { answerForOthers, dayIn, expectNoOldWords, gamePath, newGame, NOT_COMING, saveAnswer, startIn, type Answer } from "./games";
import { lockGame, type Plan } from "./lineups";
import { button, expectFitsLargeText, expectScreenPasses, main, runAsOwner, test } from "./pickup";
import { accountsSite } from "./sites";
import { addTeammates, joinTeam, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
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

}
