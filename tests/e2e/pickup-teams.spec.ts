// Making teams, or one lineup, from the players in a pickup session.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, press } from "./breaking";
import {
  addPlayers,
  button,
  callDatabase,
  createSession,
  expectNoOtherTeams,
  expectScreenPasses,
  field,
  getAsHost,
  heading,
  hostPath,
  join,
  joinPath,
  main,
  pageSource,
  saveEntry,
  test,
  visibleText,
  type Session,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const POSITIONS = ["setter", "outside", "middle", "opposite", "libero"];

type Entry = [name: string, first: string, second: string | null, sub?: boolean];
type Placement = { team: number; position: string; isSub: boolean };
type Placed = Placement & { name: string };

// Everyone can have their first choice, so there is only one best lineup.
const CERTAIN: Entry[] = [
  ["Aster", "setter", "libero"],
  ["Bramble", "outside", "middle"],
  ["Clover", "outside", "middle"],
  ["Dahlia", "middle", "outside"],
  ["Fern", "middle", "opposite"],
  ["Gorse", "opposite", "setter"],
  ["Heather", "libero", "fill"],
];
// Aster and Gorse can trade Setter and Opposite. Nothing else can change, so
// there are exactly two best lineups.
const TRADING: Entry[] = CERTAIN.map((entry) =>
  ["Aster", "Gorse"].includes(entry[0]) ? [entry[0], "setter", "opposite"] : entry,
);

const deviceOf = (name: string) => `device-${name}`;

/** One at a time, so that they join in this order. */
async function addEntries(session: Session, entries: Entry[]) {
  for (const [name, first, second, sub] of entries) {
    const { error } = await saveEntry(session, deviceOf(name), name, first, second, sub);
    expect(error, name).toBeNull();
  }
}

/** Everyone's place, or nothing for people without one. */
async function placesOf(session: Session): Promise<Placed[]> {
  const { players } = await getAsHost(session);
  return players
    .filter(({ placement }: { placement: Placement | null }) => placement)
    .map(({ name, placement }: { name: string; placement: Placement }) => ({
      name,
      ...placement,
    }));
}

/** Saves teams of these sizes without the website, each with a full lineup. */
async function saveTeams(session: Session, sizes: number[]) {
  const spots = [
    ...["setter", "outside", "outside", "middle", "middle", "opposite", "libero"],
    ...["outside", "middle", "opposite", "libero", "outside", "middle", "outside"],
  ];
  const { error } = await callDatabase("save_pickup_teams", {
    p_host_token: session.hostToken,
    p_entries_version: (await getAsHost(session)).entriesVersion,
    p_placements: sizes.flatMap((size, team) =>
      spots.slice(0, size).map((position, place) => ({
        team: team + 1,
        position,
        isSub: place >= 7,
      })),
    ),
  });
  expect(error).toBeNull();
}

const teamSizesOf = (places: Placed[]) =>
  [...new Set(places.map(({ team }) => team))]
    .map((team) => places.filter((place) => place.team === team).length)
    .sort((a, b) => b - a);

const positionOf = (places: Placed[], name: string) =>
  places.find((place) => place.name === name)?.position;

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wholeWord = (text: string, flags = "g") =>
  new RegExp(`(?<![\\p{L}\\p{N}])${escape(text)}(?![\\p{L}\\p{N}])`, `u${flags}`);

/** The text from a heading to the next one, not counting headings inside a team. */
async function sectionText(page: Page, title: string) {
  await expect(heading(page, title)).toBeVisible();
  const text = await visibleText(page);
  const inside = new RegExp(`^(subs|${POSITIONS.join("|")})$`, "i");
  const titles = (await main(page).getByRole("heading").allInnerTexts()).filter(
    (other) => !inside.test(other.trim()),
  );
  const start = text.search(new RegExp(`^${escape(title)}$`, "m")) + title.length;
  const ends = [...titles, "Not placed yet"]
    .map((other) => text.slice(start).search(new RegExp(`^${escape(other)}`, "m")))
    .filter((index) => index >= 0);
  return text.slice(start, start + Math.min(text.length, ...ends));
}

/** Checks who a team shows, where they play and in what order. */
async function expectLineup(page: Page, title: string, places: Placed[]) {
  const text = await sectionText(page, title);
  const labels = [...text.matchAll(new RegExp(`\\b(${POSITIONS.join("|")})\\b`, "gi"))].map(
    (match) => ({ at: match.index, position: match[0].toLowerCase() }),
  );
  const shown = places
    .map((place) => {
      const found = [...text.matchAll(wholeWord(place.name))];
      expect(found, `${place.name} is shown once under ${title}`).toHaveLength(1);
      const at = found[0].index;
      return {
        ...place,
        at,
        before: labels.findLast((label) => label.at < at)?.position,
        after: labels.find((label) => label.at > at)?.position,
      };
    })
    .sort((a, b) => a.at - b.at);

  // The position is either a heading over the names or written after each one.
  const isRight = (side: "before" | "after") =>
    shown.every((place) => place[side] === place.position);
  expect(isRight("before") || isRight("after"), `positions in:\n${text}`).toBe(true);

  const orderOf = ({ position, isSub }: Placement) =>
    POSITIONS.indexOf(position) + (isSub ? POSITIONS.length : 0);
  expect(shown.map(orderOf), `order in:\n${text}`).toEqual(
    shown.map(orderOf).sort((a, b) => a - b),
  );
  const subsAt = text.search(/^subs$/im);
  const firstSub = shown.find(({ isSub }) => isSub);
  const lastStarter = shown.findLast(({ isSub }) => !isSub)!;
  if (firstSub) {
    expect(subsAt).toBeGreaterThan(lastStarter.at);
    expect(subsAt).toBeLessThan(firstSub.at);
  } else {
    expect(subsAt, "Subs is only shown when there are any").toBe(-1);
  }
}

const teamsDropdown = (page: Page) => field(page, "Number of teams");
const chosenOption = (page: Page) => teamsDropdown(page).locator("option:checked");
const nothingToChange = (page: Page) =>
  page.getByText("This is already the best lineup for everyone's choices.");

test("PICK-4 PICK-7 seven people get one lineup from one button, and everyone sees it", { tag: "@quick" }, async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player, visitor] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  await addEntries(session, CERTAIN.slice(1));

  await visitor.goto(joinPath(session));
  await expect(main(visitor)).toContainText("Heather");
  await expect(heading(visitor, "Lineup")).toHaveCount(0);

  await host.goto(hostPath(session));
  await expect(heading(host, "Assign positions")).toBeVisible();
  await expect(main(host)).toContainText("One team of 7.");
  await expect(main(host)).toContainText(/everyone with the join link/i);
  await expect(host.getByRole("combobox")).toHaveCount(0);
  await expect(heading(host, "Your lineup")).toHaveCount(0);
  await expectNoOtherTeams(host);

  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  await expect(button(host, "Reshuffle")).toBeVisible();
  await expect(button(host, "Assign positions")).toHaveCount(0);
  const expected = CERTAIN.map(([name, first]) => ({
    name,
    team: 1,
    position: first,
    isSub: false,
  }));
  expect(await placesOf(session)).toEqual(expected);
  await expectLineup(host, "Your lineup", expected);
  await expectNoOtherTeams(host);
  // The host still has the list with everyone's choices, below the lineup.
  const hostText = await visibleText(host);
  expect(hostText.indexOf("Your lineup")).toBeLessThan(hostText.indexOf("Players (7)"));
  expect(hostText.slice(hostText.indexOf("Players (7)"))).toMatch(
    /Gorse\s+Opposite, then Setter/,
  );

  await player.reload();
  await visitor.reload();
  for (const page of [player, visitor]) {
    await expectLineup(page, "Lineup", expected);
    await expectNoOtherTeams(page);
    // The plain list of names is gone, so this name is only in the lineup.
    expect((await visibleText(page)).match(wholeWord("Heather"))).toHaveLength(1);
  }
  const playerText = await visibleText(player);
  expect(playerText).toContain("You're playing Setter");
  expect(playerText.indexOf("You're playing")).toBeLessThan(playerText.search(/^Lineup$/m));
  await expect(heading(visitor, "Join this pickup session")).toBeVisible();
  expect(await visibleText(visitor)).not.toMatch(/You're (playing|on|a sub)/);
});

