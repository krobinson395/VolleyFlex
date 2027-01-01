import { notFound } from "next/navigation";
import { connection } from "next/server";
import { placesOf, weekAfter, type Game, type ListedGame } from "@/accounts/games";
import { TEAM_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { AddGameForm } from "@/accounts/screens/game-form";
import { SignInHint } from "@/accounts/screens/sign-in-hint";
import { TeamLink } from "@/accounts/screens/team-link";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId, type Team } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";

// Every part of this page depends on who is signed in.
export const instant = false;

const TITLE = "Add a game";

export default async function NewGamePage({
  params,
  searchParams,
}: PageProps<"/account/teams/[teamId]/games/new">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId } = await params;
  const { after } = await searchParams;
  const account = await getAccount(async (read) =>
    isId(teamId)
      ? Promise.all([
          read<Team>("get_team", { p_team_id: teamId }),
          isId(after) ? read<Game>("get_game", { p_game_id: after }) : null,
          read<ListedGame[]>("get_games", { p_team_id: teamId }),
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
  const [team, lastGame, games] = account?.more ?? [];
  // The same as on the team's page.
  if (!account || !team) {
    return (
      <AccountFrame title={TEAM_UNAVAILABLE}>
        <AccountHeading state="unavailable">{TEAM_UNAVAILABLE}</AccountHeading>
        {!account && <SignInHint />}
      </AccountFrame>
    );
  }
  if (!team.isCaptain) {
    return (
      <AccountFrame title={TITLE}>
        <AccountHeading state="player">{TITLE}</AccountHeading>
        <p>Only the captain can add games.</p>
        <TeamLink team={team} />
      </AccountFrame>
    );
  }

  const start =
    // Someone can be on two teams, and the address can have a game of the other one.
    lastGame?.teamId === team.id
      ? {
          day: weekAfter(lastGame, team.timeZone),
          startTime: lastGame.startTime,
          location: lastGame.location,
        }
      : {};
  return (
    <AccountFrame title={TITLE}>
      <AccountHeading state="captain">{TITLE}</AccountHeading>
      <div className="flex flex-col gap-2">
        <TeamLink team={team} />
        <p>Time zone: {timeZoneLabel(team.timeZone)}</p>
      </div>
      <AddGameForm
        // Gives another account a page of its own, instead of this one's open form.
        key={account.userId}
        userId={account.userId}
        teamId={team.id}
        start={start}
        // The captain always gets it.
        timing={{ timeZone: team.timeZone, teamLineupTime: team.lineupTime! }}
        places={placesOf(games ?? [])}
      />
    </AccountFrame>
  );
}
