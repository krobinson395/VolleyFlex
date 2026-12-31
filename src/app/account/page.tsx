import { notFound } from "next/navigation";
import { connection } from "next/server";
import { readKeptInvite } from "@/accounts/invite-cookie";
import { UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { DeleteAccount, DeletedArea } from "@/accounts/screens/delete-account";
import { GoogleButton } from "@/accounts/screens/google-button";
import { GoogleNote } from "@/accounts/screens/google-note";
import { InviteDetails, InviteTitle } from "@/accounts/screens/invite";
import { Profile } from "@/accounts/screens/profile";
import { SignOutButton } from "@/accounts/screens/sign-out-button";
import { TeamList } from "@/accounts/screens/team-list";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { inviteState, type Invite, type TeamSummary } from "@/accounts/teams";
import { nameBoxStyle, subheadingStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

/** What the callback says about a sign-in that didn't work. */
const PROBLEMS = new Map<unknown, string>([
  ["failed", "You're not signed in. Please try again."],
  ["unreachable", UNREACHABLE],
]);

/** The dashboard: everything about someone's teams, and at the bottom their account. */
export default async function DashboardPage({ searchParams }: PageProps<"/account">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const problem = PROBLEMS.get((await searchParams).problem);
  const code = await readKeptInvite();
  const account = await getAccount((read) =>
    Promise.all([
      read<TeamSummary[]>("get_my_teams"),
      code ? read<Invite>("get_invite", { p_code: code }) : null,
    ]),
  );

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
        <GoogleNote />
      </>
    );
  } else {
    const { userId, displayName } = account;
    const [teams, invite] = account.more;
    state = displayName === null ? "signing up" : "signed in";
    // Without a name, choosing one comes first.
    const showsInvite = displayName !== null && code !== null;
    if (showsInvite) state += ` with an invite that is ${inviteState(invite)}`;
    content = (
      <>
        {showsInvite && (
          <section className="flex flex-col gap-3">
            <h2 className={`${subheadingStyle} ${nameBoxStyle}`}>
              <InviteTitle invite={invite} />
            </h2>
            <InviteDetails
              invite={invite}
              code={code}
              userId={userId}
              displayName={displayName}
              isKept
            />
          </section>
        )}
        {displayName === null && code !== null && (
          <p>After this, you can join the team you were invited to.</p>
        )}
        {displayName !== null && <TeamList teams={teams ?? []} />}
        {/* The key gives another account a page of its own, instead of this one's open
            form. */}
        <section key={userId} className="flex flex-col gap-6">
          {displayName !== null && <h2 className={subheadingStyle}>Your account</h2>}
          <Profile userId={userId} displayName={displayName} />
          {displayName !== null && <DeleteAccount userId={userId} teams={teams ?? []} />}
        </section>
      </>
    );
  }

  return (
    <AccountFrame title="Dashboard" isDashboard>
      <AccountHeading state={state}>Dashboard</AccountHeading>
      <DeletedArea isSignedOut={account === null}>{content}</DeletedArea>
    </AccountFrame>
  );
}
