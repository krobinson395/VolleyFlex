import { PageTitle } from "@/app/page-title";
import { headingStyle } from "@/pickup/screens/styles";

export default function SessionNotFound() {
  return (
    <div className="flex flex-col gap-4">
      <PageTitle title="This session isn't available" />
      <h1 className={headingStyle}>This session isn&apos;t available</h1>
      <p>
        The link may be wrong, or the session may have closed. Sessions close 7
        days after they start. Ask whoever sent you the link for a new one.
      </p>
    </div>
  );
}
