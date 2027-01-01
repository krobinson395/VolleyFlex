"use client";

import { useEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { CHOICE_LABELS, CHOICES, type Choices } from "../entry";
import { inputStyle } from "./styles";

interface ChoiceProps {
  /** Gives the attributes of a field, with its ID, and what is wrong with it. */
  about: (field: keyof Choices) => { attributes: ComponentProps<"select">; error: ReactNode };
  /** What the fields start with. Changing it later could change what someone chose. */
  start?: { firstChoice: string; secondChoice: string | null } | null;
}

/** The first and second choice, for an entry in pickup and for an answer on a team. */
export function ChoiceFields({ about, start }: ChoiceProps) {
  const first = about("firstChoice");
  const second = about("secondChoice");
  const firstSelect = useRef<HTMLSelectElement>(null);
  const [firstChoice, setFirstChoice] = useState<string>(start?.firstChoice ?? "");
  useEffect(() => {
    // Catches a choice made before the page became interactive.
    if (firstSelect.current) setFirstChoice(firstSelect.current.value);
  }, []);
  return (
    <>
      <div className="flex flex-col gap-2">
        <label htmlFor={first.attributes.id} className="font-semibold">
          First choice
        </label>
        <select
          {...first.attributes}
          ref={firstSelect}
          required
          defaultValue={start?.firstChoice}
          onChange={(event) => setFirstChoice(event.target.value)}
          className={inputStyle}
        >
          <ChoiceOptions />
        </select>
        {first.error}
      </div>

      {/* Hidden rather than removed, so it keeps its answer. */}
      <div hidden={firstChoice === "fill"} className="flex flex-col gap-2">
        <label htmlFor={second.attributes.id} className="font-semibold">
          Second choice
        </label>
        <select
          {...second.attributes}
          required
          defaultValue={start?.secondChoice ?? ""}
          className={inputStyle}
        >
          <ChoiceOptions except={firstChoice} />
        </select>
        {second.error}
      </div>
    </>
  );
}

function ChoiceOptions({ except }: { except?: string }) {
  return (
    <>
      <option value="">Choose a position</option>
      {CHOICES.filter((choice) => choice === "fill" || choice !== except).map(
        (choice) => (
          <option key={choice} value={choice}>
            {CHOICE_LABELS[choice]}
          </option>
        ),
      )}
    </>
  );
}

interface SubProps {
  label: string;
  note: string;
  isWilling?: boolean;
}

/** Whether someone is willing to be a sub. */
export function SubField({ label, note, isWilling }: SubProps) {
  const id = useId();
  return (
    <div className="flex items-center gap-3">
      <input
        type="checkbox"
        id={id}
        name="willingToSub"
        defaultChecked={isWilling}
        aria-describedby={`${id}-note`}
        className="size-6 shrink-0"
      />
      <div>
        <label htmlFor={id}>{label}</label>
        <p id={`${id}-note`} className="text-sm text-muted">
          {note}
        </p>
      </div>
    </div>
  );
}
