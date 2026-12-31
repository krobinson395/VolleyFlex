import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { TEAM_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { TeamParts } from "@/accounts/screens/team-parts";
import { getAccount, siteOf } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId, type Team } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";
import { MAX_PLAYERS, MIN_PLAYERS } from "@/matching/rules";
import { warningStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function TeamPage({ params }: PageProps<"/account/teams/[teamId]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId } = await params;
  const account = await getAccount(async (read) =>
    isId(teamId) ? read<Team>("get_team", { p_team_id: teamId }) : null,
  );

  if (account === "unreachable") {
    return (
      <AccountFrame title="Your team">
        <AccountHeading state="unreachable">Your team</AccountHeading>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const team = account?.more;
  // The same whether the team exists or not, so that nobody can find out.
  if (!team) {
    return (
      <AccountFrame title={TEAM_UNAVAILABLE}>
        <AccountHeading state="unavailable">{TEAM_UNAVAILABLE}</AccountHeading>
        {!account && (
          <p>
            If you&apos;re on this team,{" "}
            <a href="/account" className="underline">
              sign in
            </a>
            .
          </p>
        )}
      </AccountFrame>
    );
  }

  const { name, timeZone, players } = team;
  const missing = MIN_PLAYERS - players.length;
  return (
    <AccountFrame title={name}>
      <AccountHeading state="team">
        <bdi>{name}</bdi>
      </AccountHeading>
      {missing > 0 && (
        <p className={warningStyle}>
          This team is incomplete. It needs {missing} more{" "}
          {missing === 1 ? "player" : "players"}.
        </p>
      )}
      {players.length >= MAX_PLAYERS && <p className="font-medium">This team is full.</p>}
      <p>Time zone: {timeZoneLabel(timeZone)}</p>
      <TeamParts
        // Gives another account a page of its own, instead of this one's open form.
        key={account.userId}
        userId={account.userId}
        team={team}
        site={siteOf(await headers())}
      />
    </AccountFrame>
  );
}
