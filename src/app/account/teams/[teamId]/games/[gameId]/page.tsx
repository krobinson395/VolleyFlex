import { notFound } from "next/navigation";
import { connection } from "next/server";
import {
  describeClosing,
  describeStart,
  gamePath,
  newGamePath,
  placesOf,
  takesAnswers,
  type Game,
  type ListedGame,
} from "@/accounts/games";
import type { LineupDraft } from "@/accounts/lineup-form";
import { describeCaptainsChange, describeNoLineup } from "@/accounts/lineups";
import { GAME_UNAVAILABLE, UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { ComingList, OtherLists } from "@/accounts/screens/answer-lists";
import { CarefulLink } from "@/accounts/screens/careful-link";
import { ChangeLineup } from "@/accounts/screens/change-lineup";
import { GameTools } from "@/accounts/screens/game-tools";
import { GenerateLineup, UndoLineup } from "@/accounts/screens/generate-lineup";
import { LineupNotes, OwnPlace, TeamLineup } from "@/accounts/screens/lineup";
import { OwnAnswer } from "@/accounts/screens/own-answer";
import { SignInHint } from "@/accounts/screens/sign-in-hint";
import { TeamLink } from "@/accounts/screens/team-link";
import { getAccount } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { isId, tabPath } from "@/accounts/teams";
import { timeZoneLabel } from "@/accounts/time-zones";
import { PlayerName } from "@/pickup/screens/player-name";
import { nameBoxStyle, otherButtonStyle, warningStyle } from "@/pickup/screens/styles";

// Every part of this page depends on who is signed in.
export const instant = false;

export default async function GamePage({
  params,
}: PageProps<"/account/teams/[teamId]/games/[gameId]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { teamId, gameId } = await params;
  const account = await getAccount(async (read) => {
    if (!isId(gameId)) return null;
    const game = await read<Game>("get_game", { p_game_id: gameId });
    if (!game?.isCaptain) return game && { game };
    const [games, draft] = await Promise.all([
      // Only the form for changing the game needs the others.
      read<ListedGame[]>("get_games", { p_team_id: game.teamId }),
      // Only there while the lineup can be changed.
      read<LineupDraft>("get_lineup_draft", { p_game_id: gameId }),
    ]);
    return { game, places: placesOf(games ?? []), draft };
  });

  if (account === "unreachable") {
    return (
      <AccountFrame title="Your game">
        <AccountHeading state="unreachable">Your game</AccountHeading>
        <p>{UNREACHABLE}</p>
      </AccountFrame>
    );
  }
  const { game, places = [], draft } = account?.more ?? {};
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
  const { lineup, lineupState } = game;
  const start = describeStart(game, timeZone);
  const canChange = game.isCaptain && !isCancelled && !hasStarted;
  const isOpen = takesAnswers(game);
  const state = `${canChange ? "can" : "can't"} change, ${isOpen ? "can" : "can't"} answer`;
  const captainsChange =
    lineupState === "none" && !hasStarted ? describeCaptainsChange(game) : null;
  const ownPlace = lineup ? (
    <OwnPlace game={game} lineup={lineup} />
  ) : (
    captainsChange && <p className="font-medium">{captainsChange}</p>
  );
  const above = lineup ? <TeamLineup game={game} lineup={lineup} /> : <ComingList game={game} />;
  const below = <OtherLists game={game} />;
  return (
    <AccountFrame title={start}>
      <AccountHeading state={state}>{start}</AccountHeading>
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
      <div className="flex flex-wrap gap-3">
        <CarefulLink href={tabPath(game.teamId, "schedule")} className={otherButtonStyle}>
          Back to team
        </CarefulLink>
        {game.isCaptain && (
          <CarefulLink href={newGamePath(game.teamId, game.id)} className={otherButtonStyle}>
            Add another game
          </CarefulLink>
        )}
      </div>
      {isOpen && (
        <div className="flex flex-col items-start gap-3">
          <p>
            The lineup is generated {describeClosing(game, timeZone)}. You can answer until then.
          </p>
          {game.isCaptain && (
            <GenerateLineup
              // Gives another account a page of its own, instead of this one's open question.
              key={`generate ${account.userId}`}
              userId={account.userId}
              game={game}
              until={describeClosing(game, timeZone)}
            />
          )}
        </div>
      )}
      {lineupState === "waiting" && (
        <div className="flex flex-wrap items-baseline gap-x-6 gap-y-2">
          <p>The lineup is being generated. It will be here in a few minutes.</p>
          {/* The page doesn't update by itself. */}
          <a href={gamePath(game.teamId, game.id)} className="underline">
            Refresh
          </a>
        </div>
      )}
      {lineupState === "off" && <p>Your captain makes the lineup for this game.</p>}
      {lineupState === "none" && (
        <p className="font-medium">{describeNoLineup(game.coming.length, hasStarted)}</p>
      )}
      <OwnAnswer
        // Gives another account an answer of its own, instead of this one's open form.
        key={`answer ${account.userId}`}
        userId={account.userId}
        game={game}
        place={ownPlace}
      />
      <LineupNotes game={game} />
      {draft ? (
        <ChangeLineup
          // Gives another account a page of its own, instead of this one's open form.
          key={`lineup ${account.userId}`}
          userId={account.userId}
          gameId={game.id}
          draft={draft}
          above={above}
          below={below}
          beside={
            game.undoUntil && (
              <UndoLineup
                userId={account.userId}
                gameId={game.id}
                version={draft.version}
                hasLineup={lineup !== null}
                until={describeClosing({ answersCloseAt: game.undoUntil }, timeZone)}
              />
            )
          }
        />
      ) : (
        <>
          {above}
          {below}
        </>
      )}
      {canChange && (
        <GameTools
          // Gives another account a page of its own, instead of this one's open form.
          key={`tools ${account.userId}`}
          userId={account.userId}
          game={game}
          places={places}
        />
      )}
    </AccountFrame>
  );
}
