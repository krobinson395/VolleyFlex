/** For someone who isn't signed in, and opens a page that is only for a team. */
export function SignInHint() {
  return (
    <p>
      If you&apos;re on this team,{" "}
      <a href="/account" className="underline">
        sign in
      </a>
      .
    </p>
  );
}
