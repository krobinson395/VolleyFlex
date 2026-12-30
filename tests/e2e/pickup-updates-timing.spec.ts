// Coming back to a page, or pressing Refresh, in the moment a form is being sent.
// See "Keeping pages up to date" in docs/design/pickup.md.
import { expect, type Page } from "@playwright/test";
import { connectionProblem, holdReplies, press } from "./breaking";
import {
  addPlayers,
  button,
  countSent,
  createSession,
  hostPath,
  joinPath,
  settle,
  test,
} from "./pickup";

test.describe.configure({ mode: "parallel" });

/** Does something as soon as a button says this, before the page is even drawn. */
const whenItSays = (page: Page, waiting: string, action: "return" | "press Refresh") =>
  page.evaluate(
    ({ waiting, action }) => {
      const buttons = () => [...document.querySelectorAll("button")];
      new MutationObserver((_changes, observer) => {
        if (!buttons().some((one) => one.textContent === waiting)) return;
        observer.disconnect();
        document.body.dataset.wasInTime = "yes";
        if (action === "press Refresh") {
          return buttons().find((one) => one.textContent === "Refresh")!.click();
        }
        window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
        document.dispatchEvent(new Event("visibilitychange"));
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    },
    { waiting, action },
  );

for (const [send, waiting, pathTo] of [
  ["Join", "Joining…", joinPath],
  ["Assign positions", "Assigning…", hostPath],
] as const) {
  for (const action of ["return", "press Refresh"] as const) {
    test(`an update never overtakes "${send}" (${action})`, async ({ page }) => {
      const session = await createSession();
      await addPlayers(session, 7);
      await page.goto(pathTo(session));
      await expect(button(page, send)).toBeVisible();
      const nextReply = await holdReplies(page, pathTo(session));
      const sent = countSent(page);
      await whenItSays(page, waiting, action);
      await press(page, send);
      await expect(page.locator("body[data-was-in-time]")).toHaveCount(1);
      await settle(page);
      expect(sent.count).toBe(1);

      await nextReply("is lost");
      await expect(connectionProblem(page)).toBeVisible();
      if (action === "press Refresh") await nextReply("arrives");
      await settle(page);
      expect(sent.count).toBe(action === "return" ? 1 : 2);
      await expect(page.getByText("Up to date")).toHaveCount(action === "return" ? 0 : 1);
      await expect(connectionProblem(page)).toBeVisible();
    });
  }
}
