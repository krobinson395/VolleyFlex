/** What the database gives back about teams. See "Functions" in docs/design/teams.md. */

export interface TeamSummary {
  id: string;
  name: string;
  playerCount: number;
  isCaptain: boolean;
}

export interface Team {
  id: string;
  name: string;
  timeZone: string;
  isCaptain: boolean;
  /** Only the captain gets it. */
  inviteCode: string | null;
  /** In the order they joined. */
  players: Player[];
}

export interface Player {
  /** For "Manage". Only the captain gets it, for each other player. */
  id: string | null;
  name: string;
  isCaptain: boolean;
  isYou: boolean;
}

export interface Invite {
  teamName: string;
  captainName: string;
  isFull: boolean;
  /** Only for someone who is on the team already. */
  teamId: string | null;
}

/** What someone who opens an invite can do with it. `null` is a wrong or old link. */
export function inviteState(invite: Invite | null) {
  if (!invite) return "wrong";
  if (invite.teamId) return "joined";
  return invite.isFull ? "full" : "open";
}

/** The database's own limit is in its functions. */
export const MAX_TEAMS_LED = 10;

export const teamPath = (id: string) => `/account/teams/${id}`;
export const invitePath = (code: string) => `/account/join/${code}`;

/** Whether this looks like the ID of a team or a player. */
export const isId = (value: unknown): value is string =>
  typeof value === "string" && /^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(value);

export const describePlayerCount = (count: number) =>
  `${count} ${count === 1 ? "player" : "players"}`;
