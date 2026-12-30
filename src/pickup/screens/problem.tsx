/** When the visitor's own connection fails, or the site was just updated. */
export const CONNECTION_PROBLEM =
  "That didn't work. Check your connection and try again. If you're online and it keeps happening, reload the page. That clears anything you've typed.";

interface Props {
  message?: string;
  /** Whether the person is trying again, and doesn't know the result yet. */
  isWaiting?: boolean;
}

/**
 * Screen readers only notice text appearing in the box. So the box is always
 * there, and is empty while waiting, in case the same problem happens again.
 */
export function Problem({ message, isWaiting }: Props) {
  return (
    <div role="alert">
      {message && !isWaiting && <p className="font-medium text-danger">{message}</p>}
    </div>
  );
}
