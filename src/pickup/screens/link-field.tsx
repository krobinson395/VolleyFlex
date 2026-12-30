"use client";

import { useId, useRef } from "react";
import { inputStyle, mainButtonStyle, otherButtonStyle } from "./styles";
import { useBrowserValue } from "./use-browser-value";

interface Props {
  label: string;
  site: string;
  path: string;
  isMain?: boolean;
  /** How the last try to copy this link went, if it was the last link tried. */
  result: string;
  onCopy: (result: string) => void;
}

/**
 * A link with a button to copy it.
 *
 * Until the page's scripts run, the link has the address from the request, so that it
 * can be read and copied by hand. A request can forge that, but only for whoever sent
 * it, because the page is never cached. Then the browser fills in the address it
 * really uses, and only that one is ever copied by the button.
 */
export function LinkField({ label, site, path, isMain, result, onCopy }: Props) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const browserSite = useBrowserValue(() => window.location.origin, "");
  const link = (browserSite || site) + path;

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      onCopy("Copied");
    } catch {
      input.current?.select();
      onCopy("Couldn't copy it. The link is selected, so you can copy it yourself.");
    }
  }

  return (
    <div className="flex flex-col gap-2">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input ref={input} id={id} readOnly value={link} className={inputStyle} />
      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={copy}
          disabled={browserSite === ""}
          className={isMain ? mainButtonStyle : otherButtonStyle}
        >
          Copy {label.toLowerCase()}
        </button>
        <span role="status">{result}</span>
      </div>
    </div>
  );
}
