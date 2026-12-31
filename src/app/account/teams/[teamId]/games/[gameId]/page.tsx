import { notFound } from "next/navigation";
import { connection } from "next/server";
import { describeStart, type Game } from "@/accounts/games";
import { GAME_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { GameTools } from "@/accounts/screens/game-tools";
import { SignInHint } from "@/accounts/screens/sign-in-hint";
import { TeamLink } from "@/accounts/screens/team-link";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";
import { PlayerName } from "@/pickup/screens/player-name";
import { nameBoxStyle, warningStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function GamePage({
  params,
}: PageProps<"/account/teams/[teamId]/games/[gameId]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId, gameId } = await params;
  const account = await getAccount(async (read) =>
    isId(gameId) ? read<Game>("get_game", { p_game_id: gameId }) : null,
  );

  if (account === "unreachable") {
    return (
      <AccountFrame title="Your game">
        <AccountHeading state="unreachable">Your game</AccountHeading>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const game = account?.more;
  // The same whether the game exists or not, so that nobody can find out.
  if (!account || !game || game.teamId !== teamId.toLowerCase()) {
    return (
      <AccountFrame title={GAME_UNAVAILABLE}>
        <AccountHeading state="unavailable">{GAME_UNAVAILABLE}</AccountHeading>
        {!account && <SignInHint />}
      </AccountFrame>
    );
  }

  const { teamName, timeZone, location, opponent, notes, isCancelled, hasStarted } = game;
  const start = describeStart(game, timeZone);
  const canChange = game.isCaptain && !isCancelled && !hasStarted;
  return (
    <AccountFrame title={start}>
      <AccountHeading state={canChange ? "can change" : "can't change"}>{start}</AccountHeading>
      {isCancelled && <p className={warningStyle}>Cancelled</p>}
      <div className="flex flex-col gap-2">
        <PlayerName name={location} isBold />
        {opponent && <PlayerName before="vs. " name={opponent} />}
        {/* The team can have another one since. */}
        {!hasStarted && <p>Time zone: {timeZoneLabel(timeZone)}</p>}
        <TeamLink team={{ id: game.teamId, name: teamName }} />
      </div>
      {notes && (
        <p dir="auto" className={`${nameBoxStyle} leading-relaxed whitespace-pre-wrap`}>
          {notes}
        </p>
      )}
      {game.isCaptain && (
        <GameTools
          // Gives another account a page of its own, instead of this one's open form.
          key={account.userId}
          userId={account.userId}
          game={game}
        />
      )}
    </AccountFrame>
  );
}
