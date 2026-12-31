import Link from "next/link";
import type { ReactNode } from "react";
import { PageTitle } from "@/app/page-title";
import { pageStyle } from "@/pickup/screens/styles";
import { UpdateOnReturn } from "./update-on-return";

interface Props {
  title: string;
  /** Whether this is the account page itself, which the others link to. */
  isAccountPage?: boolean;
  children: ReactNode;
}

/** What every account page has around it. */
export function AccountFrame({ title, isAccountPage, children }: Props) {
  return (
    <main className={`${pageStyle} gap-8 py-12`}>
      <PageTitle title={title} />
      <UpdateOnReturn />
      <p className="flex flex-wrap gap-x-6 gap-y-2">
        <Link href="/" className="underline">
          VolleyFlex
        </Link>
        {!isAccountPage && (
          // Not `Link`, here and in other links between account pages, so that the page
          // is never an old copy that Next.js kept.
          <a href="/account" className="underline">
            Your account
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
