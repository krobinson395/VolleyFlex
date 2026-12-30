"use client";

import { startTransition, useState } from "react";
import { saveEntry, type ActionResult } from "../actions";
import type { Entry, ShownEntry } from "../entry";
import { EntryForm } from "./entry-form";
import { PrivacyLink } from "./privacy-link";

const COOKIES_NEEDED =
  "You haven't been added, because your browser is blocking cookies. We use one to remember which entry is yours. Allow cookies for this site, then try again.";

export const HOW_TO_PLAY = "If you'd like to play, ask the host to add you.";

interface Props {
  joinCode: string;
  /** The entry to change, or `null` to join. */
  me: Entry | null;
  isFull: boolean;
  isOpen: boolean;
  onStart: () => void;
  onSend: () => void;
  onSaved: () => void;
  onCancel: () => void;
}

/** The form for this device's own entry. */
export function JoinForm({
  joinCode,
  me,
  isFull,
  isOpen,
  onStart,
  onSend,
  onSaved,
  onCancel,
}: Props) {
  // The entry can go while the form is open. The panel around it says so.
  const [hadEntry, setHadEntry] = useState(me !== null);
  if (me && !hadEntry) setHadEntry(true);

  let news: string | undefined;
  if (me) news = undefined;
  else if (!isOpen) news = `This session is closed to new players. ${HOW_TO_PLAY}`;
  else if (isFull) news = "This session is full. If someone leaves, you can still join.";
  else if (hadEntry) news = "To rejoin, confirm that you're 18 or older and press Join.";

  async function send(data: FormData, shown: ShownEntry): Promise<ActionResult> {
    onSend();
    let answer = await saveEntry(joinCode, data, shown);
    // Once only. A browser that refuses cookies would be asked forever.
    if (answer.sendAgain) answer = await saveEntry(joinCode, data, shown);
    if (answer.sendAgain) return { message: COOKIES_NEEDED };
    if (!answer.message && !answer.errors) startTransition(onSaved);
    return answer;
  }

  return (
    <EntryForm
      kind="own"
      entry={me}
      // An entry that appears means that joining may have worked after all.
      purpose={me ? "change" : "join"}
      news={news}
      send={send}
      label={me ? "Save changes" : "Join"}
      waitingLabel={me ? "Saving…" : "Joining…"}
      onStart={onStart}
      onCancel={me ? onCancel : undefined}
      top={
        <noscript>
          <p className="font-medium text-danger">Turn on JavaScript to use this form.</p>
        </noscript>
      }
      note={
        !me && (
          <div>
            <p>
              Everyone with the link can see your name and, once positions are assigned,
              your team, your position and whether you&apos;re a sub. Only the host can
              see your choices.
            </p>
            <PrivacyLink />
          </div>
        )
      }
    />
  );
}
