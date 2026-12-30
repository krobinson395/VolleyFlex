import { nameBoxStyle } from "./styles";

interface Props {
  name: string;
  isBold?: boolean;
  /** The rest of a sentence with the name in it, with its spaces. */
  before?: string;
  after?: string;
}

/** A name that someone typed. */
export function PlayerName({ name, isBold, before, after }: Props) {
  return (
    <p className={`${nameBoxStyle} leading-relaxed ${isBold ? "font-semibold" : ""}`}>
      {before}
      <bdi>{name}</bdi>
      {after}
    </p>
  );
}