test("PICK-4 in one team of 8, the sub is shown and told so", async ({ newPerson }) => {
  const session = await createSession();
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  await addEntries(session, CERTAIN);
  // The only volunteer, for a position that two others want.
  await join(player, session, { name: "Ivy", first: "Middle", second: "Outside", sub: true });

  await host.goto(hostPath(session));
  await expect(main(host)).toContainText("One team of 8.");
  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  const places = await placesOf(session);
  expect(places.at(-1)).toEqual({ name: "Ivy", team: 1, position: "middle", isSub: true });
  await expectLineup(host, "Your lineup", places);

  await player.reload();
  await expect(main(player)).toContainText("You're a sub at Middle");
  await expectLineup(player, "Lineup", places);
  await expectNoOtherTeams(player);
});

test("PICK-4 PICK-5 thirteen people can be two teams or one", async ({ newPerson }) => {
  const session = await createSession();
  const [host, player, visitor] = await Promise.all([newPerson(), newPerson(), newPerson()]);
  // Nobody else minds where they play, so Aster is sure to be a Setter.
  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  await addPlayers(session, 12);

  await host.goto(hostPath(session));
  await expect(heading(host, "Make teams")).toBeVisible();
  await expect(teamsDropdown(host).locator("option")).toHaveText([
    "1 team of 13",
    "2 teams of 7 and 6",
  ]);
  await expect(chosenOption(host)).toHaveText("2 teams of 7 and 6");
  await button(host, "Assign positions").click();
  await expect(heading(host, "Team 1")).toBeVisible();

  let places = await placesOf(session);
  expect(places).toHaveLength(13);
  expect(teamSizesOf(places)).toEqual([7, 6]);
  const { team } = places[0];
  await player.reload();
  await visitor.goto(joinPath(session));
  await expect(main(player)).toContainText(`You're on Team ${team}, playing Setter`);
  for (const page of [host, player, visitor]) {
    for (const number of [1, 2]) {
      await expectLineup(
        page,
        `Team ${number}`,
        places.filter((place) => place.team === number),
      );
    }
    await expect(heading(page, "Team 3")).toHaveCount(0);
    await expect(heading(page, "Your lineup").or(heading(page, "Lineup"))).toHaveCount(0);
  }

  // One team instead. It replaces both.
  await teamsDropdown(host).selectOption({ label: "1 team of 13" });
  await button(host, "Reshuffle").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  places = await placesOf(session);
  expect(teamSizesOf(places)).toEqual([13]);
  await player.reload();
  await visitor.reload();
  await expect(main(player)).toContainText("You're playing Setter");
  await expectLineup(host, "Your lineup", places);
  await expectLineup(visitor, "Lineup", places);
  for (const page of [host, player, visitor]) await expectNoOtherTeams(page);

  // The dropdown starts at what there is now, not at the suggestion.
  await host.reload();
  await expect(chosenOption(host)).toHaveText("1 team of 13");
});

