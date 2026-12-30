import type { Problem } from "../change";

interface Props {
  problem: Problem["problem"];
  /** Whether the person is trying again, and doesn't know the result yet. */
  isWaiting: boolean;
  /** What to do after signing in again, such as "save". */
  todo: string;
  /** What someone else's account means for it, such as "nothing was saved". */
  outcome: string;
}

/** Says that a form or button was opened for an account that isn't signed in anymore. */
export function SessionProblem({ problem, isWaiting, todo, outcome }: Props) {
  return (
    <div role="alert">
      {problem === "signed out" && !isWaiting && (
        <p className="font-medium text-danger">
          You&apos;re not signed in anymore.{" "}
          {/* In a new tab, so that nothing typed is lost. */}
          <a href="/account" target="_blank" className="underline">
            Sign in again
          </a>
          , then {todo}.
        </p>
      )}
      {problem === "someone else" && !isWaiting && (
        <p className="font-medium text-danger">
          Someone else has signed in since you opened this page, so {outcome}.{" "}
          <a href="/account" className="underline">
            Open your account
          </a>
        </p>
      )}
    </div>
  );
}
