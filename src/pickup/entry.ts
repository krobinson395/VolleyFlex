/** A pickup player's entry: its labels, and the rules the form explains. */
import { POSITIONS, type Choice } from "@/matching/types";

export interface Entry {
  name: string;
  firstChoice: Choice;
  /** `null` only when `firstChoice` is "fill", which stands alone. */
  secondChoice: Choice | null;
  willingToSub: boolean;
}

/** An entry as the host sees it, with the ID that says which player is meant. */
export interface HostedEntry extends Entry {
  id: string;
}

export const CHOICES: readonly Choice[] = [...POSITIONS, "fill"];

export const CHOICE_LABELS: Record<Choice, string> = {
  setter: "Setter",
  outside: "Outside",
  middle: "Middle",
  opposite: "Opposite",
  libero: "Libero",
  fill: "Fill (any position)",
};

export type Choices = Pick<Entry, "firstChoice" | "secondChoice">;

/** Such as "Setter, then Fill (any position)". */
export function describeChoices({ firstChoice, secondChoice }: Choices): string {
  const first = CHOICE_LABELS[firstChoice];
  return secondChoice ? `${first}, then ${CHOICE_LABELS[secondChoice]}` : first;
}

/** What changes together. A second choice only makes sense with its first. */
const PARTS: readonly (readonly (keyof Entry)[])[] = [
  ["name"],
  ["firstChoice", "secondChoice"],
  ["willingToSub"],
];

type MaybeEntry = Partial<Record<keyof Entry, unknown>>;

const sameFields = (a: Entry, b: MaybeEntry): (keyof Entry)[] =>
  PARTS.filter((part) => part.every((field) => a[field] === b[field])).flat();

const pick = (entry: Entry, fields: (keyof Entry)[]): Partial<Entry> =>
  Object.fromEntries(fields.map((field) => [field, entry[field]]));

export const isSameEntry = (a: Entry, b: Entry): boolean =>
  sameFields(a, b).length === PARTS.flat().length;

/** What a form showed when it was opened, without what was changed since. */
export type ShownEntry = Partial<Entry>;

/** The parts of what a form showed that are still the same in what it sends. */
export const unchangedParts = (sent: Entry, shown: ShownEntry): ShownEntry =>
  pick(sent, sameFields(sent, shown));

/**
 * What to save, so that a form only replaces what the person changed in it. The
 * browser says what it showed, so that can be anything. What isn't in there counts
 * as changed.
 */
export function mergeEntry(sent: Entry, shown: unknown, latest: Entry): Entry {
  const before: MaybeEntry = typeof shown === "object" && shown !== null ? shown : {};
  return { ...sent, ...pick(latest, sameFields(sent, before)) };
}

export type EntryErrors = Partial<
  Record<"name" | "firstChoice" | "secondChoice" | "isAdult", string>
>;

export const TICK_FOR_THEM = "Tick this box to confirm they're 18 or older.";

const MAX_NAME_LENGTH = 40;

const isChoice = (value: unknown): value is Choice =>
  (CHOICES as readonly unknown[]).includes(value);

export function nameError(name: string, isOwn: boolean): string | undefined {
  if (name === "") return isOwn ? "Enter your name." : "Enter a name.";
  // Counts characters the way the database does, so an emoji is one, not two.
  if ([...name].length > MAX_NAME_LENGTH) {
    return `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  }
  if (/\p{Cc}/u.test(name)) return "Remove any tabs or line breaks.";
  if (!/[\p{L}\p{Nd}]/u.test(name)) return "Include at least one letter or number.";
}

export type ChoiceErrors = Partial<Record<keyof Choices, string>>;

/** Reads the first and second choice from a form, or from a map. See `readEntry`. */
export function readChoices(
  form: { get: (field: string) => unknown },
  isOwn = true,
): { choices: Choices; errors: null } | { choices: null; errors: ChoiceErrors } {
  const [first, second] = [form.get("firstChoice"), form.get("secondChoice")];
  if (!isChoice(first)) {
    return { choices: null, errors: { firstChoice: "Choose a position, or Fill." } };
  }
  // The form hides the second choice for Fill, but may still send it.
  if (first === "fill") {
    return { choices: { firstChoice: first, secondChoice: null }, errors: null };
  }
  if (!isChoice(second)) {
    const secondChoice = "Choose a second position, or Fill.";
    return { choices: null, errors: { secondChoice } };
  }
  if (second === first) {
    const secondChoice = `Choose something different from ${isOwn ? "your" : "the"} first choice.`;
    return { choices: null, errors: { secondChoice } };
  }
  return { choices: { firstChoice: first, secondChoice: second }, errors: null };
}

/**
 * Reads the join form, or the host's form for someone else. Anyone can send
 * anything here, so fields may be missing, unknown or files. The database checks
 * the same rules again.
 */
export function readEntry(
  form: FormData,
  isOwn = true,
): { entry: Entry; errors: null } | { entry: null; errors: EntryErrors } {
  const entered = form.get("name");
  const name = typeof entered === "string" ? entered.trim() : "";
  const badName = nameError(name, isOwn);
  const { choices, errors } = readChoices(form, isOwn);
  if (badName || errors) {
    return { entry: null, errors: { ...(badName && { name: badName }), ...errors } };
  }
  return {
    entry: { name, ...choices, willingToSub: form.has("willingToSub") },
    errors: null,
  };
}