test("PICK-4 reshuffling one team always gives a different lineup if there is one", async ({
  page,
}) => {
  const session = await createSession();
  await addEntries(session, TRADING);
  await page.goto(hostPath(session));
  await button(page, "Assign positions").click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  let places = await placesOf(session);
  expect([positionOf(places, "Aster"), positionOf(places, "Gorse")].sort()).toEqual([
    "opposite",
    "setter",
  ]);
  // A new draw that didn't look at the last one would repeat it half the time.
  for (let round = 1; round <= 8; round += 1) {
    const before = positionOf(places, "Aster");
    await button(page, "Reshuffle").click();
    await expect
      .poll(async () => positionOf((places = await placesOf(session)), "Aster"), `round ${round}`)
      .toBe(before === "setter" ? "opposite" : "setter");
  }
  await expect(button(page, "Reshuffle")).toBeVisible();
  await expect(async () => expectLineup(page, "Your lineup", places)).toPass({ timeout: 3000 });
  await expect(nothingToChange(page)).toHaveCount(0);
});

const HOST_OUTDATED = "The players have changed since. Reshuffle to include everyone.";
const LINEUP_OUTDATED = "The players have changed since this lineup was made.";

test("PICK-4 PICK-7 a lineup stays until it is run again, whoever joins, leaves or changes", async ({
  newPerson,
}) => {
  const session = await createSession();
  const [host, player, late, visitor] = await Promise.all([
    newPerson(),
    newPerson(),
    newPerson(),
    newPerson(),
  ]);
  await addEntries(session, CERTAIN.slice(1));
  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  await host.goto(hostPath(session));
  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  const original = await placesOf(session);

  const expectStatus = async (isOutdated: boolean) => {
    await Promise.all([host.reload(), visitor.goto(joinPath(session))]);
    await expect(host.getByText(HOST_OUTDATED)).toHaveCount(isOutdated ? 1 : 0);
    await expect(visitor.getByText(LINEUP_OUTDATED)).toHaveCount(isOutdated ? 1 : 0);
    await expectNoOtherTeams(host);
    await expectNoOtherTeams(visitor);
  };
  const reshuffle = async () => {
    await button(host, "Reshuffle").click();
    await expect(host.getByText(HOST_OUTDATED)).toHaveCount(0);
    expect((await getAsHost(session)).teamsStatus).toBe("current");
  };
  await expectStatus(false);

  // A new name is only a new name.
  await saveEntry(session, deviceOf("Bramble"), "Bracken", "outside", "middle");
  await expectStatus(false);
  await expect(main(visitor)).toContainText("Bracken");
  await expect(main(visitor)).not.toContainText("Bramble");

  // Joining
  await join(late, session, { name: "Ivy", first: "Middle", second: "Outside", sub: true });
  const lateText = await visibleText(late);
  expect(lateText).not.toMatch(/You're (playing|on|a sub)/);
  expect(lateText).toContain(LINEUP_OUTDATED);
  await expectStatus(true);
  const renamed = original.map((place) =>
    place.name === "Bramble" ? { ...place, name: "Bracken" } : place,
  );
  for (const [page, title] of [[host, "Your lineup"], [visitor, "Lineup"]] as const) {
    await expectLineup(page, title, renamed);
    await expect(main(page)).toContainText(/Not placed yet\s*Ivy/);
  }
  await reshuffle();
  await expectStatus(false);
  await expect(main(visitor)).not.toContainText("Not placed yet");
  await expectLineup(visitor, "Lineup", await placesOf(session));
  expect(await placesOf(session)).toHaveLength(8);

  // Leaving
  await player.reload();
  await expect(main(player)).toContainText("You're playing Setter");
  await button(player, "Remove my entry").click();
  await button(player, "Yes, remove me").click();
  await expect(heading(player, "Join this pickup session")).toBeVisible();
  await expect(main(player)).not.toContainText("Aster");
  await expect(main(player)).not.toContainText("You're playing");
  await expectStatus(true);
  await expect(main(host)).not.toContainText("Aster");
  await expectLineup(visitor, "Lineup", await placesOf(session));
  expect(await placesOf(session)).toHaveLength(7);
  await reshuffle();
  expect(await placesOf(session)).toHaveLength(7);

  // Changing choices, which nobody else is told about.
  const before = await placesOf(session);
  await button(late, "Change my entry").click();
  await field(late, "First choice").selectOption({ label: "Setter" });
  await button(late, "Save changes").click();
  await expect(heading(late, "You're in")).toBeVisible();
  await expectStatus(true);
  expect(await placesOf(session)).toEqual(before);
  await reshuffle();
  await late.reload();
  await expect(main(late)).toContainText("You're playing Setter");
});

test("PICK-4 losing the connection while assigning is explained, and pressing twice sends once", async ({
  page,
}) => {
  const session = await createSession();
  await addEntries(session, CERTAIN);
  await page.goto(hostPath(session));
  await expect(button(page, "Assign positions")).toBeVisible();
  const nextReply = await holdReplies(page, hostPath(session));
  let sent = 0;
  page.on("request", (request) => {
    if (request.method() === "POST") sent += 1;
  });

  await press(page, "Assign positions");
  const waiting = button(page, "Assigning…");
  await expect(waiting).toBeFocused();
  await expect(waiting).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByRole("status").filter({ hasText: "Assigning…" })).toHaveCount(1);
  await page.keyboard.press("Enter");
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();
  await expect(button(page, "Assign positions")).toBeFocused();
  expect(sent).toBe(1);
  expect(await placesOf(session)).toEqual([]);

  // The same problem again is announced again. Each time, the button pauses first.
  await expect(button(page, "Assign positions")).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(connectionProblem(page)).toHaveCount(0);
  await nextReply("is lost");
  await expect(connectionProblem(page)).toBeVisible();

  await expect(button(page, "Assign positions")).toBeEnabled();
  await page.keyboard.press("Enter");
  await expect(waiting).toBeVisible();
  await nextReply("arrives");
  await expect(heading(page, "Your lineup")).toBeVisible();
  await expect(connectionProblem(page)).toHaveCount(0);
  expect(sent).toBe(3);
  // Keyboard users keep a place on the page.
  expect(await page.evaluate(() => document.activeElement?.tagName)).not.toBe("BODY");
});

