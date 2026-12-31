import { notFound } from "next/navigation";
import { connection } from "next/server";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { DeleteAccount, DeletedArea } from "@/accounts/screens/delete-account";
import { SignedOut, Unreachable } from "@/accounts/screens/no-account";
import { Profile } from "@/accounts/screens/profile";
import { SignOutButton } from "@/accounts/screens/sign-out-button";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import type { TeamSummary } from "@/accounts/teams";

// Every part of this page depends on who is signed in.
export const instant = false;

/** "Your account": the name, signing out and deleting the account. */
export default async function ProfilePage() {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  // Whoever leads a team can't delete their account yet.
  const account = await getAccount((read) => read<TeamSummary[]>("get_my_teams"));

  let state: string;
  let content;
  if (account === "unreachable") {
    state = account;
    content = <Unreachable />;
  } else if (account === null) {
    state = "signed out";
    content = <SignedOut />;
  } else if (account.displayName === null) {
    state = "signing up";
    content = (
      <p>
        To see your account, first{" "}
        <a href="/account" className="underline">
          finish signing up
        </a>
        .
      </p>
    );
  } else {
    const { userId, displayName, more: teams } = account;
    state = "signed in";
    content = (
      // The key gives another account a page of its own, instead of this one's open form.
      <section key={userId} className="flex flex-col gap-6">
        <Profile userId={userId} displayName={displayName} />
        <SignOutButton />
        <DeleteAccount userId={userId} teams={teams ?? []} />
      </section>
    );
  }

  return (
    <AccountFrame title="Your account">
      <AccountHeading state={state}>Your account</AccountHeading>
      <DeletedArea isSignedOut={account === null}>{content}</DeletedArea>
    </AccountFrame>
  );
}
