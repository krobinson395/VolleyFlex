export const POSITIONS = [
  "setter",
  "outside",
  "middle",
  "opposite",
  "libero",
] as const;

export type Position = (typeof POSITIONS)[number];

/** "fill" means willing to play any position. */
export type Choice = Position | "fill";

/** One attending player, as they stand before the game. */
export interface Player {
  id: string;
  first: Choice;
  /** `null` only when `first` is "fill", which stands alone. */
  second: Choice | null;
  willingToSub: boolean;
  missPoints: number;
  /** How many games this season the player has been a sub in. */
  subAppearances: number;
}

/** One player's place in a lineup. */
export interface Placement {
  playerId: string;
  position: Position;
  isSub: boolean;
}

/** A player's running totals after a game. */
export interface History {
  playerId: string;
  missPoints: number;
  subAppearances: number;
}
