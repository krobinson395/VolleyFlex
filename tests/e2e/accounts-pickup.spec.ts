// Pickup never needs an account (PICK-1, PICK-2). The other
// pickup tests run on the site with accounts off.
import { expect } from "@playwright/test";
import { withBreakableDatabase } from "./breaking";
import {
  button,
  field,
  fillForm,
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
import { accountsSettings, accountsSite } from "./sites";

test.describe.configure({ mode: "parallel" });
test.use({ baseURL: accountsSite });

test("PICK-1 PICK-2 PICK-4 seven friends get a lineup with accounts on, signed out", async ({
  newPerson,
}) => {
  const [host, player] = await Promise.all([newPerson(), newPerson()]);
  await host.goto("/");
  await button(host, "Start a pickup session").click();
  await expect(heading(host, "Your pickup session")).toBeVisible();
  const hostToken = host.url().split("/").at(-1)!;
  const joinCode = (await field(host, "Join link").inputValue()).split("/").at(-1)!;
  const session: Session = { hostToken, joinCode };

  await player.goto(joinPath(session));
  await expect(field(player, "Your name")).toHaveValue("");
  await join(player, session, { name: "Aster", first: "Setter", second: "Libero" });
  // Everyone can have their first choice, so there is only one best lineup.
  const others = [
    ["Bramble", "outside", "middle"],
    ["Clover", "outside", "middle"],
    ["Dahlia", "middle", "outside"],
    ["Fern", "middle", "opposite"],
    ["Gorse", "opposite", "setter"],
    ["Heather", "libero", "fill"],
  ];
  const answers = await Promise.all(
    others.map(([name, first, second]) => saveEntry(session, name, name, first, second)),
  );
  expect(answers.filter(({ ok }) => !ok)).toEqual([]);

  await host.reload();
  await expect(main(host)).toContainText("One team of 7.");
  await button(host, "Assign positions").click();
  await expect(heading(host, "Your lineup")).toBeVisible();
  await player.reload();
  await expect(main(player)).toContainText("You're playing Setter");
  await expect(heading(player, "Lineup")).toBeVisible();
  const { players } = await getAsHost(session);
  expect(
    players.map((one: { name: string; placement: { position: string } }) => [
      one.name,
      one.placement.position,
    ]),
  ).toEqual(
    expect.arrayContaining([["Aster", "setter"], ...others.map((other) => other.slice(0, 2))]),
  );

  // Nobody is asked to sign in.
  for (const page of [host, player]) {
    await expect(main(page)).not.toContainText(/sign in|account/i);
  }
});

test("PICK-1 PICK-2 pickup works while signing in is down, and never asks who is signed in", async ({
  page,
}, testInfo) => {
  const calls: string[] = [];

  await withBreakableDatabase(
    page,
    testInfo.parallelIndex,
    async (site, setLink, _address, beforeCalls) => {
      setLink("sign-in is down");
      beforeCalls((_name, path) => void calls.push(path));
      await page.goto(site);
      await button(page, "Start a pickup session").click();
      await expect(heading(page, "Your pickup session")).toBeVisible();
      const hostToken = page.url().split("/").at(-1)!;
      const joinCode = (await field(page, "Join link").inputValue()).split("/").at(-1)!;

      await page.goto(site + joinPath({ hostToken, joinCode }));
      await fillForm(page, { name: "Aster", first: "Setter", second: "Libero" });
      await field(page, "I'm 18 or older").check();
      await button(page, "Join").click();
      await expect(heading(page, "You're in")).toBeVisible();
      await page.goto(site + hostPath({ hostToken, joinCode }));
      await expect(main(page)).toContainText("Aster");
      expect(calls).toContain("/rest/v1/rpc/save_pickup_entry");
      expect(calls.filter((path) => path.startsWith("/auth/"))).toEqual([]);
    },
    accountsSettings,
  );
});
