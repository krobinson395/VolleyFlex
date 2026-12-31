/** The same as in pickup. */
export const UNREACHABLE =
  "We can't reach our database right now. Please try again in a minute.";

export const ACCOUNTS_OFF = "Accounts aren't available yet.";

export const TOO_MANY_TEAMS =
  "You already lead 10 teams, and that's the most one person can lead.";

export const TEAM_UNAVAILABLE = "This team isn't available";

export const GAME_UNAVAILABLE = "This game isn't available";

export const GAME_HAS_MOVED =
  "This game has moved to another day, so nothing was saved. Check the new day, then answer again.";

export const hasChangedMessage = (what: "game" | "team") =>
  `This ${what} has changed since you opened it, so nothing was saved. Press "Cancel" to see how it is now.`;