test("PICK-4 trying again shows the lineup when it was saved but the reply was lost", async ({
  page,
}) => {
  const session = await createSession();
  await addEntries(session, CERTAIN);
  await page.goto(hostPath(session));
  let lost = false;
  await page.route("**" + hostPath(session), async (route) => {
    if (route.request().method() !== "POST" || lost) return route.fallback();
    lost = true;
    await route.fetch();
    await route.abort("connectionreset");
  });
  await button(page, "Assign positions").click();
  await expect(connectionProblem(page)).toBeVisible();
  const places = await placesOf(session);
  expect(places).toHaveLength(7);

  await button(page, "Assign positions").or(button(page, "Reshuffle")).click();
  await expect(heading(page, "Your lineup")).toBeVisible();
  await expectLineup(page, "Your lineup", places);
});

test("PICK-7 the join link shows places but no choices, in the page or its source", async ({
  newPerson,
}) => {
  const session = await createSession();
  await addEntries(session, CERTAIN);
  const visitor = await newPerson();
  // The source names every position in the form and in the lineup, so this counts
  // words instead. The places are always the same, whatever the choices are.
  const look = async () => {
    await saveTeams(session, [7]);
    await visitor.goto(joinPath(session));
    await expect(heading(visitor, "Lineup")).toBeVisible();
    const source = await pageSource(visitor.context(), joinPath(session));
    expect(source).toContain("Heather");
    expect(source).not.toContain(session.hostToken);
    expect(source).not.toMatch(/entriesVersion/);
    return {
      text: await visibleText(visitor),
      counts: [...POSITIONS, "fill", "sub\\W{0,6}true", "willing"].map(
        (word) => source.match(new RegExp(word, "gi"))?.length ?? 0,
      ),
    };
  };
  const before = await look();
  await addEntries(session, [
    ["Aster", "fill", null, true],
    ["Bramble", "libero", "opposite", true],
    ["Heather", "setter", "middle", true],
  ]);
  const after = await look();
  expect(after).toEqual(before);
  await expect(button(visitor, "Assign positions")).toHaveCount(0);
  await expect(button(visitor, "Reshuffle")).toHaveCount(0);
  await expect(teamsDropdown(visitor)).toHaveCount(0);
});

