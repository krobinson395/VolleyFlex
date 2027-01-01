"use client";

import { useRouter } from "next/navigation";
import { startTransition, useMemo, useState } from "react";
import { inputStyle } from "@/pickup/screens/styles";
import { useBrowserValue } from "@/pickup/screens/use-browser-value";
import { createTeam, saveTeam } from "../team-actions";
import { readTeam, teamContent, teamPath, type Team } from "../teams";
import { listTimeZones, timeZoneLabel } from "../time-zones";
import { AccountForm, type About } from "./account-form";
import { LineupTimeFields } from "./lineup-time-fields";

type Field = "name" | "timeZone";

/** Creates a team, and then opens it. */
export function CreateTeamForm({ userId }: { userId: string }) {
  const router = useRouter();
  return (
    <AccountForm<Field>
      send={async (data) => {
        const { teamId, ...problem } = await createTeam(userId, data);
        // As part of the form's action, which keeps the button from working again until
        // the team is there. Not `push`, because Back shouldn't lead to the sent form.
        if (teamId) startTransition(() => router.replace(teamPath(teamId)));
        return problem;
      }}
      label="Create team"
      waitingLabel="Creating…"
      todo="create the team"
      outcome="no team was created"
      whenLost={
        <p className="font-medium text-danger">
          We got no answer. Your team may have been created. Check &quot;
          {/* In a new tab, so that nothing typed is lost. */}
          <a href="/account" target="_blank" className="underline">
            Your teams
          </a>
          &quot; before you try again.
        </p>
      }
    >
      {(about) => <TeamFields about={about} />}
    </AccountForm>
  );
}

interface ChangeProps {
  userId: string;
  team: Team;
  hasGames: boolean;
  onSaved: () => void;
  onCancel: () => void;
}

/** Changes the name, the time zone and the time for lineups of a team. */
export function ChangeTeamForm({
  userId,
  team,
  hasGames,
  onSaved,
  onCancel,
}: ChangeProps) {
  // Something else on the page can load a newer one while the form is open.
  const [start] = useState(team);
  return (
    <AccountForm<Field>
      send={(data, lost) => {
        const known = [teamContent(start), ...lost.map((one) => readTeam(one).content)];
        return saveTeam(userId, start.id, known, data);
      }}
      onSaved={onSaved}
      onCancel={onCancel}
      label="Save"
      waitingLabel="Saving…"
      todo="save"
      outcome="nothing was saved"
    >
      {(about) => <TeamFields about={about} team={start} hasGames={hasGames} />}
    </AccountForm>
  );
}

interface FieldsProps {
  about: About<Field>;
  /** The team to change, if it isn't a new one. */
  team?: Team;
  hasGames?: boolean;
}

function TeamFields({ about, team, hasGames }: FieldsProps) {
  const name = about("name");
  const timeZone = about("timeZone");
  // Browsers don't all know the same zones by the same names, so the list and the first
  // choice come from this one.
  const ownZone = useBrowserValue(
    () => Intl.DateTimeFormat().resolvedOptions().timeZone,
    "",
  );
  const [chosen, setChosen] = useState(team?.timeZone);
  const { main, others } = useMemo(
    () => (ownZone ? listTimeZones(team?.timeZone) : { main: [], others: [] }),
    [ownZone, team?.timeZone],
  );
  const isListed = main.includes(ownZone) || others.includes(ownZone);
  return (
    <>
      <div className="flex flex-col gap-2">
        <label htmlFor={name.attributes.id} className="font-semibold">
          Team name
        </label>
        <input
          {...name.attributes}
          autoComplete="off"
          defaultValue={team?.name}
          className={inputStyle}
        />
        {name.error}
      </div>
      <div className="flex flex-col gap-2">
        <label htmlFor={timeZone.attributes.id} className="font-semibold">
          Time zone
        </label>
        <select
          {...timeZone.attributes}
          value={chosen ?? (isListed ? ownZone : "")}
          onChange={(event) => setChosen(event.target.value)}
          className={inputStyle}
        >
          <option value="">Choose a time zone</option>
          <TimeZoneOptions label="Main US time zones" zones={main} />
          <TimeZoneOptions label="All others" zones={others} />
        </select>
        <p className="text-sm text-muted">
          All game times will use this.
          {hasGames && " Games that haven't started keep their clock time."}
        </p>
        {timeZone.error}
      </div>
      {team && (
        <LineupTimeFields start={team.lineupTime}>
          <p className="text-sm text-muted">
            If a game starts too early for this, its lineup is generated 2 hours before the
            start. Lineups that are there already don&apos;t change.
          </p>
        </LineupTimeFields>
      )}
    </>
  );
}

function TimeZoneOptions({ label, zones }: { label: string; zones: string[] }) {
  return (
    <optgroup label={label}>
      {zones.map((zone) => (
        <option key={zone} value={zone}>
          {timeZoneLabel(zone)}
        </option>
      ))}
    </optgroup>
  );
}
