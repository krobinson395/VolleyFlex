"use client";

import { useState } from "react";
import { LinkField } from "./link-field";
import { OpenSwitch } from "./open-switch";

interface Props {
  /** The site's address, as the request for the page had it. */
  site: string;
  joinCode: string;
  hostToken: string;
  /** Whether new players can join with the join link. */
  isOpen: boolean;
}

/** The host's two links, each with a button to copy it. */
export function ShareLinks({ site, joinCode, hostToken, isOpen }: Props) {
  // One result for both links. If each kept its own, "Copied" could stay beside
  // the join link while the private one is what a paste would share.
  const [last, setLast] = useState({ label: "", result: "" });
  const about = (label: string) => ({
    label,
    site,
    result: last.label === label ? last.result : "",
    onCopy: (result: string) => setLast({ label, result }),
  });
  return (
    <>
      <div className="flex flex-col gap-2">
        <p>
          Send the join link to your players.{" "}
          <a href={`/pickup/${joinCode}`} target="_blank" className="underline">
            If you&apos;re playing too, open it yourself to join
          </a>
          .
        </p>
        <LinkField {...about("Join link")} path={`/pickup/${joinCode}`} isMain />
      </div>
      <OpenSwitch hostToken={hostToken} isOpen={isOpen} />
      <div className="flex flex-col gap-2">
        <p>
          <strong>Keep the host link private, and save it.</strong> For example, send
          it to yourself. It&apos;s the only way back to this page, and anyone who has
          it can see everyone&apos;s choices, and change or remove players.
        </p>
        <LinkField {...about("Host link")} path={`/pickup/host/${hostToken}`} />
      </div>
    </>
  );
}
