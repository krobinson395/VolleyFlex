/**
 * How the page gives up on an update and never on a form. Next.js has no way to
 * give a server action a signal, so src/instrumentation-client.ts takes it from
 * here for the next request it sends. That is the update's, because requests are
 * sent in order, and an update never starts while a form is waiting to be sent.
 */
let next: AbortSignal | undefined;

export function setUpdateSignal(signal: AbortSignal | undefined) {
  next = signal;
}

export function takeUpdateSignal(): AbortSignal | undefined {
  const signal = next;
  next = undefined;
  return signal;
}
