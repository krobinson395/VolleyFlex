"use client";

import { useSearchParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { tabPath, type TeamTab } from "../teams";

interface Props {
  teamId: string;
  /** What to open on when the address doesn't say. */
  firstTab: TeamTab;
  schedule: ReactNode;
  roster: ReactNode;
}

/** The two halves of a team's page, one at a time. The address keeps which one. */
export function TeamTabs({ teamId, firstTab, schedule, roster }: Props) {
  const asked = useSearchParams().get("tab");
  // The page can change in place, for example when the first game is there.
  const [first] = useState(firstTab);
  const chosen = asked === "schedule" || asked === "roster" ? asked : first;
  const link = (tab: TeamTab, label: string) => (
    <a
      href={tabPath(teamId, tab)}
      onClick={(event) => {
        // These open it somewhere else.
        if (event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        // Next.js shows the change without loading anything.
        window.history.replaceState(null, "", tabPath(teamId, tab));
      }}
      className={`border-b-4 px-1 py-2 text-center ${
        tab === chosen ? "border-accent font-bold" : "border-transparent text-muted"
      }`}
    >
      {label}
    </a>
  );
  return (
    <div className="flex flex-col gap-6">
      <div className="grid grid-cols-2 border-b border-muted">
        {link("schedule", "Schedule")}
        {link("roster", "Roster")}
      </div>
      <div hidden={chosen !== "schedule"}>{schedule}</div>
      <div hidden={chosen !== "roster"}>{roster}</div>
    </div>
  );
}
