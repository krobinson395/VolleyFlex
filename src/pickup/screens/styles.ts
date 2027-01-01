// Sizes with `min` stop growing at the width of a phone, so that large text
// settings don't push words off the screen or waste its width on margins.
export const pageStyle = "mx-auto flex min-h-dvh max-w-xl flex-col px-[min(1.5rem,6vw)]";

const heading = "font-bold tracking-tight wrap-anywhere";
export const titleStyle = `${heading} text-[min(2.25rem,14vw)]/[1.2]`;
export const headingStyle = `${heading} text-[min(1.875rem,12vw)]/[1.2]`;
export const subheadingStyle = "text-xl font-semibold";
export const warningStyle = "border-l-4 border-accent pl-3 font-medium";

const button =
  "min-h-11 rounded-md border border-foreground px-5 py-2 font-semibold disabled:opacity-60 aria-disabled:opacity-60";
export const mainButtonStyle = `${button} bg-foreground text-background`;
export const otherButtonStyle = button;
/** For a button that looks like a link, but is as easy to tap as other buttons. */
export const linkButtonStyle =
  "min-h-11 cursor-pointer text-left underline aria-disabled:opacity-60";

export const inputStyle =
  "min-h-11 w-full min-w-0 rounded-md border border-muted bg-background px-[min(0.75rem,3vw)] py-2 text-foreground disabled:opacity-60 aria-invalid:border-danger";

/**
 * For a line with a name that someone typed. It cuts off anything drawn outside it,
 * because a letter can carry dozens of accent marks that would cover the lines around
 * it. The padding leaves room for real accents and wide letters, in every alphabet.
 */
export const nameBoxStyle = "-mx-1 overflow-clip px-1 py-1 wrap-anywhere";