// 40 characters with nowhere to break the line.
const longName = "Wimberlodaquintafrosselmarupindevotalkee";

for (const colorScheme of ["light", "dark"] as const) {
  test(`QUAL-1 QUAL-2 lineups and teams fit and are accessible in ${colorScheme} mode`, { tag: colorScheme === "light" ? "@wide" : [] }, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    const check = (screen: string) => expectScreenPasses(page, colorScheme, screen);
    const session = await createSession();

    // One team, with a long name, a sub and someone who isn't placed.
    await join(page, session, { name: longName, first: "Setter", second: "Libero" });
    await addPlayers(session, 7);
    await page.goto(hostPath(session));
    await expect(button(page, "Assign positions")).toBeVisible();
    await check("The host page before assigning");
    await saveTeams(session, [8]);
    await saveEntry(session, "late", `${longName.slice(0, 38)}ab`);
    await page.reload();
    await expect(page.getByText(HOST_OUTDATED)).toBeVisible();
    await check("The host page with an outdated lineup");
    await page.goto(joinPath(session));
    await expect(main(page)).toContainText("You're playing Setter");
    await check("The join page with an outdated lineup");

    // As many players and teams as there can be.
    await addPlayers(session, 40);
    await page.goto(hostPath(session));
    const options = teamsDropdown(page).locator("option");
    await expect(options).toHaveCount(6);
    await expect(options.first()).toHaveText(/^3 teams of 14/);
    await expect(options.last()).toHaveText(/^8 teams of 6\D.*5/);
    await saveTeams(session, [6, 6, 5, 5, 5, 5, 5, 5]);
    await page.reload();
    await expect(heading(page, "Team 8")).toBeVisible();
    await expect(chosenOption(page)).toHaveText(/^8 teams/);
    await check("The host page with 42 players in 8 teams");
    await page.goto(joinPath(session));
    await expect(heading(page, "Team 8")).toBeVisible();
    await expect(main(page)).toContainText("You're on Team 1, playing Setter");
    await check("The join page with 42 players in 8 teams");
  });
}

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
