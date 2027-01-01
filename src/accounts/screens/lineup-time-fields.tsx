"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { inputStyle } from "@/pickup/screens/styles";
import { LINEUP_HOURS, LINEUP_TIMES, writeTime, type LineupTime } from "../lineup-times";

interface Props {
  /** What is saved. `null` for a game that follows its team. */
  start: LineupTime | null;
  /** The team's time, for a game. It can then be "As usual for the team". */
  usual?: LineupTime;
  /** What it means, under the fields. */
  children: ReactNode;
}

/** When lineups are generated, for a team or for a single game. `readLineupTime` reads it. */
export function LineupTimeFields({ start, usual, children }: Props) {
  const id = useId();
  const select = useRef<HTMLSelectElement>(null);
  const [when, setWhen] = useState<string>(start?.when ?? "team");
  useEffect(() => {
    // Catches a choice made before the page became interactive.
    if (select.current) setWhen(select.current.value);
  }, []);
  const first = start ?? usual;
  const isHours = when === "hours_before";
  return (
    <div className="flex flex-col gap-2">
      {/* Side by side, or below each other on a phone. */}
      <div className="flex flex-wrap gap-x-3 gap-y-5">
        <div className="flex min-w-0 grow basis-56 flex-col gap-2">
          <label htmlFor={`${id}-when`} className="font-semibold">
            Generate lineup
          </label>
          <select
            ref={select}
            id={`${id}-when`}
            name="lineupWhen"
            defaultValue={start?.when}
            onChange={(event) => setWhen(event.target.value)}
            className={inputStyle}
          >
            {usual && <option value="team">As usual for the team</option>}
            <option value="day">On the day of the game</option>
            <option value="day_before">The day before</option>
            <option value="hours_before">Hours before the start</option>
          </select>
        </div>
        {/* Hidden rather than removed, so that both keep what was chosen. */}
        <div
          hidden={when === "team" || isHours}
          className="flex min-w-0 grow basis-28 flex-col gap-2"
        >
          <label htmlFor={`${id}-time`} className="font-semibold">
            At
          </label>
          <select
            id={`${id}-time`}
            name="lineupTime"
            defaultValue={first?.time ?? "08:00"}
            className={inputStyle}
          >
            {LINEUP_TIMES.map((time) => (
              <option key={time} value={time}>
                {writeTime(time)}
              </option>
            ))}
          </select>
        </div>
        <div hidden={!isHours} className="flex min-w-0 grow basis-28 flex-col gap-2">
          <label htmlFor={`${id}-hours`} className="font-semibold">
            How long before
          </label>
          <select
            id={`${id}-hours`}
            name="lineupHours"
            defaultValue={first?.hours ?? 3}
            className={inputStyle}
          >
            {LINEUP_HOURS.map((hours) => (
              <option key={hours} value={hours}>
                {hours === 1 ? "1 hour" : `${hours} hours`}
              </option>
            ))}
          </select>
        </div>
      </div>
      {children}
    </div>
  );
}
