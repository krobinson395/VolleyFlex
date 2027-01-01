// When lineups are generated: the team's default, and a game's own time. See "Times, in part 3b" in
// docs/design/locking.md. Which time that comes to for which game is in
// supabase/tests/lineup_times.test.sql and tests/unit/accounts/lineup-times.test.ts. How both forms look
// is in schedule-screens.spec.ts.
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import { SEVEN, SEVEN_PLAN } from "./change-lineup";
import {
  addDays,
  clockIn,
  dayIn,
  fillGame,
  GAME_CHANGED,
  gameForm,
  gamePath,
  generated,
  moveTeam,
  newGame,
  newGamePath,
  openEach,
  openForm,
  PHOENIX,
  sendGame,
  storedGames,
} from "./games";
import { earlyGame, storedTimes, storedVersion, UNDO } from "./generate-early";
import { AT_ONCE, asSet, chooseTime, expectNote, expectTime, HAS_LINEUP, notAsSet, TEAM_NOTE } from "./lineup-times";
import { button, field, main, pageWorks, settle, test, told } from "./pickup";
import { accountsSite } from "./sites";
import { callAs, joinTeam, managePath, newTeam, openAs, sendTeam, teamForm } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

const TEAM_CHANGED =
  'This team has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now.';

test("LOCK-1 TEAM-6 SCH-3 the captain sets when lineups are generated, gives one game its own time and takes that back, and a player sees each time", async ({
  page,
  newPerson,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const team = await newTeam(juniper);
  await joinTeam(marlowe, team.code);
  const game = await newGame(juniper, team);
  const eveningBefore = { day: addDays(game.day, -1), time: "20:00" };
  const threeHours = { day: game.day, time: "16:00" };
  const player = await newPerson();

  await openAs(page, juniper, managePath(team.id));
  await pageWorks(page);
  await button(page, "Change team").click();
  await expectTime(page, "On the day of the game", "8:00 AM");
  await expect(teamForm(page)).toContainText(TEAM_NOTE);
  await chooseTime(page, "The day before", "8:00 PM");
  await sendTeam(page).click();
  await expect(teamForm(page)).toHaveCount(0);
  // What just appeared does nothing for half a second.
  await settle(page);
  await button(page, "Change team").click();
  await expectTime(page, "The day before", "8:00 PM");

  await page.goto(gamePath(team, game.id));
  await expect(main(page)).toContainText(generated(eveningBefore));
  await pageWorks(page);
  await openForm(page);
  await expectTime(page, "As usual for the team");
  await expectNote(page, asSet(eveningBefore));
  await chooseTime(page, "Hours before the start", "3 hours");
  await expectNote(page, asSet(threeHours));
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(main(page)).toContainText(generated(threeHours));
  await openAs(player, marlowe, gamePath(team, game.id));
  await expect(main(player)).toContainText(generated(threeHours));

  await settle(page);
  await openForm(page);
  await expectTime(page, "Hours before the start", "3 hours");
  await chooseTime(page, "As usual for the team");
  await expectNote(page, asSet(eveningBefore));
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(main(page)).toContainText(generated(eveningBefore));
  await player.reload();
  await expect(main(player)).toContainText(generated(eveningBefore));
});

test("LOCK-1 SCH-1 TEAM-6 the text under the field follows what is typed for a new game, by the team's clock, and it's what happens", async ({
  newPerson,
}) => {
  // It is always another time there than in Phoenix, and often another day.
  const page = await newPerson({ timezoneId: "Asia/Tokyo" });
  const juniper = await newAccount("Juniper");
  const team = await newTeam(juniper);
  await moveTeam(juniper, team, PHOENIX);
  await openAs(page, juniper, newGamePath(team));
  const day = dayIn(9, PHOENIX);
  await expectTime(page, "As usual for the team");
  await expectNote(page, null);
  await fillGame(page, { day });
  await expectNote(page, null);
  await fillGame(page, { time: "19:00" });
  await expectNote(page, asSet({ day, time: "08:00" }, PHOENIX));
  await fillGame(page, { time: "09:00" });
  await expectNote(page, notAsSet({ day, time: "07:00" }, PHOENIX));
  await chooseTime(page, "The day before", "8:00 PM");
  await expectNote(page, asSet({ day: addDays(day, -1), time: "20:00" }, PHOENIX));

  const inTwoHours = clockIn(PHOENIX, 110);
  const hourBefore = new Date(Date.parse(`${inTwoHours.day}T${inTwoHours.time}Z`) - 3_600_000).toISOString();
  const closes = { day: hourBefore.slice(0, 10), time: hourBefore.slice(11, 16) };
  await fillGame(page, { ...inTwoHours, location: "Main gym" });
  await expectNote(page, AT_ONCE);
  await chooseTime(page, "Hours before the start", "1 hour");
  await expectNote(page, asSet(closes, PHOENIX));
  await sendGame(page).click();
  await expect(page).toHaveURL(/\/games\/[\da-f-]{36}$/);
  await expect(main(page)).toContainText(generated(closes, PHOENIX));
});

test("LOCK-15 LOCK-16 a new time for a game that has locked keeps its lineup, and the form says when that time counts", async ({ page }) => {
  const { juniper, team, game } = await earlyGame(SEVEN, SEVEN_PLAN);
  const version = await storedVersion(game);
  await openAs(page, juniper, gamePath(team, game.id));
  await pageWorks(page);
  await openForm(page);
  await expectNote(page, HAS_LINEUP);
  await chooseTime(page, "The day before", "8:00 PM");
  await expectNote(page, HAS_LINEUP);
  await fillGame(page, { day: addDays(game.day, 1) });
  await expectNote(page, asSet({ day: game.day, time: "20:00" }));
  await fillGame(page, { day: game.day });
  await expectNote(page, HAS_LINEUP);
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(button(page, UNDO)).toBeVisible();
  expect(await storedVersion(game)).toBe(version);
  expect(await storedTimes(game)).toBe(`closed, undo until ${addDays(game.day, -1)} 20:00`);
});

test("LOCK-1 SCH-3 TEAM-6 a form that was opened before the time changed in another tab doesn't undo that", async ({ page }) => {
  const evening = { p_lineup_when: "day_before", p_lineup_time: "20:00", p_lineup_hours: null };
  await openEach(page, [
    async ({ page, juniper, team, game }) => {
      await openForm(page);
      await callAs(juniper, "save_game", {
        p_team_id: team.id, p_game_id: game.id, p_day: game.day, p_start_time: game.time,
        p_location: game.location, p_opponent: null, p_notes: null, ...evening,
      });
      const before = await storedGames(team);
      await fillGame(page, { notes: "Side door" });
      await sendGame(page).click();
      await expect(told(page, GAME_CHANGED)).toBeVisible();
      expect(await storedGames(team)).toBe(before);
    },
    async ({ page, juniper, team }) => {
      await page.goto(managePath(team.id));
      await pageWorks(page);
      await button(page, "Change team").click();
      await callAs(juniper, "save_team", { p_team_id: team.id, p_name: team.name, p_time_zone: "America/Denver", ...evening });
      await field(page, "Team name").fill("Night Owls");
      await sendTeam(page).click();
      await expect(told(page, TEAM_CHANGED)).toBeVisible();
      const now = { name: "Falcons", lineupTime: { when: "day_before", time: "20:00", hours: null } };
      expect(await callAs(juniper, "get_team", { p_team_id: team.id })).toMatchObject(now);
    },
  ]);
});
