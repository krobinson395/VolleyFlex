import { notFound } from "next/navigation";
import { connection } from "next/server";
import { readKeptInvite } from "@/accounts/invite-cookie";
import { UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { CarefulLink } from "@/accounts/screens/careful-link";
import { InviteDetails, InviteTitle } from "@/accounts/screens/invite";
import { SignedOut, Unreachable } from "@/accounts/screens/no-account";
import { SignUp } from "@/accounts/screens/sign-up";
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

/** The dashboard: everything about someone's teams. New people also finish signing up here. */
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
    content = <Unreachable />;
  } else if (account === null) {
    state = "signed out";
    content = (
      <>
        {problem && <p className="font-medium text-danger">{problem}</p>}
        <SignedOut />
      </>
    );
  } else if (account.displayName === null) {
    // Choosing a name comes first.
    state = "signing up";
    content = (
      <>
        {code !== null && <p>After this, you can join the team you were invited to.</p>}
        <section className="flex flex-col gap-6">
          <SignUp userId={account.userId} />
        </section>
      </>
    );
  } else {
    const { userId, displayName } = account;
    const [teams, invite] = account.more;
    state = "signed in";
    if (code !== null) state += ` with an invite that is ${inviteState(invite)}`;
    content = (
      <>
        {code !== null && (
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
        <TeamList teams={teams ?? []} />
        <p className="border-t border-muted pt-4">
          <CarefulLink
            href="/account/profile"
            // The padding makes it high enough to tap.
            className="py-1 text-sm underline"
          >
            Your account
          </CarefulLink>
        </p>
      </>
    );
  }

  return (
    <AccountFrame title="Dashboard" isDashboard>
      <AccountHeading state={state}>Dashboard</AccountHeading>
      {content}
    </AccountFrame>
  );
}
