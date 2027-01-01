"use client";

import { useEffect, useRef, useState } from "react";
import { PlayerName } from "@/pickup/screens/player-name";
import { otherButtonStyle } from "@/pickup/screens/styles";
import { isTooSoon, useIsPaused } from "./moves";
import { ProfileForm } from "./profile-form";

interface Props {
  userId: string;
  displayName: string;
}

/** The display name, or the form for changing it. */
export function Profile({ userId, displayName }: Props) {
  const [isChanging, setIsChanging] = useState(false);
  /** The form that closed last. Always a new object, so that each time counts. */
  const [closed, setClosed] = useState<object | null>(null);
  const isPaused = useIsPaused();
  const close = () => {
    setIsChanging(false);
    setClosed({});
  };

  const changeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    // What had focus went with the form.
    if (closed) changeButton.current?.focus();
  }, [closed]);

  if (isChanging) {
    return (
      <ProfileForm
        userId={userId}
        displayName={displayName}
        onSaved={close}
        onCancel={close}
      />
    );
  }
  return (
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
          if (!isTooSoon()) setIsChanging(true);
        }}
        className={otherButtonStyle}
      >
        Change name
      </button>
    </div>
  );
}
