import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TOO_MANY_TEAMS, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { CreateTeamForm } from "@/accounts/screens/team-form";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { MAX_TEAMS_LED, type TeamSummary } from "@/accounts/teams";
import { headingStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function NewTeamPage() {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const account = await getAccount((read) => read<TeamSummary[]>("get_my_teams"));

  let content;
  if (account === "unreachable") {
    content = <p>{UNREACHABLE}</p>;
  } else if (account === null || account.displayName === null) {
    content = (
      <p>
        To create a team, first{" "}
        <a href="/account" className="underline">
          {account === null ? "sign in" : "finish signing up"}
        </a>
        .
      </p>
    );
  } else if ((account.more ?? []).filter((team) => team.isCaptain).length >= MAX_TEAMS_LED) {
    content = <p>{TOO_MANY_TEAMS}</p>;
  } else {
    content = <CreateTeamForm key={account.userId} userId={account.userId} />;
  }
  return (
    <AccountFrame title="Create a team">
      <h1 className={headingStyle}>Create a team</h1>
      {content}
    </AccountFrame>
  );
}
