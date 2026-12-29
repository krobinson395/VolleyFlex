/** Builders, random groups and readable output for the matching tests. */
import {
  POSITIONS,
  type Choice,
  type Placement,
  type Player,
  type Position,
} from "@/matching/types";

export function player(
  id: string,
  first: Choice,
  second: Choice | null,
  extra: { willing?: boolean; miss?: number; subs?: number } = {},
): Player {
  return {
    id,
    first,
    second,
    willingToSub: extra.willing ?? false,
    missPoints: extra.miss ?? 0,
    subAppearances: extra.subs ?? 0,
  };
}

/** The same lineup always gives the same text, whatever order it is listed in. */
export function lineupKey(lineup: readonly Placement[]): string {
  return lineup
    .map((p) => `${p.playerId}=${p.position}${p.isSub ? " (sub)" : ""}`)
    .sort()
    .join(", ");
}

export function describeGroup(players: readonly Player[]): string {
  return players
    .map(
      (p) =>
        `${p.id}: ${p.first}/${p.second ?? "-"} miss=${p.missPoints} subs=${p.subAppearances}${p.willingToSub ? " willing" : ""}`,
    )
    .join("\n");
}

/** A failure message with everything needed to repeat it. */
export function details(
  label: string,
  players: readonly Player[],
  lineup?: readonly Placement[],
): string {
  return [
    label,
    describeGroup(players),
    ...(lineup ? [`lineup: ${lineupKey(lineup)}`] : []),
  ].join("\n");
}

/** Mulberry32: small, seeded and repeatable. */
export class Random {
  private state: number;

  constructor(seed: number) {
    this.state = seed >>> 0;
  }

  next(): number {
    this.state = (this.state + 0x6d2b79f5) >>> 0;
    let t = this.state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  /** A whole number from 0 up to, but not including, `limit`. */
  below(limit: number): number {
    return Math.floor(this.next() * limit);
  }

  chance(probability: number): boolean {
    return this.next() < probability;
  }

  pick<T>(items: readonly T[]): T {
    return items[this.below(items.length)];
  }

  shuffle<T>(items: readonly T[]): T[] {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = this.below(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
}

/** Two different choices at random, with Fill allowed as the second. */
export function randomChoices(
  random: Random,
  popular?: Position,
): { first: Position; second: Choice } {
  const first =
    popular && random.chance(0.75) ? popular : random.pick(POSITIONS);
  const second = random.pick<Choice>(
    [...POSITIONS, "fill" as const].filter((choice) => choice !== first),
  );
  return { first, second };
}

/**
 * A random group. Some groups crowd one position, contain many Fill players,
 * have no history, or include very large miss points, so ties, limits and
 * number precision all come up.
 */
export function randomGroup(random: Random, size: number): Player[] {
  const popular = random.chance(0.4) ? random.pick(POSITIONS) : undefined;
  const fillShare = random.pick([0, 0.1, 0.5]);
  const willingShare = random.pick([0, 0.3, 0.6, 1]);
  const hasHistory = random.chance(0.7);
  const hugeShare = random.pick([0, 0, 0.15, 0.5]);

  return Array.from({ length: size }, (_, i) => {
    const choices = random.chance(fillShare)
      ? { first: "fill" as const, second: null }
      : randomChoices(random, popular);
    return {
      id: `p${i + 1}`,
      ...choices,
      willingToSub: random.chance(willingShare),
      missPoints: random.chance(hugeShare)
        ? 1_000_000 + random.below(3)
        : hasHistory
          ? random.below(7)
          : 0,
      subAppearances: hasHistory ? random.below(5) : 0,
    };
  });
}
