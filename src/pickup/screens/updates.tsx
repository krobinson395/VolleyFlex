"use client";

import { useRouter } from "next/navigation";
import {
  createContext,
  startTransition,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useTransition,
  type ReactNode,
} from "react";
import type { UpdateResult } from "../actions";
import { CONNECTION_PROBLEM, Problem } from "./problem";
import { otherButtonStyle } from "./styles";

interface Updates {
  /** Whether a press of Refresh has to wait for something. */
  isWaiting: boolean;
  /** The Refresh button that the last update answers, if one was pressed. */
  askedBy: string | undefined;
  /** What went wrong with the last update. */
  message: string | undefined;
  /** What to tell someone whose form stays on the page of a closed session. */
  closedMessage: string | undefined;
  refresh: (buttonId: string) => void;
  /** Holds back updates until the function it gives back is called. */
  hold: () => () => void;
  /** Keeps the page, with a form on it, until the function it gives back is called. */
  keepForm: () => () => void;
  /** Tells every form on the page that the session has closed. */
  reportClosed: (message: string | undefined) => void;
  /** The same, and without any forms the page itself changes to say so. */
  showClosed: (message: string | undefined) => void;
  /** Whether focus should follow a change of screen that is happening now. */
  mayMoveFocus: () => boolean;
  /** Whether what had focus is gone from the page. */
  hasLostFocus: () => boolean;
  /** The same as `mayMoveFocus`, but only while nothing has focus. */
  needsFocus: () => boolean;
}

const UpdatesContext = createContext<Updates | null>(null);

export function useUpdates(): Updates {
  const updates = useContext(UpdatesContext);
  if (!updates) throw new Error("This only works inside <KeptUpToDate>");
  return updates;
}

interface Props {
  /** The server action that brings this page up to date. */
  update: (secret: string) => Promise<UpdateResult>;
  /** The join code or host token to call it with. */
  secret: string;
  children: ReactNode;
}

/**
 * Fetches a page's latest players and teams when someone comes back to it, or
 * presses Refresh. See "Keeping pages up to date" in docs/design/pickup.md.
 *
 * It uses a server action, because when `router.refresh()` can't connect, the
 * browser leaves the page for an error of its own.
 */
