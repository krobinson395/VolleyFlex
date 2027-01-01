// Two things the owner asked for: "Location" suggests where the team has played, and the page
// of a game leads back to the team. See docs/design/schedule.md.
import { expect } from "@playwright/test";
import { newAccount } from "./accounts";
import {
  cancelGame,
  dayIn,
  expectGame,
  fillGame,
  gameForm,
  gamePath,
  newGame,
  newGamePath,
  openForm,
  sendGame,
  startIn,
  storedLocations,
  suggestions,
} from "./games";
import { main, test } from "./pickup";
import { accountsSite } from "./sites";
import { joinTeam, newTeam, openAs } from "./teams";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

test("SCH-1 'Location' suggests each place of this team once, the latest game's first, and takes a new one too", async ({
  page,
}) => {
  const [juniper, marlowe] = await Promise.all(["Juniper", "Marlowe"].map(newAccount));
  const [team, others, empty] = [
    await newTeam(juniper),
    await newTeam(juniper, "Herons"),
    await newTeam(juniper, "Crows"),
  ];
  await joinTeam(marlowe, team.code);
  const odd = `Tom's "big" <b>gym</b> & café; {a}`;
  // Not in the order of their days, so that the order they were added in doesn't matter.
  const [upcoming, cancelled, , past] = [
    await newGame(juniper, team, { day: dayIn(20), location: "No Panic Gym" }),
    await newGame(juniper, team, { day: dayIn(30), location: "Off gym" }),
    await newGame(juniper, team, { day: dayIn(15), location: odd }),
    await newGame(juniper, team, { day: dayIn(5), location: "Past gym" }),
    await newGame(juniper, team, { day: dayIn(10), location: "no panic GYM" }),
    await newGame(juniper, team, { day: dayIn(9), location: "off gym" }),
  ];
  await cancelGame(juniper, cancelled);
  await startIn(-60 * 24, past);
  await newGame(juniper, others, { location: "Secret hall" });
  const places = ["Off gym", "No Panic Gym", odd, "Past gym"];

  await openAs(page, juniper, newGamePath(team));
  await expect.poll(() => suggestions(page)).toEqual(places);
  // Not part of what someone sees or sends without choosing it.
  await expect(page.locator("b")).toHaveCount(0);
  await fillGame(page, { day: dayIn(40), time: "18:15", location: "New gym" });
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expectGame(page, { day: dayIn(40), time: "18:15", location: "New gym" });
  await page.goto(newGamePath(team, upcoming.id));
  await expect.poll(() => suggestions(page)).toEqual(["New gym", ...places]);

  await page.goto(gamePath(team, upcoming.id));
  await openForm(page);
  await expect.poll(() => suggestions(page)).toEqual(["New gym", ...places]);
  // One that is suggested is saved exactly as it is.
  await fillGame(page, { location: odd });
  await sendGame(page).click();
  await expect(gameForm(page)).toHaveCount(0);
  await expect(main(page)).toContainText(odd);
  expect(await storedLocations(team)).toBe(`Past gym, off gym, no panic GYM, ${odd}, ${odd}, Off gym, New gym`);

  await page.goto(newGamePath(others));
  await expect.poll(() => suggestions(page)).toEqual(["Secret hall"]);
  await page.goto(newGamePath(empty));
  await expect(gameForm(page)).toBeVisible();
  expect(await suggestions(page)).toEqual([]);

  for (const path of [newGamePath(team), gamePath(team, upcoming.id)]) {
    await openAs(page, marlowe, path);
    await expect(main(page)).toContainText(path === newGamePath(team) ? "Only the captain can add games." : odd);
    await expect(page.locator("datalist")).toHaveCount(0);
    expect(await page.content()).not.toContain("Past gym");
  }
});
