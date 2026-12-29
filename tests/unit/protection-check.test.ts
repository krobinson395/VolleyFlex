import { expect, test } from "vitest";

test("fails on purpose to prove GitHub blocks the merge", () => {
  expect("failing").toBe("passing");
});