export function KeptUpToDate({ update, secret, children }: Props) {
  const router = useRouter();
  const [isUpdating, startTransition] = useTransition();
  const [askedBy, setAskedBy] = useState<string>();
  const [message, setMessage] = useState<string>();
  const [closedMessage, setClosedMessage] = useState<string>();
  const [holds, setHolds] = useState(0);
  const isHeld = holds > 0;
  /** The same as `holds`, but up to date before the page is drawn again. */
  const holdCount = useRef(0);
  const isBusy = useRef(false);
  /** Whether only an update can be changing the page, and not the person. */
  const isAlone = useRef(false);
  /** The button pressed while updates were held back. */
  const pressed = useRef<string | undefined>(undefined);
  const keptForms = useRef(0);
  const focused = useRef<Element | null>(null);

  const showClosed = useCallback(
    (message: string | undefined) => {
      if (keptForms.current === 0) router.refresh();
      setClosedMessage(message);
    },
    [router],
  );

  function start(buttonId?: string) {
    if (holdCount.current > 0) {
      if (buttonId) pressed.current = buttonId;
      if (buttonId || !isBusy.current) setAskedBy(undefined);
      return;
    }
    // Not part of the update, so that a press at any time during one is answered
    // by it. A return takes away the last answer, because nobody asked again.
    if (buttonId || !isBusy.current) setAskedBy(buttonId);
    if (isBusy.current) return;
    isBusy.current = true;
    isAlone.current = true;
    startTransition(async () => {
      let result: UpdateResult;
      try {
        result = await update(secret);
      } catch {
        result = { message: CONNECTION_PROBLEM };
      }
      startTransition(() => {
        setMessage(result.message);
        if (result.isClosed) showClosed(result.message);
      });
    });
  }

  // After the new page is shown, and after the effects of everything on it.
  useEffect(() => {
    if (isUpdating) return;
    isBusy.current = false;
    isAlone.current = false;
  }, [isUpdating]);

  const startPressed = useEffectEvent(() => {
    if (pressed.current) start(pressed.current);
    pressed.current = undefined;
  });
  useEffect(() => {
    if (!isHeld) startPressed();
  }, [isHeld]);

  // An effect event, so that the effect below never runs again just because the
  // page was updated. It would take that for a return, and update forever.
  const startOnReturn = useEffectEvent(() => start());
  const wasHidden = useRef(false);
  useEffect(() => {
    // Next.js keeps a page that someone leaves for another of ours, and brings
    // it back as it was. Hiding it cleans up this effect, and showing it runs it.
    if (wasHidden.current) startOnReturn();

    // One return can send both events, one right after the other.
    let first: Event | null = null;
    function onReturn(event: Event) {
      const isSecond =
        first !== null &&
        event.type !== first.type &&
        event.timeStamp - first.timeStamp < 1000;
      first = isSecond ? null : event;
      if (!isSecond) startOnReturn();
    }
    const onVisible = (event: Event) => {
      if (document.visibilityState === "visible") onReturn(event);
    };
    // `persisted` means that Back brought the page back as it was.
    const onShow = (event: PageTransitionEvent) => {
      if (event.persisted) onReturn(event);
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pageshow", onShow);
    return () => {
      wasHidden.current = true;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  const hold = useCallback(() => {
    isAlone.current = false;
    holdCount.current += 1;
    setHolds(holdCount.current);
    // The last answer is old news once a form is sent, unless it's still to come.
    if (!isBusy.current) setAskedBy(undefined);
    return () => {
      holdCount.current -= 1;
      setHolds(holdCount.current);
    };
  }, []);
  const keepForm = useCallback(() => {
    keptForms.current += 1;
    return () => {
      keptForms.current -= 1;
    };
  }, []);
  const hasLostFocus = useCallback(
    () => focused.current !== null && !focused.current.isConnected,
    [],
  );
  const mayMoveFocus = useCallback(
    () => !isAlone.current || hasLostFocus(),
    [hasLostFocus],
  );
  const needsFocus = useCallback(
    () => document.activeElement === document.body && mayMoveFocus(),
    [mayMoveFocus],
  );
  return (
    <UpdatesContext
      value={{
        isWaiting: isUpdating || isHeld,
        askedBy,
        message,
        closedMessage,
        refresh: start,
        hold,
        keepForm,
        reportClosed: setClosedMessage,
        showClosed,
        mayMoveFocus,
        hasLostFocus,
        needsFocus,
      }}
    >
      {/* React sends no blur when it removes what has focus, so `focused` is then
          an element that is gone. */}
      <div
        className="contents"
        onFocus={(event) => {
          focused.current = event.target;
        }}
        onBlur={() => {
          focused.current = null;
        }}
      >
        {children}
      </div>
    </UpdatesContext>
  );
}

/**
 * Holds back updates while a form is being sent. From the moment the page says so,
 * because someone can come back to it right then.
 */
export function useSending(isSending: boolean) {
  const { hold } = useUpdates();
  useLayoutEffect(() => {
    if (isSending) return hold();
  }, [isSending, hold]);
}

/** Makes a form stay, with everything typed in it, when the session closes. */
export function useKeptForm(isKept: boolean) {
  const { keepForm } = useUpdates();
  useEffect(() => {
    if (isKept) return keepForm();
  }, [isKept, keepForm]);
}

/**
 * Leaves a form without sending it. If the session has closed, the page was only
 * still there for its forms, and now says that the session isn't available.
 */
export function useCancel(onCancel: () => void): () => void {
  const router = useRouter();
  const { closedMessage } = useUpdates();
  return () => {
    if (closedMessage === undefined) return onCancel();
    // Together, so that what was behind the form doesn't show first.
    startTransition(() => {
      onCancel();
      router.refresh();
    });
  };
}

/** Text with a Refresh button beside it, and how the last press went. */
export function WithRefresh({ children }: { children: ReactNode }) {
  const id = useId();
  const { isWaiting, askedBy, message, refresh } = useUpdates();
  const isAnswered = !isWaiting && askedBy === id;
  return (
    <div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        {children}
        {/* Not `disabled`, which would make keyboard users lose their place. */}
        <button
          type="button"
          aria-disabled={isWaiting}
          onClick={() => refresh(id)}
          className={otherButtonStyle}
        >
          Refresh
        </button>
        {isAnswered && !message && <span>Up to date</span>}
      </div>
      <Problem message={isAnswered ? message : undefined} />
    </div>
  );
}
