import type { ReactNode } from "react";
import { describeChoices } from "@/pickup/entry";
import type { GameChoices } from "../answers";

interface Props {
  player: Partial<GameChoices>;
  showsSubs: boolean;
  /** What they got, in a lineup. */
  children?: ReactNode;
}

/** What someone chose. The database only gives it to the captain. */
export function Choices({ player, showsSubs, children }: Props) {
  const { firstChoice, secondChoice = null, willingToSub } = player;
  if (!firstChoice) return null;
  return (
    <div className="text-muted">
      <p>{describeChoices({ firstChoice, secondChoice })}</p>
      {showsSubs && willingToSub && <p>Willing to be a sub</p>}
      {children && <p>{children}</p>}
    </div>
  );
}
