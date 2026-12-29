import { PageTitle } from "@/app/page-title";
import { headingStyle } from "./styles";

/** Shown instead of a session while the database can't be reached. */
export function Unreachable({ title }: { title: string }) {
  return (
    <>
      <PageTitle title={title} />
      <h1 className={headingStyle}>We can&apos;t open this session right now</h1>
      <p>
        We can&apos;t reach our database to look it up. Please reload this page in
        a minute.
      </p>
    </>
  );
}
