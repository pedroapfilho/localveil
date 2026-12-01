import type { PageSurface } from "../page/page-surface";
import { surfaceOf } from "../page/page-surface";
import type { Bbox, WordInput } from "../pipeline/types";

type AnnotationSurface = PageSurface & { aside: true; drawn: boolean };

type AnnotationViewport = { convertToViewportPoint: (x: number, y: number) => Array<unknown> };

const stringsOf = (value: unknown): Array<string> => {
  if (typeof value === "string") {
    return [value];
  }

  return Array.isArray(value) ? value.flatMap(stringsOf) : [];
};

const strOf = (value: unknown): Array<string> =>
  typeof value === "object" && value !== null && "str" in value ? stringsOf(value.str) : [];

const optionOf = (option: unknown): Array<string> =>
  typeof option === "object" && option !== null
    ? [
        ...("displayValue" in option ? stringsOf(option.displayValue) : []),
        ...("exportValue" in option ? stringsOf(option.exportValue) : []),
      ]
    : [];

const optionsOf = (value: unknown): Array<string> =>
  Array.isArray(value) ? value.flatMap(optionOf) : [];

/* Where pdf.js keeps what an annotation says: a comment's body and its author, a field's value,
   its default, the text it is drawn with and the options it offers, and the address a link opens. */
const SAID_IN = new Map<string, (value: unknown) => Array<string>>([
  ["alternativeText", stringsOf],
  ["contentsObj", strOf],
  ["defaultFieldValue", stringsOf],
  ["fieldValue", stringsOf],
  ["options", optionsOf],
  ["textContent", stringsOf],
  ["titleObj", strOf],
  ["url", stringsOf],
]);

const subtypeOf = (annotation: unknown) =>
  typeof annotation === "object" && annotation !== null && "subtype" in annotation
    ? annotation.subtype
    : undefined;

/* pdf.js repeats a comment's text on its popup, whose rectangle is where the popup would open, not
   where anything is drawn. */
const textsOf = (annotation: unknown): Array<string> => {
  if (typeof annotation !== "object" || annotation === null || subtypeOf(annotation) === "Popup") {
    return [];
  }

  const fields: Array<[string, unknown]> = Object.entries(annotation);

  return fields.flatMap(([key, value]) => SAID_IN.get(key)?.(value) ?? []);
};

const numberAt = (values: ReadonlyArray<unknown>, index: number) => {
  const value = values[index];

  return typeof value === "number" ? value : Number.NaN;
};

const boxOf = (annotation: unknown, viewport: AnnotationViewport): Bbox | undefined => {
  if (
    typeof annotation !== "object" ||
    annotation === null ||
    !("rect" in annotation) ||
    !Array.isArray(annotation.rect)
  ) {
    return undefined;
  }

  const rect: ReadonlyArray<unknown> = annotation.rect;
  const from = viewport.convertToViewportPoint(numberAt(rect, 0), numberAt(rect, 1));
  const to = viewport.convertToViewportPoint(numberAt(rect, 2), numberAt(rect, 3));
  const xs = [numberAt(from, 0), numberAt(to, 0)];
  const ys = [numberAt(from, 1), numberAt(to, 1)];

  return [...xs, ...ys].every(Number.isFinite)
    ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
    : undefined;
};

/* Every word of an annotation carries the annotation's whole rectangle, so one detected word covers
   all of it: a form field is painted out entire, not letter by letter from a guess at its layout. */
const wordsOf = (annotation: unknown, viewport: AnnotationViewport): Array<WordInput> => {
  const bbox = boxOf(annotation, viewport);

  if (bbox === undefined) {
    return [];
  }

  // A field's value and the text it is drawn with are usually the same words, said twice.
  return [...new Set(textsOf(annotation))].flatMap((text) =>
    text.split(/\s+/v).flatMap((word) => (word.length === 0 ? [] : [{ bbox, text: word }])),
  );
};

const hasAppearance = (annotation: unknown) =>
  typeof annotation === "object" &&
  annotation !== null &&
  "hasAppearance" in annotation &&
  annotation.hasAppearance === true;

/* A popup draws nothing and a link usually draws nothing, so a page that carries only those still
   looks the same once its annotations are off it and can be copied. Anything else, a stamp or a
   filled field, is part of what the page shows. */
const isDrawn = (annotation: unknown) => {
  const subtype = subtypeOf(annotation);

  return subtype === "Link" ? hasAppearance(annotation) : subtype !== "Popup";
};

const annotationSurface = (
  annotations: ReadonlyArray<unknown>,
  viewport: AnnotationViewport,
): AnnotationSurface | undefined => {
  const words = annotations.flatMap((annotation) => wordsOf(annotation, viewport));
  const drawn = annotations.some(isDrawn);

  return drawn || words.length > 0 ? { ...surfaceOf(words), aside: true, drawn } : undefined;
};

const drawsAnnotations = (reading: PageSurface) => "drawn" in reading && reading.drawn === true;

export { annotationSurface, drawsAnnotations };
