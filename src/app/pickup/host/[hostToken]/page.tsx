import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageTitle } from "@/app/page-title";
import { MIN_PLAYERS } from "@/matching/rules";
import { updateHostPage } from "@/pickup/actions";
import { DatabaseError, getSessionAsHost } from "@/pickup/database";
import { describeChoices } from "@/pickup/entry";
import { ClosingTime } from "@/pickup/screens/closing-time";
import { Lineups } from "@/pickup/screens/lineups";
import { MakeTeams } from "@/pickup/screens/make-teams";
import { PlayerName } from "@/pickup/screens/player-name";
import { ShareLinks } from "@/pickup/screens/share-links";
import { headingStyle, subheadingStyle } from "@/pickup/screens/styles";
import { Unreachable } from "@/pickup/screens/unreachable";
import { KeptUpToDate, WithRefresh } from "@/pickup/screens/updates";
import { startingTeamCount, teamCountOf, teamOptions } from "@/pickup/teams";

// Every part of this page depends on the session, so there is nothing to show early.
export const instant = false;

export default async function HostPage({
  params,
}: PageProps<"/pickup/host/[hostToken]">) {
  const { hostToken } = await params;
  // Without this, Next.js also renders the page in the background after each view,
  // and cuts off its call to the database.
  await connection();
  let session;
  try {
    session = await getSessionAsHost(hostToken);
  } catch (error) {
    if (error instanceof DatabaseError) return <Unreachable title="Your pickup session" />;
    throw error;
  }
  if (!session) notFound();

  const { joinCode, closesAt, isFull, teamsStatus, players } = session;
  const outdated =
    players.length < MIN_PLAYERS
      ? "The players have changed since."
      : "The players have changed since. Reshuffle to include everyone.";
  return (
    <KeptUpToDate update={updateHostPage} secret={hostToken}>
      <PageTitle title="Your pickup session" />
      <section className="flex flex-col gap-5">
        <h1 className={headingStyle}>Your pickup session</h1>
        <p>
          Closes <ClosingTime closesAt={closesAt} />. Nobody can open it after that.
        </p>
        <ShareLinks joinCode={joinCode} hostToken={hostToken} />
      </section>

      <MakeTeams
        hostToken={hostToken}
        playerCount={players.length}
        options={teamOptions(players.length)}
        startingCount={startingTeamCount(players)}
        currentCount={teamCountOf(players)}
        teamsStatus={teamsStatus}
      />
      {teamsStatus && (
        <Lineups
          players={players}
          onlyTeamTitle="Your lineup"
          warning={teamsStatus === "outdated" && outdated}
        />
      )}

      <section className="flex flex-col gap-3">
        <WithRefresh>
          <h2 className={subheadingStyle}>Players ({players.length})</h2>
        </WithRefresh>
        {isFull && <p>This session is full.</p>}
        {players.length === 0 && <p>Nobody has joined yet.</p>}
        <ol className="list-decimal space-y-3 pl-8">
          {players.map((player, index) => (
            <li key={index}>
              <PlayerName name={player.name} isBold />
              <p>{describeChoices(player)}</p>
              {player.willingToSub && <p>Willing to be a sub</p>}
            </li>
          ))}
        </ol>
      </section>
    </KeptUpToDate>
  );
}
