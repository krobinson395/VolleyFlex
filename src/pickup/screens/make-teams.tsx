"use client";

import {
  startTransition,
  useActionState,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { MIN_PLAYERS } from "@/matching/rules";
import { makeTeams, type TeamsResult } from "../actions";
import { hasNewTeams, type ShownTeams } from "../new-teams";
import type { TeamOption } from "../teams";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { inputStyle, mainButtonStyle, subheadingStyle } from "./styles";
import { useSending, useUpdates, WithRefresh } from "./updates";
import { usePause } from "./use-pause";

const WAITING = "Assigning…";

interface SentResult extends TeamsResult {
  /** The number of teams that was asked for. */
  teamCount?: number;
  /** The teams there were when the button was pressed. */
  before?: ShownTeams;
}

interface Props extends ShownTeams {
  hostToken: string;
  /** Every number of teams the players can make. Empty when they are too few. */
  options: TeamOption[];
  /** The option to start from. */
  startingCount: number;
  /** How many teams there are now. 0 when there are none. */
  currentCount: number;
}

/** Where the host makes the teams, or one lineup, and makes them again. */
export function MakeTeams({
  hostToken,
  players,
  options,
  startingCount,
  currentCount,
  teamsStatus,
}: Props) {
  const id = useId();
  const [picked, setPicked] = useState<number | null>(null);
  const shown = { players, teamsStatus };
  const [result, make, pending] = useActionState(
    async (_previous: SentResult, data: FormData): Promise<SentResult> => {
      const teamCount = Number(data.get("teamCount"));
      try {
        const result = await makeTeams(hostToken, teamCount);
        if (result.outcome) {
          // The pick is used up, unless there is a newer one.
          startTransition(() =>
            setPicked((current) => (current === teamCount ? null : current)),
          );
        }
        return { ...result, teamCount, before: shown };
      } catch {
        return { message: CONNECTION_PROBLEM, before: shown };
      }
    },
    {},
  );

  const { outcome } = result;
  useSending(pending);
  // Otherwise the last of many taps would reshuffle what the first one made. Also
  // when the answer was lost, because the teams may have been made.
  const { isPaused, press } = usePause(result.before ? result : null);

  const canMake = options.length > 0;
  const hasChoice = options.length > 1;
  // A pick that stops being possible is gone, even if it becomes possible again.
  if (picked !== null && !options.some(({ count }) => count === picked)) setPicked(null);
  // In the same way, a message that stops being true is gone. When the answer was
  // lost, trying again would reshuffle teams that players may have seen.
  const [outdated, setOutdated] = useState<SentResult>();
  const isTrue =
    outcome === "only one team"
      ? options.length === 1
      : outcome === "impossible"
        ? hasChoice && !options.some(({ count }) => count === result.teamCount)
        : !(result.before && hasNewTeams(result.before, shown));
  if (!isTrue && outdated !== result) setOutdated(result);

  const select = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    // Catches a pick made before the page became interactive.
    const option = select.current?.selectedOptions[0];
    if (option && !option.defaultSelected) setPicked(Number(option.value));
  }, []);

  // What someone used can go when the number of players changes. This moves
  // keyboard users to what took its place.
  const heading = useRef<HTMLHeadingElement>(null);
  const tooFew = useRef<HTMLParagraphElement>(null);
  const couldMake = useRef(canMake);
  const hadChoice = useRef(hasChoice);
  const { mayMoveFocus, needsFocus } = useUpdates();
  useEffect(() => {
    if (couldMake.current !== canMake && mayMoveFocus()) {
      (canMake ? heading : tooFew).current?.focus();
    }
    couldMake.current = canMake;
  }, [canMake, mayMoveFocus]);
  useEffect(() => {
    // Only the dropdown goes, so whoever is at the button stays there.
    if (!hasChoice && hadChoice.current && needsFocus()) heading.current?.focus();
    hadChoice.current = hasChoice;
  }, [hasChoice, needsFocus]);

  return (
    <section className="flex flex-col gap-5">
      <h2 ref={heading} tabIndex={-1} className={subheadingStyle}>
        {hasChoice ? "Make teams" : "Assign positions"}
      </h2>
      {!canMake && (
        <>
          <WithRefresh>
            <p ref={tooFew} tabIndex={-1}>
              You need at least {MIN_PLAYERS} players. {MIN_PLAYERS - players.length} more to
              go.
            </p>
          </WithRefresh>
          <p>Press Refresh to see who has joined.</p>
        </>
      )}
      {canMake && (
        <form
          action={make}
          onSubmit={(event) => {
            if (pending || isPaused) event.preventDefault();
            press();
          }}
          // React empties a form after its action. The host's pick may be newer.
          onReset={(event) => event.preventDefault()}
          className="flex flex-col gap-5"
        >
          {hasChoice ? (
            <div className="flex flex-col gap-2">
              <label htmlFor={id} className="font-semibold">
                Number of teams
              </label>
              <select
                ref={select}
                id={id}
                name="teamCount"
                value={picked ?? startingCount}
                onChange={(event) => setPicked(Number(event.target.value))}
                className={inputStyle}
              >
                {options.map(({ count, label }) => (
                  <option key={count} value={count}>
                    {label}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <>
              <input type="hidden" name="teamCount" value={options[0].count} />
              <p>One team of {players.length}.</p>
            </>
          )}
          <p>Everyone with the join link can see the result.</p>
          <Problem
            message={outdated === result ? undefined : result.message}
            isWaiting={pending}
          />
          <div className="flex flex-wrap items-center gap-3">
            {/* Not `disabled`, which would make keyboard users lose their place. */}
            <button aria-disabled={pending || isPaused} className={mainButtonStyle}>
              {pending ? WAITING : currentCount > 0 ? "Reshuffle" : "Assign positions"}
            </button>
            <div role="status">
              {pending && <span className="sr-only">{WAITING}</span>}
              {!pending && outcome === "already best" && teamsStatus === "current" && (
                <p>This is already the best lineup for everyone&apos;s choices.</p>
              )}
              {!pending && outcome === "made" && (
                <span className="sr-only">
                  {currentCount === 1 ? "The lineup is ready." : "The teams are ready."}
                </span>
              )}
            </div>
          </div>
          {teamsStatus === "current" && (
            <p>
              Tell everyone to open the join link again to see where they play.
              <br />
              Show or tell anyone without a phone.
            </p>
          )}
        </form>
      )}
    </section>
  );
}
