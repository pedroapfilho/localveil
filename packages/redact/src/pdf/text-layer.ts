import type { Bbox, WordInput } from "../pipeline/types";

type Point = readonly [x: number, y: number];

type Matrix = readonly [number, number, number, number, number, number];

type LayerItem = {
  fontName?: unknown;
  height: number;
  str: string;
  transform: ReadonlyArray<unknown>;
  width: number;
};

type LayerStyle = { ascent: number; descent: number; fontFamily: string };

type Layer = {
  items: ReadonlyArray<unknown>;
  styles: Readonly<Record<string, LayerStyle>>;
  viewport: { transform?: ReadonlyArray<number> };
};

type MeasureText = (text: string, fontFamily: string) => number;

/* `frame` is the same box in the run's own axes, where its text reads left to right whatever way
   the page or the run is turned. Reading order is worked out there; paint uses `bbox`. */
type LayerWord = WordInput & { frame: Bbox; heading: number };

type Order = (words: ReadonlyArray<WordInput>) => Array<WordInput>;

const UNSTYLED: LayerStyle = { ascent: 1, descent: 0, fontFamily: "sans-serif" };

const BLEED = 0.5;

const GRAPHEMES = new Intl.Segmenter(undefined, { granularity: "grapheme" });

const countGraphemes = (value: string) => [...GRAPHEMES.segment(value)].length;

const isSized = (value: unknown): value is { height: number; width: number } =>
  typeof value === "object" &&
  value !== null &&
  "width" in value &&
  typeof value.width === "number" &&
  "height" in value &&
  typeof value.height === "number";

const isLayerItem = (value: unknown): value is LayerItem =>
  isSized(value) &&
  "str" in value &&
  typeof value.str === "string" &&
  "transform" in value &&
  Array.isArray(value.transform);

const toMatrix = (values: ReadonlyArray<unknown>): Matrix | undefined => {
  const [a, b, c, d, e, f] = values;

  return typeof a === "number" &&
    typeof b === "number" &&
    typeof c === "number" &&
    typeof d === "number" &&
    typeof e === "number" &&
    typeof f === "number"
    ? [a, b, c, d, e, f]
    : undefined;
};

const compose = (outer: Matrix, inner: Matrix): Matrix => [
  outer[0] * inner[0] + outer[2] * inner[1],
  outer[1] * inner[0] + outer[3] * inner[1],
  outer[0] * inner[2] + outer[2] * inner[3],
  outer[1] * inner[2] + outer[3] * inner[3],
  outer[0] * inner[4] + outer[2] * inner[5] + outer[4],
  outer[1] * inner[4] + outer[3] * inner[5] + outer[5],
];

type Setting = { measure: MeasureText; pageScale: number; style: LayerStyle };

const directionOf = (x: number, y: number, fallback: Point): Point => {
  const length = Math.hypot(x, y);

  return length === 0 ? fallback : [x / length, y / length];
};

/* A run only reports its total width, so each word is placed by how much of the run's measured width
   the text before it takes, the way pdf.js lays out its own text layer. Spacing by character count
   drifts with a proportional font and leaves letters past the box. */
const wordsIn = (
  item: LayerItem,
  placed: Matrix,
  { measure, pageScale, style }: Setting,
): Array<LayerWord> => {
  const glyphs = countGraphemes(item.str);

  if (glyphs === 0 || item.str.trim().length === 0) {
    return [];
  }

  const height = Math.hypot(placed[2], placed[3]) || item.height * pageScale;
  const width = item.width * pageScale;
  const per = width / glyphs;
  const measured = measure(item.str, style.fontFamily);

  const offsetOf = (graphemes: number, text: string) =>
    measured > 0 ? (measure(text, style.fontFamily) / measured) * width : graphemes * per;

  const along = directionOf(placed[0], placed[1], [1, 0]);
  const up = directionOf(placed[2], placed[3], [0, -1]);

  const cornerAt = (advance: number, rise: number): Point => [
    placed[4] + along[0] * advance + up[0] * height * rise,
    placed[5] + along[1] * advance + up[1] * height * rise,
  ];

  const boxOf = (from: number, to: number): Bbox => {
    const corners = [
      cornerAt(from, style.ascent),
      cornerAt(from, style.descent),
      cornerAt(to, style.ascent),
      cornerAt(to, style.descent),
    ];

    const xs = corners.map(([x]) => x);
    const ys = corners.map(([, y]) => y);

    return {
      x0: Math.min(...xs),
      x1: Math.max(...xs),
      y0: Math.min(...ys),
      y1: Math.max(...ys),
    };
  };

  const heading = Math.round((Math.atan2(along[1], along[0]) * 180) / Math.PI);
  const startAlong = placed[4] * along[0] + placed[5] * along[1];
  const startDown = -(placed[4] * up[0] + placed[5] * up[1]);

  const frameOf = (from: number, to: number): Bbox => ({
    x0: startAlong + from,
    x1: startAlong + to,
    y0: startDown - height * style.ascent,
    y1: startDown - height * style.descent,
  });

  const words: Array<LayerWord> = [];
  let at = 0;
  let before = "";

  for (const piece of item.str.split(/(?<gap>\s+)/v)) {
    const length = countGraphemes(piece);

    if (piece.trim().length > 0) {
      const from = offsetOf(at, before) - per * BLEED;
      const to = offsetOf(at + length, before + piece) + per * BLEED;

      words.push({ bbox: boxOf(from, to), frame: frameOf(from, to), heading, text: piece });
    }

    at += length;
    before += piece;
  }

  return words;
};

const textLayerWords = (
  { items, styles, viewport }: Layer,
  measure: MeasureText,
): Array<LayerWord> => {
  const page = viewport.transform === undefined ? undefined : toMatrix(viewport.transform);

  if (page === undefined) {
    return [];
  }

  const pageScale = Math.hypot(page[0], page[1]);

  return items.flatMap((item) => {
    if (!isLayerItem(item)) {
      return [];
    }

    const own = toMatrix(item.transform);

    const style = typeof item.fontName === "string" ? styles[item.fontName] : undefined;

    return own === undefined
      ? []
      : wordsIn(item, compose(page, own), { measure, pageScale, style: style ?? UNSTYLED });
  });
};

const orderedIn = (words: ReadonlyArray<LayerWord>, order: Order): Array<WordInput> => {
  const placedBy = new Map<WordInput, WordInput>(
    words.map(({ bbox, frame, text }) => [
      { bbox: frame, text },
      { bbox, text },
    ]),
  );

  return order([...placedBy.keys()]).flatMap((framed) => placedBy.get(framed) ?? []);
};

/* Frames turned different ways share no axes, so a slanted watermark is never sorted in among the
   body it lies across: each heading is read on its own, the one with the most words first. */
const inFrameOrder = (words: ReadonlyArray<LayerWord>, order: Order): Array<WordInput> =>
  [...Map.groupBy(words, (word) => word.heading).values()]
    .toSorted((left, right) => right.length - left.length)
    .flatMap((group) => orderedIn(group, order));

export { inFrameOrder, textLayerWords };

export type { MeasureText };
