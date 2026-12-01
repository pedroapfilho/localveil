import type { Span } from "@repo/redact-core";

const MOST_LABEL_WORDS = 3;

const encloses = (outer: Span, inner: Span) => outer.start <= inner.start && outer.end >= inner.end;

const digitsIn = (value: string) => /\d/v.test(value);

const wordsIn = (value: string) => value.match(/[\p{Letter}\p{Number}]+/gv)?.length ?? 0;

/* A model span is only its verified number plus a caption when what it adds is a few words in
   front, "CPF:" or "Registro nº". Anything after the number, or a longer run before it, is the
   rest of a sentence and has to stay covered. An address is never tightened: the pattern verifies
   one part of it, a street or a postcode, and the town beside that part is as short as a caption. */
const isCaption = (before: string, after: string) =>
  !digitsIn(before) && wordsIn(before) <= MOST_LABEL_WORDS && wordsIn(after) === 0;

const tightenToVerified = (
  found: Array<Span>,
  verified: Array<Span>,
  text: string,
): Array<Span> => [
  ...found.filter(
    (span) =>
      !verified.some(
        (exact) =>
          exact.label === span.label &&
          span.label !== "private_address" &&
          encloses(span, exact) &&
          isCaption(text.slice(span.start, exact.start), text.slice(exact.end, span.end)),
      ),
  ),
  ...verified,
];

export { tightenToVerified };
