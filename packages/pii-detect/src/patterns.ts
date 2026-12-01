import type { DocumentLanguage, PiiLabel, Span } from "@repo/redact-core";
import { absorbNested } from "@repo/redact-core";

type Pattern = {
  label: PiiLabel;
  matcher: RegExp;
  registered?: (value: string) => string | undefined;
  trimmedTo?: (value: string) => boolean;
  verify?: (value: string) => boolean;
};

const digitsOf = (value: string) => value.replaceAll(/\D/gv, "");

const cpfDigit = (digits: string, upto: number) => {
  let sum = 0;

  for (let index = 0; index < upto; index += 1) {
    sum += Number(digits[index]) * (upto + 1 - index);
  }

  const rest = (sum * 10) % 11;

  return rest === 10 ? 0 : rest;
};

const isCpf = (value: string) => {
  const digits = digitsOf(value);

  if (digits.length !== 11 || /^(?<same>\d)\k<same>+$/v.test(digits)) {
    return false;
  }

  return cpfDigit(digits, 9) === Number(digits[9]) && cpfDigit(digits, 10) === Number(digits[10]);
};

const CNPJ_WEIGHTS = [6, 5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];

const cnpjDigit = (digits: string, upto: number) => {
  const weights = CNPJ_WEIGHTS.slice(CNPJ_WEIGHTS.length - upto);
  let sum = 0;

  for (const [index, weight] of weights.entries()) {
    sum += Number(digits[index]) * weight;
  }

  const rest = sum % 11;

  return rest < 2 ? 0 : 11 - rest;
};

const isCnpj = (value: string) => {
  const digits = digitsOf(value);

  if (digits.length !== 14 || /^(?<same>\d)\k<same>+$/v.test(digits)) {
    return false;
  }

  return (
    cnpjDigit(digits, 12) === Number(digits[12]) && cnpjDigit(digits, 13) === Number(digits[13])
  );
};

const luhn = (value: string) => {
  const digits = digitsOf(value);

  if (digits.length < 13 || digits.length > 19) {
    return false;
  }

  let sum = 0;

  for (let offset = 0; offset < digits.length; offset += 1) {
    const digit = Number(digits[digits.length - 1 - offset]);
    const doubled = offset % 2 === 1 ? digit * 2 : digit;

    sum += doubled > 9 ? doubled - 9 : doubled;
  }

  return sum % 10 === 0;
};

const isUsualCard = (value: string) => {
  const digits = digitsOf(value);

  return (digits.length === 15 || digits.length === 16) && !/^(?<same>\d)\k<same>+$/v.test(digits);
};

const SHORTEST_IBAN = 15;

/* The registered length for each country, because one IBAN run into the next still passes mod 97
   about once in a hundred. A country not listed here is taken on its arithmetic alone. */
const IBAN_LENGTHS = new Map(
  Object.entries({
    15: "NO",
    16: "BE",
    18: "DK FI FO GL NL",
    19: "MK SI",
    20: "AT BA EE KZ LT LU XK",
    21: "CH HR LI LV",
    22: "BG BH CR DE GB GE IE ME RS VA",
    23: "AE GI IL IQ",
    24: "AD CZ ES MD PK RO SA SE SK TN VG",
    25: "PT",
    26: "IS TR",
    27: "FR GR IT MC SM",
    28: "AL AZ BY CY DO GT HU LB PL",
    29: "BR EG PS QA UA",
    30: "JO KW MU",
    31: "MT",
  }).flatMap(([length, countries]) =>
    countries.split(" ").map((country): [string, number] => [country, Number(length)]),
  ),
);

/* The run cut to its country's length, for an IBAN with more written straight after it and no
   space to cut at. */
const registeredIban = (value: string) => {
  const length = IBAN_LENGTHS.get(value.slice(0, 2));

  if (length === undefined) {
    return undefined;
  }

  let kept = 0;

  for (let at = 0; at < value.length; at += 1) {
    kept += value[at] === " " ? 0 : 1;

    if (kept === length) {
      return value.slice(0, at + 1);
    }
  }

  return undefined;
};

