import Link from "next/link";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { UNREACHABLE } from "@/accounts/messages";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { GoogleButton } from "@/accounts/screens/google-button";
import { Profile } from "@/accounts/screens/profile";
import { SignOutButton } from "@/accounts/screens/sign-out-button";
import { getAccount } from "@/accounts/session";
import { isAccountsOn, UnreachableError } from "@/accounts/supabase";
import { PageTitle } from "@/app/page-title";
import { pageStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

/** What the callback says about a sign-in that didn't work. */
const PROBLEMS = new Map<unknown, string>([
  ["failed", "You're not signed in. Please try again."],
  ["unreachable", UNREACHABLE],
]);

async function findAccount() {
  try {
    return await getAccount();
  } catch (error) {
    if (error instanceof UnreachableError) return "unreachable";
    throw error;
  }
}

export default async function AccountPage({ searchParams }: PageProps<"/account">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const problem = PROBLEMS.get((await searchParams).problem);
  const account = await findAccount();

  let state: string;
  let content;
  if (account === "unreachable") {
    state = account;
    content = (
      <>
        <p>{UNREACHABLE}</p>
        <SignOutButton />
      </>
    );
  } else if (account === null) {
    state = "signed out";
    content = (
      <>
        {problem && <p className="font-medium text-danger">{problem}</p>}
        <p>
          An account is for teams that play a season together. You don&apos;t need one for
          pickup.
        </p>
        <GoogleButton />
        <p className="text-muted">
          Google will show an address that ends in supabase.co. That&apos;s the service we
          use for signing in.
        </p>
      </>
    );
  } else {
    state = account.displayName === null ? "signing up" : "signed in";
    content = (
      // The key gives another account a page of its own, instead of this one's open form.
      <Profile
        key={account.userId}
        userId={account.userId}
        displayName={account.displayName}
      />
    );
  }

  return (
    <main className={`${pageStyle} gap-8 py-12`}>
      <PageTitle title="Your account" />
      <p>
        <Link href="/" className="underline">
          VolleyFlex
        </Link>
      </p>
      <AccountHeading state={state} />
      <noscript>
        <p className="font-medium text-danger">Turn on JavaScript to use this page.</p>
      </noscript>
      {content}
    </main>
  );
}
