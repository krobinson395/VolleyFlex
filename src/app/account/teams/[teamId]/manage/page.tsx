import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import type { GameSummary } from "@/accounts/games";
import { TEAM_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { ManageTeam } from "@/accounts/screens/manage-team";
import { SignInHint } from "@/accounts/screens/sign-in-hint";
import { TeamSize } from "@/accounts/screens/team-size";
import { getAccount, siteOf } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId, tabPath, type Team } from "@/accounts/teams";
import { nameBoxStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

const TITLE = "Manage team";

export default async function ManageTeamPage({
  params,
}: PageProps<"/account/teams/[teamId]/manage">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId } = await params;
  const account = await getAccount(async (read) =>
    isId(teamId)
      ? Promise.all([
          read<Team>("get_team", { p_team_id: teamId }),
          read<GameSummary[]>("get_games", { p_team_id: teamId }),
        ])
      : null,
  );

  if (account === "unreachable") {
    return (
      <AccountFrame title={TITLE}>
        <AccountHeading state="unreachable">{TITLE}</AccountHeading>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const [team, games] = account?.more ?? [];
  // The same as on the team's page.
  if (!account || !team) {
    return (
      <AccountFrame title={TEAM_UNAVAILABLE}>
        <AccountHeading state="unavailable">{TEAM_UNAVAILABLE}</AccountHeading>
        {!account && <SignInHint />}
      </AccountFrame>
    );
  }

  const isAlone = team.players.length === 1;
  const state = team.isCaptain ? `captain${isAlone ? " alone" : ""}` : "player";
  return (
    <AccountFrame title={TITLE}>
      {/* First, as in the other states, so that it stays and can take the focus. */}
      <AccountHeading state={state}>{TITLE}</AccountHeading>
      <p className={nameBoxStyle}>
        {/* Not a `CarefulLink`, because it never moves. */}
        <a href={tabPath(team.id, "roster")} className="font-semibold underline">
          <bdi>{team.name}</bdi>
        </a>
      </p>
      <TeamSize playerCount={team.players.length} />
      <ManageTeam
        // Gives another account a page of its own, instead of this one's open form.
        key={account.userId}
        userId={account.userId}
        team={team}
        hasGames={Boolean(games?.length)}
        site={siteOf(await headers())}
      />
    </AccountFrame>
  );
}
