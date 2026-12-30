import { notFound } from "next/navigation";
import { connection } from "next/server";
import { UNREACHABLE } from "@/accounts/messages";
import { AccountFrame } from "@/accounts/screens/account-frame";
import { AccountHeading } from "@/accounts/screens/account-heading";
import { GoogleButton } from "@/accounts/screens/google-button";
import { GoogleNote } from "@/accounts/screens/google-note";
import { InviteDetails, InviteTitle } from "@/accounts/screens/invite";
import { Profile } from "@/accounts/screens/profile";
import { getAccount, isCode } from "@/accounts/session";
import { isAccountsOn } from "@/accounts/supabase";
import { inviteState, type Invite } from "@/accounts/teams";

// Every part of this page depends on who is signed in.
export const instant = false;

const INVITED = "You're invited to a team";

/** Shows an invite. Opening it never joins the team: that always takes the button. */
export default async function InvitePage({ params }: PageProps<"/account/join/[code]">) {
  await connection();
  // proxy.ts already answers with a 404 then. This is in case it ever misses this page.
  if (!isAccountsOn()) notFound();
  const { code } = await params;
  const account = await getAccount(async (read) =>
    isCode(code) ? read<Invite>("get_invite", { p_code: code }) : null,
  );

  let state: string;
  let heading;
  let content;
  if (account === "unreachable") {
    state = account;
    heading = "Team invite";
    content = <p>{UNREACHABLE}</p>;
  } else if (account === null) {
    state = "signed out";
    heading = INVITED;
    content = (
      <>
        <GoogleButton inviteCode={code} />
        <p>
          If Google won&apos;t let you sign in here, open this link in Safari or Chrome.
        </p>
        <GoogleNote />
      </>
    );
  } else if (account.displayName === null) {
    state = "signing up";
    heading = INVITED;
    content = <Profile key={account.userId} userId={account.userId} displayName={null} />;
  } else {
    const { userId, displayName, more: invite } = account;
    state = inviteState(invite);
    heading = <InviteTitle invite={invite} />;
    content = (
      <InviteDetails invite={invite} code={code} userId={userId} displayName={displayName} />
    );
  }
  return (
    <AccountFrame title="Team invite">
      <AccountHeading state={state}>{heading}</AccountHeading>
      {content}
    </AccountFrame>
  );
}