const isIban = (value: string) => {
  const compact = value.replaceAll(/\s/gv, "").toUpperCase();

  if ((IBAN_LENGTHS.get(compact.slice(0, 2)) ?? compact.length) !== compact.length) {
    return false;
  }

  const rotated = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;

  const A = "A".codePointAt(0) ?? 0;

  for (const character of rotated) {
    const numeric = /\d/v.test(character)
      ? character
      : String((character.codePointAt(0) ?? 0) - A + 10);

    for (const digit of numeric) {
      remainder = (remainder * 10 + Number(digit)) % 97;
    }
  }

  return remainder === 1;
};

const DNI_LETTERS = "TRWAGMYFPDXBNJZSQVHLCKE";

const isSpanishId = (value: string) => {
  const compact = value.replaceAll(/[\s\-.]/gv, "").toUpperCase();
  const match = /^(?<lead>[XYZ]?)(?<digits>\d{7,8})(?<check>[A-Z])$/v.exec(compact);

  if (match?.groups === undefined) {
    return false;
  }

  const { check, digits, lead = "" } = match.groups;
  const prefix = lead === "" ? "" : String("XYZ".indexOf(lead));

  return DNI_LETTERS[Number(`${prefix}${digits}`) % 23] === check;
};

const isYearRange = (value: string) => /^(?:19|20)\d{2}-(?:19|20)\d{2}$/v.test(value);

const startsWithAYear = (value: string) => /^(?:19|20)\d{2}[\s\-]/v.test(value);

const MONTH_NAMES = {
  en: "january|february|march|april|may|june|july|august|september|october|november|december",
  es: "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|setiembre|octubre|noviembre|diciembre",
  pt: "janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro",
} satisfies Record<DocumentLanguage, string>;

const MONTHS = Object.values(MONTH_NAMES).join("|");

const WRITTEN_DATE = new RegExp(
  `\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:de\\s+)?(?:${MONTHS})\\b(?:\\s+(?:de\\s+)?(?:19|20)\\d{2})?`,
  "giv",
);

const MONTH_FIRST_DATE = new RegExp(
  `\\b(?:${MONTHS})\\s+\\d{1,2}(?:st|nd|rd|th)?\\b(?:,?\\s+(?:19|20)\\d{2})?`,
  "giv",
);

const STREET_OPENERS =
  String.raw`R\.|Rua|Av\.|Avda\.?|Avenida|Alameda|Al\.|Travessa|Trav\.|Pra[cç]a|Rodovia|` +
  String.raw`Estrada|Calle|Carrera|Paseo|Plaza`;

/* Portuguese and Spanish write the street word first and the number last, so the pair brackets
   the name between them. English puts the number first and the type last, which this does not
   read; those addresses reach the review list through the model alone. */
const STREET_ADDRESS = new RegExp(
  String.raw`\b(?:${STREET_OPENERS})\s+\p{Letter}[\p{Letter}\p{Number}\s.'\-]{2,44}?,?\s*(?:n[º°.]?\s*)?\d{1,5}\b`,
  "giv",
);

