import { TIME_LIMIT } from "./pickup/time-limit";
import { takeUpdateSignal } from "./pickup/update-signal";

// Next.js runs this before the page starts. See "Weak signal" in
// docs/design/pickup.md.

const send = window.fetch;

/**
 * Gives up on a request for a server action when it takes too long, or when its
 * signal says so. Next.js would wait forever, and hold back every later one.
 */
window.fetch = async (input, init) => {
  if (!new Headers(init?.headers).has("next-action")) return send(input, init);

  const controller = new AbortController();
  const giveUp = () => controller.abort();
  const signals = [init?.signal, takeUpdateSignal()];
  for (const signal of signals) {
    if (signal?.aborted) giveUp();
    signal?.addEventListener("abort", giveUp);
  }
  // Not `AbortSignal.timeout`, because tests can't move its clock.
  const timer = setTimeout(giveUp, TIME_LIMIT);
  try {
    const response = await send(input, { ...init, signal: controller.signal });
    // An answer can stop halfway. Reading a copy to its end makes sure that the
    // page gets all of it or nothing.
    await response.clone().arrayBuffer();
    return response;
  } finally {
    // From here on, giving up is too late to do anything.
    clearTimeout(timer);
    for (const signal of signals) signal?.removeEventListener("abort", giveUp);
  }
};
