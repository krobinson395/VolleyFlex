import { FULL_LINEUP } from "@/matching/rules";
import { readChoices, type ChoiceErrors, type Choices } from "@/pickup/entry";

/**
 * Players' answers for a game: whether they're coming, and what they'd like to play. See
 * "Answering, in part 2" in docs/design/schedule.md.
 */

export interface GameChoices extends Choices {
  willingToSub: boolean;
}

/** Someone's own answer. The choices are only there when they are coming. */
export type Answer =
  | ({ isComing: true } & GameChoices)
  | { isComing: false; firstChoice: null; secondChoice: null; willingToSub: false };

/** Someone in one of the lists of names. */
export interface ListedPlayer {
  /** `null` for a deleted account, which can only be in a lineup. */
  name: string | null;
  isYou: boolean;
}

/** The captain also gets the choices, of everyone who is coming. */
export type ComingPlayer = ListedPlayer & Partial<GameChoices>;

/** Whether a team can have subs. On a smaller one, nothing is asked or said about them. */
export const hasSubs = (playerCount: number) => playerCount > FULL_LINEUP;

/** Someone's own answer in the lists of games. `null` without one. */
export function describeAnswer(isComing: boolean | null): string {
  if (isComing === null) return "You haven't answered";
  return isComing ? "You're coming" : "You're not coming";
}

/** What moving a game to another day clears. */
export interface Clearing {
  answerCount: number;
  /** Whether there is a lineup with someone in it. */
  hasLineup: boolean;
}

/** What moving a game asks, when that clears something. */
export function describeClearing(answerCount: number, hasLineup = false): string {
  const answers =
    answerCount === 1
      ? "the 1 answer"
      : answerCount === 2
        ? "both answers"
        : `all ${answerCount} answers`;
  const cleared = [
    ...(answerCount > 0 ? [answers] : []),
    ...(hasLineup ? ["the lineup"] : []),
  ].join(" and ");
  return `Moving this game to another day clears ${cleared}, and everyone has to answer again.`;
}

export type AnswerErrors = ChoiceErrors & { isComing?: string };

/** Reads the form for an answer. Anyone can send anything here. The database checks it again. */
export function readAnswer(form: FormData) {
  const isComing = form.get("isComing");
  if (isComing === "no") {
    const args = {
      p_is_coming: false,
      p_first_choice: null,
      p_second_choice: null,
      p_willing_to_sub: false,
    };
    return { args, errors: null };
  }
  if (isComing !== "yes") {
    const errors: AnswerErrors = { isComing: "Choose whether you're coming." };
    return { args: null, errors };
  }
  const { choices, errors } = readChoices(form);
  if (errors) return { args: null, errors: errors as AnswerErrors };
  const args = {
    p_is_coming: true,
    p_first_choice: choices.firstChoice,
    p_second_choice: choices.secondChoice,
    p_willing_to_sub: form.has("willingToSub"),
  };
  return { args, errors: null };
}
