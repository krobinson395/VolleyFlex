"use client";

import { inputStyle } from "@/pickup/screens/styles";
import { saveProfile } from "../actions";
import { AccountForm } from "./account-form";

interface Props {
  /** The account that this form is for. */
  userId: string;
  /** The name to change, or `null` to finish signing up, which asks about age. */
  displayName: string | null;
  onSaved?: () => void;
  onCancel?: () => void;
}

export function ProfileForm({ userId, displayName, onSaved, onCancel }: Props) {
  const isNew = displayName === null;
  return (
    <AccountForm<"displayName" | "isAdult">
      send={(data) => saveProfile(userId, isNew, data)}
      onSaved={onSaved}
      onCancel={onCancel}
      label="Save"
      waitingLabel="Saving…"
      todo="save"
      outcome="nothing was saved"
    >
      {(about) => {
        const name = about("displayName");
        const isAdult = about("isAdult");
        return (
          <>
            {isNew && (
              <p>To finish signing up, choose a name. Your teammates will see it.</p>
            )}
            <div className="flex flex-col gap-2">
              <label htmlFor={name.attributes.id} className="font-semibold">
                Display name
              </label>
              <input
                {...name.attributes}
                autoComplete="nickname"
                defaultValue={displayName ?? ""}
                className={inputStyle}
              />
              {name.error}
            </div>
            {isNew && (
              <div className="flex flex-col gap-2">
                <div className="flex items-center gap-3">
                  <input
                    {...isAdult.attributes}
                    type="checkbox"
                    // After Back, the browser would tick it again, also for someone else.
                    autoComplete="off"
                    className="size-6 shrink-0"
                  />
                  <label htmlFor={isAdult.attributes.id}>I&apos;m 18 or older</label>
                </div>
                {isAdult.error}
              </div>
            )}
          </>
        );
      }}
    </AccountForm>
  );
}
