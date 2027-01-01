// Where the captain ends up in the form for a lineup, which is longer than a phone's screen: at
// its start when it opens, and close to what they did when a field or button goes.
import { expect } from "@playwright/test";
import {
  addButton,
  choose,
  INCOMPLETE,
  openFormAs,
  OUT,
  placeField,
  PUBLISH,
  SEVEN,
  SEVEN_PLAN,
} from "./change-lineup";
import { closedGame, lockGame } from "./lineups";
import { button, heading, main, test } from "./pickup";
import { accountsSite } from "./sites";

test.skip(({ viewport }) => viewport!.width > 360, "The same at every size");
test.use({ baseURL: accountsSite, timezoneId: "America/Denver" });

test("LOCK-6 LOCK-7 QUAL-1 the form opens at its start, and the focus is never lost", async ({ page }) => {
  const setting = await closedGame({ ...SEVEN, Fern: null });
  await lockGame(setting.game, SEVEN_PLAN);
  await openFormAs(page, setting);
  await expect(heading(page, "Change lineup")).toBeInViewport();
  await expect(placeField(page, "Juniper")).toBeFocused();

  await choose(page, "Bramble", OUT);
  await expect(placeField(page, "Clover")).toBeFocused();
  await choose(page, "Elder", OUT);
  await expect(placeField(page, "Dahlia"), "after the last one, the one before").toBeFocused();
  await addButton(page, "Fern").click();
  await expect(placeField(page, "Fern")).toBeFocused();
  await expect(placeField(page, "Fern")).toBeInViewport();

  // What is missing is far above the button.
  await button(page, PUBLISH).click();
  await expect(main(page).getByText(INCOMPLETE, { exact: true })).toBeInViewport();
});
