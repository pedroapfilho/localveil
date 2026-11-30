import type { PageSurface } from "../page/page-surface";
import { surfaceOf } from "../page/page-surface";
import type { Bbox, WordInput } from "../pipeline/types";

type AnnotationSurface = PageSurface & { annotations: true };

type AnnotationViewport = { convertToViewportPoint: (x: number, y: number) => Array<unknown> };

const stringsOf = (value: unknown): Array<string> => {
  if (typeof value === "string") {
    return [value];
  }

  return Array.isArray(value) ? value.flatMap(stringsOf) : [];
};

const strOf = (value: unknown): Array<string> =>
  typeof value === "object" && value !== null && "str" in value ? stringsOf(value.str) : [];

/* What an annotation says lives outside the page's text: a comment's body and its author, the value
   typed into a form field, the address a link opens. */
const textsOf = (annotation: unknown): Array<string> => {
  if (typeof annotation !== "object" || annotation === null) {
    return [];
  }

  return [
    ...("contentsObj" in annotation ? strOf(annotation.contentsObj) : []),
    ...("titleObj" in annotation ? strOf(annotation.titleObj) : []),
    ...("fieldValue" in annotation ? stringsOf(annotation.fieldValue) : []),
    ...("url" in annotation ? stringsOf(annotation.url) : []),
  ];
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

  return textsOf(annotation).flatMap((text) =>
    text.split(/\s+/v).flatMap((word) => (word.length === 0 ? [] : [{ bbox, text: word }])),
  );
};

const annotationSurface = (
  annotations: ReadonlyArray<unknown>,
  viewport: AnnotationViewport,
): AnnotationSurface | undefined =>
  annotations.length === 0
    ? undefined
    : {
        ...surfaceOf(annotations.flatMap((annotation) => wordsOf(annotation, viewport))),
        annotations: true,
      };

const isAnnotationSurface = (reading: PageSurface) =>
  "annotations" in reading && reading.annotations === true;

export { annotationSurface, isAnnotationSurface };
