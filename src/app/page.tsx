import Link from "next/link";
import { connection } from "next/server";
import { isAccountsOn } from "@/accounts/supabase";
import { PageTitle } from "@/app/page-title";
import { isPickupOn } from "@/pickup/database";
import { StartButton } from "@/pickup/screens/start-button";
import { otherButtonStyle, pageStyle, titleStyle } from "@/pickup/screens/styles";

// Whether pickup is on is a setting of the running site, not of the build.
export const instant = false;

export default async function Home() {
  await connection();
  const showPickup = isPickupOn();
  return (
    <main className={`${pageStyle} justify-center gap-4 py-16`}>
      <PageTitle />
      {!showPickup && <p className="font-semibold text-accent">Coming soon</p>}
      <h1 className={titleStyle}>VolleyFlex</h1>
      <p className="text-lg text-muted">
        Players pick the positions they want. VolleyFlex works out a fair lineup
        for every game.
      </p>
      {showPickup && (
        <>
          <StartButton />
          {isAccountsOn() && (
            // Not `Link`, so that the browser shows that the page is loading.
            <a href="/account" className={`${otherButtonStyle} self-start`}>
              Dashboard
            </a>
          )}
          <p>
            <Link href="/privacy" className="underline">
              Privacy policy
            </Link>
          </p>
        </>
      )}
    </main>
  );
}
