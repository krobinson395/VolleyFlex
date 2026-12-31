// Pickup never needs an account, and doesn't notice one (PICK-1, PICK-2). The other
// pickup tests run on the site with accounts off.
import { expect } from "@playwright/test";
import {
  expectSignedIn,
  expired,
  newAccount,
  openAccount,
  openProfile,
  putSession,
  type Account,
} from "./accounts";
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
  runAsOwner,
  saveEntry,
  test,
  type Session,
} from "./pickup";
import { accountsSettings, accountsSite } from "./sites";
import { askToDeleteAccount, expectDeleted, joinTeam, newTeam } from "./teams";

test.describe.configure({ mode: "parallel" });
test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite });

/** Counts what the pickup tables hold that could lead to an account. */
const linksTo = ({ id, email, displayName }: Account) =>
  runAsOwner(
    `select count(*) from pg_class
     where relnamespace = 'public'::regnamespace and relkind = 'r' and relname like 'pickup%'
       and query_to_xml(format('select * from %s', oid::regclass), true, true, '')::text
         ~ '${id}|${email}|${displayName}'`,
  );

for (const state of ["signed out", "signed in"]) {
  test(`PICK-1 PICK-2 PICK-4 seven friends get a lineup with accounts on, ${state}`, async ({
    newPerson,
  }) => {
    const [host, player] = await Promise.all([newPerson(), newPerson()]);
    const accounts: Account[] = [];
    const teamName = `Falcons${crypto.randomUUID().slice(0, 8)}`;
    if (state === "signed in") {
      // Random, to find them in the tables.
      const names = ["Marlowe", "Juniper"].map((name) => name + crypto.randomUUID().slice(0, 8));
      accounts.push(...(await Promise.all(names.map((name) => newAccount(name)))));
      const team = await newTeam(accounts[0], teamName);
      await joinTeam(accounts[1], team.code);
    }
    // Every cookie that the browsers send, apart from those to account pages.
    const cookiesSent: Promise<string>[] = [];
    for (const [index, page] of [host, player].slice(0, accounts.length).entries()) {
      // Has the site renew the session, so that the cookies are the site's own.
      await putSession(page.context(), expired(accounts[index].session));
      const opened = await openAccount(page);
      await expectSignedIn(page, accounts[index].displayName!);
      expect((await opened.request().allHeaders()).cookie).toContain("sb-");
      page.on("response", (response) =>
        cookiesSent.push(response.request().allHeaders().then(({ cookie }) => cookie ?? "")),
      );
    }

    await host.goto("/");
    await button(host, "Start a pickup session").click();
    await expect(heading(host, "Your pickup session")).toBeVisible();
    const hostToken = host.url().split("/").at(-1)!;
    const joinCode = (await field(host, "Join link").inputValue()).split("/").at(-1)!;
    const session: Session = { hostToken, joinCode };

    await player.goto(joinPath(session));
    await expect(field(player, "Your name")).toHaveValue("");
    for (const { displayName, email } of accounts) {
      const source = await player.content();
      expect(source).not.toContain(displayName);
      expect(source).not.toContain(email);
      expect(source).not.toContain(teamName);
    }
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

    // Nobody is asked to sign in, and the session stays out of it.
    for (const page of [host, player]) {
      await expect(main(page)).not.toContainText(/sign in|account/i);
    }
    expect((await Promise.all(cookiesSent)).join()).not.toContain("sb-");
    for (const account of accounts) {
      expect(await linksTo(account)).toBe("0");
      expect(await linksTo({ ...account, displayName: teamName })).toBe("0");
    }

    if (state === "signed in") {
      player.removeAllListeners("response");
      await openProfile(player);
      await (await askToDeleteAccount(player)).click();
      await expectDeleted(player);
      await player.goto(joinPath(session));
      await expect(main(player), "ACC-4: their entry is still there").toContainText("You're playing Setter");
      expect((await getAsHost(session)).players).toEqual(players);
    }
  });
}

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
