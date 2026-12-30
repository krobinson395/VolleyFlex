import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageTitle } from "@/app/page-title";
import { MIN_PLAYERS } from "@/matching/rules";
import { updateHostPage } from "@/pickup/actions";
import { DatabaseError, getSessionAsHost } from "@/pickup/database";
import { ClosingTime } from "@/pickup/screens/closing-time";
import { HostPlayers } from "@/pickup/screens/host-players";
import { Lineups } from "@/pickup/screens/lineups";
import { MakeTeams } from "@/pickup/screens/make-teams";
import { ShareLinks } from "@/pickup/screens/share-links";
import { headingStyle } from "@/pickup/screens/styles";
import { Unreachable } from "@/pickup/screens/unreachable";
import { KeptUpToDate } from "@/pickup/screens/updates";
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

  // Next.js fills in the protocol when nothing in front of the site has done so.
  const request = await headers();
  const site = `${request.get("x-forwarded-proto")}://${request.get("host")}`;
  const { joinCode, closesAt, isFull, isOpen, teamsStatus, players } = session;
  const outdated =
    players.length < MIN_PLAYERS
      ? "The players have changed since."
      : "The players have changed since. Reshuffle to include everyone.";
  const outOfDate =
    teamCountOf(players) > 1 ? "The teams are out of date." : "The lineup is out of date.";
  return (
    <KeptUpToDate update={updateHostPage} secret={hostToken}>
      <PageTitle title="Your pickup session" />
      <section className="flex flex-col gap-5">
        <h1 className={headingStyle}>Your pickup session</h1>
        <p>
          Closes <ClosingTime closesAt={closesAt} />. Nobody can open it after that.
        </p>
        <ShareLinks site={site} joinCode={joinCode} hostToken={hostToken} isOpen={isOpen} />
      </section>

      <MakeTeams
        hostToken={hostToken}
        players={players}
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

      <HostPlayers
        hostToken={hostToken}
        players={players}
        isFull={isFull}
        warning={
          teamsStatus === "outdated" && players.length >= MIN_PLAYERS && outOfDate
        }
      />
    </KeptUpToDate>
  );
}
