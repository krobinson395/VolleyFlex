/** A pickup player's entry: its labels, and the rules the form explains. */
import { POSITIONS, type Choice } from "@/matching/types";

export interface Entry {
  name: string;
  firstChoice: Choice;
  /** `null` only when `firstChoice` is "fill", which stands alone. */
  secondChoice: Choice | null;
  willingToSub: boolean;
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

/** Such as "Setter, then Fill (any position)". */
export function describeChoices({ firstChoice, secondChoice }: Entry): string {
  const first = CHOICE_LABELS[firstChoice];
  return secondChoice ? `${first}, then ${CHOICE_LABELS[secondChoice]}` : first;
}

export type EntryErrors = Partial<
  Record<"name" | "firstChoice" | "secondChoice" | "isAdult", string>
>;

const MAX_NAME_LENGTH = 40;

const isChoice = (value: string): value is Choice =>
  (CHOICES as readonly string[]).includes(value);

function nameError(name: string): string | undefined {
  if (name === "") return "Enter your name.";
  // Counts characters the way the database does, so an emoji is one, not two.
  if ([...name].length > MAX_NAME_LENGTH) {
    return `Use ${MAX_NAME_LENGTH} characters or fewer.`;
  }
  if (/\p{Cc}/u.test(name)) return "Remove any tabs or line breaks.";
  if (!/[\p{L}\p{Nd}]/u.test(name)) return "Include at least one letter or number.";
}

/**
 * Reads the join form. Anyone can send anything here, so fields may be missing,
 * unknown or files. The database checks the same rules again.
 */
export function readEntry(
  form: FormData,
): { entry: Entry; errors: null } | { entry: null; errors: EntryErrors } {
  const text = (field: string) => {
    const value = form.get(field);
    return typeof value === "string" ? value : "";
  };
  const name = text("name").trim();
  const first = text("firstChoice");
  const second = text("secondChoice");

  const errors: EntryErrors = {};
  const badName = nameError(name);
  if (badName) errors.name = badName;
  if (!isChoice(first)) {
    errors.firstChoice = "Choose a position, or Fill.";
  } else if (first !== "fill") {
    if (!isChoice(second)) {
      errors.secondChoice = "Choose a second position, or Fill.";
    } else if (second === first) {
      errors.secondChoice = "Choose something different from your first choice.";
    }
  }
  if (Object.keys(errors).length > 0) return { entry: null, errors };

  return {
    entry: {
      name,
      firstChoice: first as Choice,
      // The form hides the second choice for Fill, but may still send it.
      secondChoice: first === "fill" ? null : (second as Choice),
      willingToSub: form.has("willingToSub"),
    },
    errors: null,
  };
}
