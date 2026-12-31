import { UNREACHABLE } from "../messages";
import { GoogleButton } from "./google-button";
import { GoogleNote } from "./google-note";
import { SignOutButton } from "./sign-out-button";

// What the dashboard and "Your account" both show when there is no account to show.

/** For someone who isn't signed in. */
export function SignedOut() {
  return (
    <>
      <p>
        An account is for teams that play a season together. You don&apos;t need one for
        pickup.
      </p>
      <GoogleButton />
      <GoogleNote />
    </>
  );
}

/** When Supabase doesn't answer. Signing out works even then. */
export function Unreachable() {
  return (
    <>
      <p>{UNREACHABLE}</p>
      <SignOutButton />
    </>
  );
}
