"use client";

import type { ReactNode } from "react";
import { inputStyle, warningStyle } from "@/pickup/screens/styles";
import type { Problem } from "../change";
import { AccountForm } from "./account-form";

interface Props {
  /** The warning. */
  children: ReactNode;
  /**
   * Runs once the word is right. `isRetry` says whether an earlier answer got lost, so that
   * it may have worked already.
   */
  confirm: (isRetry: boolean) => Promise<Problem>;
  onClose: () => void;
  label: string;
  cancelLabel: string;
  /** See `SessionProblem`. */
  maybeDone?: string;
  todo: string;
  outcome: string;
}

/** Asks for the word "delete" before something is gone for good. Goes inside an `Opening`. */
export function DeleteForm({ children, confirm, onClose, ...words }: Props) {
  return (
    <AccountForm<"word">
      send={async (data, lost) =>
        String(data.get("word")).trim().toLowerCase() === "delete"
          ? confirm(lost.length > 0)
          : { errors: { word: 'Type the word "delete".' } }
      }
      onSaved={onClose}
      onCancel={onClose}
      isRisky
      waitingLabel="Deleting…"
      {...words}
    >
      {(about) => {
        const word = about("word");
        return (
          <>
            <div className={warningStyle}>{children}</div>
            <div className="flex flex-col gap-2">
              <label htmlFor={word.attributes.id} className="font-semibold">
                Type &quot;delete&quot; to confirm
              </label>
              <input
                {...word.attributes}
                autoComplete="off"
                autoCapitalize="none"
                className={inputStyle}
              />
              {word.error}
            </div>
          </>
        );
      }}
    </AccountForm>
  );
}
