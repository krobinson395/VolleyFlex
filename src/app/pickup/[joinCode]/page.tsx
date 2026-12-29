import { notFound } from "next/navigation";
import { connection } from "next/server";
import { PageTitle } from "@/app/page-title";
import { DatabaseError, getSession } from "@/pickup/database";
import { readDeviceToken } from "@/pickup/device";
import { EntryPanel } from "@/pickup/screens/entry-panel";
import { PlayerName } from "@/pickup/screens/player-name";
import { subheadingStyle } from "@/pickup/screens/styles";
import { Unreachable } from "@/pickup/screens/unreachable";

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

  const { closesAt, isFull, players, me } = session;
  return (
    <>
      <PageTitle title="Join a pickup session" />
      <EntryPanel joinCode={joinCode} closesAt={closesAt} isFull={isFull} me={me} />
      <section className="flex flex-col gap-3">
        <h2 className={subheadingStyle}>Players ({players.length})</h2>
        {players.length === 0 && <p>Nobody has joined yet.</p>}
        <ol className="list-decimal pl-8">
          {players.map(({ name }, index) => (
            <li key={index}>
              <PlayerName name={name} />
            </li>
          ))}
        </ol>
      </section>
    </>
  );
}
