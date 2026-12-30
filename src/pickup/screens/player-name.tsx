interface Props {
  name: string;
  isBold?: boolean;
  /** The rest of a sentence with the name in it, with its spaces. */
  before?: string;
  after?: string;
}

/**
 * A name that someone typed. Its box cuts off anything drawn outside it, because
 * a letter can carry dozens of accent marks that would cover the lines around it.
 * The padding leaves room for real accents and wide letters, in every alphabet.
 */
export function PlayerName({ name, isBold, before, after }: Props) {
  return (
    <p
      className={`-mx-1 overflow-clip px-1 py-1 leading-relaxed wrap-anywhere ${isBold ? "font-semibold" : ""}`}
    >
      {before}
      <bdi>{name}</bdi>
      {after}
    </p>
  );
}
