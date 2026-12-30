"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { usePause } from "@/pickup/screens/use-pause";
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
  const isNew = displayName === null;
  const [isChanging, setIsChanging] = useState(false);
  /** The form that closed last. Always a new object, so that each time counts. */
  const [closed, setClosed] = useState<{ wasNew: boolean } | null>(null);
  // The button appears then, so a double tap or a second Enter could open the form again.
  const { isPaused } = usePause(closed);
  const close = () => {
    setIsChanging(false);
    setClosed({ wasNew: isNew });
  };

  const changeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // What had focus went with the form. After signing up, the page's heading gets it.
    if (closed && !closed.wasNew) changeButton.current?.focus();
  }, [closed]);

  return (
    <>
      {isNew || isChanging ? (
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
            // Not `disabled`, which would make keyboard users lose their place.
            aria-disabled={isPaused}
            onClick={() => {
              if (!isPaused) setIsChanging(true);
            }}
            className={otherButtonStyle}
          >
            Change name
          </button>
        </div>
      )}
      <SignOutButton />
    </>
  );
}
