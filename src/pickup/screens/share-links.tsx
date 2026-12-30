"use client";

import { useId, useRef, useState } from "react";
import { OpenSwitch } from "./open-switch";
import { inputStyle, mainButtonStyle, otherButtonStyle } from "./styles";
import { useBrowserValue } from "./use-browser-value";

interface Props {
  joinCode: string;
  hostToken: string;
  /** Whether new players can join with the join link. */
  isOpen: boolean;
}

/** The host's two links, each with a button to copy it. */
export function ShareLinks({ joinCode, hostToken, isOpen }: Props) {
  // One result for both links. If each kept its own, "Copied" could stay beside
  // the join link while the private one is what a paste would share.
  const [last, setLast] = useState({ label: "", result: "" });
  const about = (label: string) => ({
    label,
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

interface LinkFieldProps {
  label: string;
  path: string;
  isMain?: boolean;
  /** How the last try to copy this link went, if it was the last link tried. */
  result: string;
  onCopy: (result: string) => void;
}

/**
 * The browser fills in the site's address, so that it is right wherever the site
 * runs, and no request can forge it.
 */
function LinkField({ label, path, isMain, result, onCopy }: LinkFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const link = useBrowserValue(() => window.location.origin + path, "");

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      onCopy("Copied");
    } catch {
      input.current?.select();
      onCopy("Couldn't copy it. The link is selected, so you can copy it yourself.");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input ref={input} id={id} readOnly value={link} className={inputStyle} />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={copy}
          disabled={link === ""}
          className={isMain ? mainButtonStyle : otherButtonStyle}
        >
          Copy {label.toLowerCase()}
        </button>
        <span role="status">{result}</span>
      </div>
    </div>
  );
}
