"use client";

import { useEffect, useRef, useState } from "react";
import { MAX_PLAYERS } from "@/matching/rules";
import { LinkField } from "@/pickup/screens/link-field";
import { subheadingStyle } from "@/pickup/screens/styles";
import { resetInvite } from "../team-actions";
import { invitePath, managePath } from "../teams";
import { Opening } from "./opening";
import { Question } from "./question";

interface Props {
  userId: string;
  teamId: string;
  code: string;
  /** The site's address, as the request for the page had it. */
  site: string;
  /** Whether the code may have been replaced, because an answer got lost. */
  isLost: boolean;
  onLost: () => void;
}

/** The invite link, which only the captain sees. */
export function InviteLink({ userId, teamId, code, site, isLost, onLost }: Props) {
  const [copied, setCopied] = useState({ code: "", result: "" });
  return (
    <section className="flex flex-col gap-3">
      <h2 className={subheadingStyle}>Invite players</h2>
      {isLost ? (
        <MaybeReset teamId={teamId} />
      ) : (
        <>
          <LinkField
            label="Invite link"
            site={site}
            path={invitePath(code)}
            isMain
            // "Copied" was about the old link once it is reset.
            result={copied.code === code ? copied.result : ""}
            onCopy={(result) => setCopied({ code, result })}
          />
          <p className="text-muted">
            Anyone with this link can see your name and join, until the team has{" "}
            {MAX_PLAYERS} players or you reset the link.
          </p>
          <div>
            <Opening label="Reset invite link">
              {(close) => (
                <Question
                  confirm={() => resetInvite(userId, teamId)}
                  onClose={close}
                  onLost={onLost}
                  labels={{ yes: "Yes, reset it", waiting: "Resetting…", no: "Keep it" }}
                  todo="reset the link"
                  outcome="the link wasn't reset"
                >
                  <p>
                    The old link will stop working. Everyone who has joined stays on the
                    team.
                  </p>
                </Question>
              )}
            </Opening>
          </div>
        </>
      )}
    </section>
  );
}

/** Instead of the invite link, because it may not work anymore. */
function MaybeReset({ teamId }: { teamId: string }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    // The button that was pressed is gone, unless it was about a player.
    if (document.activeElement === document.body) link.current?.focus();
  }, []);
  return (
    <p className="font-medium text-danger">
      The link may have been reset.{" "}
      <a ref={link} href={managePath(teamId)} className="underline">
        Reload this page
      </a>{" "}
      to see the one that works.
    </p>
  );
}