const PATTERNS: ReadonlyArray<Pattern> = [
  {
    label: "private_email",
    matcher: /[\p{Letter}\p{Number}._%+\-]+(?:@[\p{Letter}\p{Number}.\-]+\.\p{Letter}{2,})?/giv,
    verify: (value) => value.includes("@"),
  },
  {
    label: "account_number",
    matcher: /\b\d{3}\.\d{3}\.\d{3}-\d{2}\b|\b\d{11}\b/gv,
    verify: isCpf,
  },
  {
    label: "account_number",
    matcher: /\b\d{2}\.\d{3}\.\d{3}\/\d{4}-\d{2}\b|\b\d{14}\b/gv,
    verify: isCnpj,
  },
  {
    label: "account_number",
    matcher: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/gv,
    registered: registeredIban,
    trimmedTo: (value) => value.replaceAll(" ", "").length >= SHORTEST_IBAN,
    verify: isIban,
  },
  {
    label: "account_number",
    matcher: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}/gv,
    registered: registeredIban,
    trimmedTo: () => false,
    verify: isIban,
  },
  {
    label: "account_number",
    matcher: /\b[XYZ]?\d{7,8}[\-\s]?[A-Z]\b/gv,
    verify: isSpanishId,
  },
  {
    label: "account_number",
    matcher: /\b(?:\d[ \-]?){12,18}\d\b/gv,
    trimmedTo: isUsualCard,
    verify: luhn,
  },
  {
    label: "account_number",
    matcher: /\bRG[.:]?\s?(?<value>\d{1,2}\.?\d{3}\.?\d{3}-?[\dX])\b/dgv,
  },
  {
    label: "account_number",
    matcher: /\b(?:CNH|[Rr]egistro)[.:]?\s?(?<value>\d{9,11})\b/dgv,
  },
  {
    label: "private_address",
    matcher: /\bCEP[.:]?\s?(?<value>\d{5}-?\d{3})\b/dgv,
  },
  { label: "private_address", matcher: STREET_ADDRESS },
  {
    label: "private_date",
    matcher: /\b(?:0?[1-9]|[12]\d|3[01])\/(?:0?[1-9]|1[0-2])\/(?:19|20)\d{2}\b/gv,
  },
  { label: "private_date", matcher: WRITTEN_DATE },
  { label: "private_date", matcher: MONTH_FIRST_DATE },
  {
    label: "private_phone",
    matcher:
      /\+\d{1,3}[\s\-]?\(?\d{2,4}\)?[\s\-]?\d{3,5}[\s\-]?\d{3,5}|\(\d{2,4}\)\s?\d{3,5}[\s\-]\d{3,5}|\b\d{3,4}-\d{4}\b/gv,
    verify: (value) => !isYearRange(value) && !startsWithAYear(value),
  },
  {
    label: "private_phone",
    matcher: /\b\d{3}-\d{3}-\d{4}\b|\b\d{2}\s9?\d{4}-\d{4}\b|\b9\d{4}-\d{4}\b/gv,
    verify: (value) => !startsWithAYear(value),
  },
];

/* A greedy match runs on into whatever follows the number, "BIC" after an IBAN or an expiry after
   a card, and the whole then fails its arithmetic. Dropping one trailing group at a time finds the
   number that was there. A shorter run is one more chance for a random number to pass, so only a
   shape the pattern names is taken on the second try. */
const shorterThan = (
  whole: string,
  trimmedTo: (value: string) => boolean,
  verify: (value: string) => boolean,
) => {
  for (let cut = whole.lastIndexOf(" "); cut > 0; cut = whole.lastIndexOf(" ", cut - 1)) {
    const candidate = whole.slice(0, cut).trimEnd();

    if (trimmedTo(candidate) && verify(candidate)) {
      return candidate;
    }
  }

  return undefined;
};

const verifiedEnd = (
  text: string,
  start: number,
  end: number,
  { registered, trimmedTo, verify }: Pattern,
): number | undefined => {
  const whole = text.slice(start, end);

  if (verify === undefined || verify(whole)) {
    return end;
  }

  if (trimmedTo === undefined) {
    return undefined;
  }

  const exact = registered?.(whole);
  const kept = exact !== undefined && verify(exact) ? exact : shorterThan(whole, trimmedTo, verify);

  return kept === undefined ? undefined : start + kept.length;
};

const spansOf = (text: string, pattern: Pattern): Array<Span> => {
  const found: Array<Span> = [];
  const { matcher } = pattern;

  matcher.lastIndex = 0;

  for (let match = matcher.exec(text); match !== null; match = matcher.exec(text)) {
    const [start, matched] = match.indices?.groups?.value ?? [
      match.index,
      match.index + match[0].length,
    ];

    const end = verifiedEnd(text, start, matched, pattern);

    if (end !== undefined) {
      found.push({ end, label: pattern.label, score: 1, start });

      // What a trim let go of may be the start of the next number.
      if (end < matched) {
        matcher.lastIndex = end;
      }
    }
  }

  return found;
};

const patternSpans = (text: string): Array<Span> =>
  absorbNested(PATTERNS.flatMap((pattern) => spansOf(text, pattern))).toSorted(
    (left, right) => left.start - right.start,
  );

export { isCnpj, isCpf, isIban, luhn, patternSpans };
