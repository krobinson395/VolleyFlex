import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageTitle } from "@/app/page-title";
import { updateJoinPage } from "@/pickup/actions";
import { DatabaseError, getSession } from "@/pickup/database";
import { readDeviceToken } from "@/pickup/device";
import { EntryPanel } from "@/pickup/screens/entry-panel";
import { Lineups } from "@/pickup/screens/lineups";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { Unreachable } from "@/pickup/screens/unreachable";
import { KeptUpToDate, WithRefresh } from "@/pickup/screens/updates";
import { describeStanding, teamCountOf } from "@/pickup/teams";

// Every part of this page depends on the session, so there is nothing to show early.
export const instant = false;

export default async function JoinPage({ params }: PageProps<"/pickup/[joinCode]">) {
  const { joinCode } = await params;
  // Without this, Next.js also renders the page in the background after each view,
  // and cuts off its call to the database.
  await connection();
  let session;
  try {
    session = await getSession(joinCode, await readDeviceToken(joinCode));
  } catch (error) {
    if (error instanceof DatabaseError) return <Unreachable title="Join a pickup session" />;
    throw error;
  }
  if (!session) notFound();

  const { closesAt, isFull, isOpen, teamsStatus, players, me } = session;
  const isOnlyTeam = teamCountOf(players) === 1;
  return (
    <KeptUpToDate update={updateJoinPage} secret={joinCode}>
      <PageTitle title="Join a pickup session" />
      <EntryPanel
        joinCode={joinCode}
        closesAt={closesAt}
        isFull={isFull}
        isOpen={isOpen}
        me={me}
        standing={describeStanding(me?.placement ?? null, teamsStatus, isOnlyTeam)}
      />
      {/* One section either way, so that Refresh stays when the first lineup comes. */}
      <section className="flex flex-col gap-3">
        <WithRefresh>
          {teamsStatus ? (
            <p>{players.length === 1 ? "1 player" : `${players.length} players`}</p>
          ) : (
            <h2 className={subheadingStyle}>Players ({players.length})</h2>
          )}
        </WithRefresh>
        {players.length === 0 && <p>Nobody has joined yet.</p>}
        {!teamsStatus && (
          <ol className="list-decimal pl-8">
            {players.map(({ name }, index) => (
              <li key={index}>
                <PlayerName name={name} />
              </li>
            ))}
          </ol>
        )}
      </section>
      {teamsStatus && (
        <Lineups
          players={players}
          onlyTeamTitle="Lineup"
          warning={
            teamsStatus === "outdated" &&
            `The players have changed since ${isOnlyTeam ? "this lineup was" : "these teams were"} made.`
          }
        />
      )}
    </KeptUpToDate>
  );
}
