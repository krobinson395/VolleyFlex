import type { ReactNode } from "react";
import { PageTitle } from "@/app/page-title";
import { pageStyle } from "@/pickup/screens/styles";
import { UpdateOnReturn } from "./update-on-return";

interface Props {
  title: string;
  /** Whether this is the dashboard itself, which the others link to. */
  isDashboard?: boolean;
  children: ReactNode;
}

/** What every account page has around it. */
export function AccountFrame({ title, isDashboard, children }: Props) {
  return (
    <main className={`${pageStyle} gap-8 py-12`}>
      <PageTitle title={title} />
      <UpdateOnReturn />
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        {/* Not `Link`, here and in other links on account pages, so that neither following
            them nor Back shows an old copy that Next.js kept. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a href="/" className="underline">
          VolleyFlex
        </a>
        {!isDashboard && (
          <a href="/account" className="underline">
            Dashboard
          </a>
        )}
      </p>
      <noscript>
        <p className="font-medium text-danger">Turn on JavaScript to use this page.</p>
      </noscript>
      {children}
    </main>
  );
}
