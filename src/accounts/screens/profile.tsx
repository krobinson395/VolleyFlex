"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { ProfileForm } from "./profile-form";
import { SignOutButton } from "./sign-out-button";

interface Props {
  userId: string;
  /** `null` until they have finished signing up. */
  displayName: string | null;
}

/**
 * The display name, or the form for it: to finish signing up, or to change it. "Sign
 * out" is always below it.
 */
export function Profile({ userId, displayName }: Props) {
  const [isChanging, setIsChanging] = useState(false);
  const changeButton = useRef<HTMLButtonElement>(null);
  const wasChanging = useRef(false);
  useEffect(() => {
    // The form went, and what had focus went with it.
    if (wasChanging.current && !isChanging) changeButton.current?.focus();
    wasChanging.current = isChanging;
  }, [isChanging]);

  const isNew = displayName === null;
  const hasForm = isNew || isChanging;
  const formClosedAt = useRef(-Infinity);
  useEffect(() => {
    if (!hasForm) return;
    return () => {
      formClosedAt.current = performance.now();
    };
  }, [hasForm]);

  const close = () => setIsChanging(false);
  return (
    <>
      {hasForm ? (
        <ProfileForm
          userId={userId}
          displayName={displayName}
          onSaved={close}
          onCancel={isNew ? undefined : close}
        />
      ) : (
        <div className="flex flex-col items-start gap-3">
          <div className="w-full">
            <p className="text-muted">Display name</p>
            <PlayerName name={displayName} isBold />
          </div>
          <button
            ref={changeButton}
            type="button"
            onClick={() => setIsChanging(true)}
            className={otherButtonStyle}
          >
            Change name
          </button>
        </div>
      )}
      <SignOutButton formClosedAt={formClosedAt} />
    </>
  );
}
