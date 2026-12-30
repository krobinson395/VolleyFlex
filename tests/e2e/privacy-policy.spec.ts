// The page at /privacy. See "Privacy policy page" in docs/design/pickup.md. The page
// itself, src/app/privacy/page.tsx, is the only copy of the policy. That it isn't
// there while pickup is off is in pickup-privacy.spec.ts, with the rest of that state.
import { expect, type Locator, type Page } from "@playwright/test";
import {
  button,
  createSession,
  expectFitsLargeText,
  expectScreenPasses,
  field,
  fillForm,
  heading,
  hostPath,
  joinPath,
  main,
  startAdding,
  test,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

const policyLink = (place: Locator) => place.locator('a[href="/privacy"]');

/** Opens the policy from a form, which has to leave the form's own page alone. */
async function openPolicy(page: Page, form: Locator) {
  await expect(policyLink(form)).toBeVisible();
  const [policy] = await Promise.all([
    page.context().waitForEvent("page"),
    policyLink(form).click(),
  ]);
  await expect(heading(policy, "Privacy policy")).toBeVisible();
  // The address of the page with the form is a secret.
  expect(await policy.evaluate(() => document.referrer)).toBe("");
  await policy.close();
}

for (const colorScheme of ["light", "dark"] as const) {
  test(`QUAL-1 QUAL-2 the privacy policy fits and is readable in ${colorScheme} mode`, async ({
    newPerson,
  }) => {
    const page = await newPerson({ colorScheme });
    await page.goto("/privacy");
    await expect(heading(page, "Privacy policy")).toBeVisible();
    await expectScreenPasses(page, colorScheme, "The privacy policy");
    // Colors make no difference to this one.
    if (colorScheme === "light") await expectFitsLargeText(page, "The privacy policy");
  });
}

// What it says and where it is linked are the same at every size.
test.describe("policy", () => {
  test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");

  test("PICK-2 PICK-6 the privacy policy keeps its main promises, without scripts", async ({
    newPerson,
  }) => {
    const page = await newPerson({ javaScriptEnabled: false });
    const response = await page.goto("/privacy");
    expect(response?.status()).toBe(200);
    await expect(heading(page, "Privacy policy")).toBeVisible();

    // Only what the features depend on, so that the owner can still edit the rest.
    const text = (await main(page).innerText()).replace(/\s+/g, " ").replaceAll("’", "'");
    for (const [what, promise] of [
      ["what is stored", /the name you enter/i],
      ["what is stored", /your position choices/i],
      ["what is stored", /that you confirmed you're 18 or older/i],
      ["what is stored on the device", /random code .* stored on your device/i],
      ["who sees names and teams", /anyone with a session's link can see its players' names and teams/i],
      ["who sees choices", /your position choices .* anyone with the session's host link/i],
      ["how long it is kept", /closes? 7 days after/i],
      ["how long it is kept", /deleted within a day/i],
      ["the age limit", /for people aged 18 and over/i],
    ] as const) {
      expect.soft(text, what).toMatch(promise);
    }
    // What visitors read is the finished policy.
    expect(text).not.toMatch(/draft|not published/i);

    // The address itself stays out of this file.
    const contact = main(page).locator('a[href^="mailto:"]').first();
    await expect(contact).toBeVisible();
    expect(await contact.getAttribute("href")).toMatch(/^mailto:[^@\s]+@[^@\s]+\.\w+$/);

    // Search engines may show it, unlike the pages with secrets.
    expect(response?.headers()["x-robots-tag"] ?? "").not.toContain("noindex");
    await expect(page.locator('meta[name="robots"][content*="noindex"]')).toHaveCount(0);

    await main(page).locator('a[href="/"]').first().click();
    await expect(heading(page, "VolleyFlex")).toBeVisible();
    await policyLink(main(page)).click();
    await expect(heading(page, "Privacy policy")).toBeVisible();
  });

  test("PICK-2 the join form links to the privacy policy, and nothing typed is lost", { tag: "@quick" }, async ({
    page,
  }) => {
    await page.goto(joinPath(await createSession()));
    await fillForm(page, { name: "Aster", first: "Libero", second: "Middle", sub: true });
    await field(page, "I'm 18 or older").check();
    const form = page.locator("form").filter({ has: button(page, "Join") });

    // Beside the text about who can see what.
    await expect(policyLink(form)).toBeVisible();
    const [link, about] = await Promise.all([
      policyLink(form).boundingBox(),
      form.getByText("Everyone with the link can see your name").boundingBox(),
    ]);
    const gap = Math.max(link!.y - (about!.y + about!.height), about!.y - (link!.y + link!.height));
    expect(gap, "pixels apart").toBeLessThan(40);

    await openPolicy(page, form);
    await expect(field(page, "Your name")).toHaveValue("Aster");
    await expect(field(page, "First choice")).toHaveValue("libero");
    await expect(field(page, "Second choice")).toHaveValue("middle");
    await expect(field(page, "I'm willing to be a sub")).toBeChecked();
    await button(page, "Join").click();
    await expect(heading(page, "You're in")).toBeVisible();
  });

  test("PICK-3 the form for adding a player links to the privacy policy, and nothing typed is lost", async ({
    page,
  }) => {
    await page.goto(hostPath(await createSession()));
    const form = await startAdding(page, { name: "Marlowe", first: "Setter", second: "Outside" });
    await openPolicy(page, form);
    await expect(field(page, "Name")).toHaveValue("Marlowe");
    await button(page, "Add player").click();
    await expect(page.getByText("Marlowe added.")).toBeVisible();
  });
});
