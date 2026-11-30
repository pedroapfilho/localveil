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

/* `bbox` is where the word is painted. `line` is where it sits along its own run, kept with the
   way the run heads so reading order can be worked out on axes the text reads left to right along,
   whatever way it is turned. */
type Line = { bottom: number; from: number; origin: Point; to: number; top: number };

type LayerWord = WordInput & { heading: number; line: Line };

type Order = (words: ReadonlyArray<WordInput>) => Array<WordInput>;

const UNSTYLED: LayerStyle = { ascent: 1, descent: 0, fontFamily: "sans-serif" };

const BLEED = 0.5;

const SAME_HEADING = 40;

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

const boundsOf = (points: ReadonlyArray<Point>): Bbox => {
  const xs = points.map(([x]) => x);
  const ys = points.map(([, y]) => y);

  return { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
};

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

  const cornersOf = (from: number, to: number): Array<Point> => [
    cornerAt(from, style.ascent),
    cornerAt(from, style.descent),
    cornerAt(to, style.ascent),
    cornerAt(to, style.descent),
  ];

  const heading = (Math.atan2(along[1], along[0]) * 180) / Math.PI;

  const line = {
    bottom: height * style.descent,
    origin: [placed[4], placed[5]] satisfies Point,
    top: height * style.ascent,
  };

  const words: Array<LayerWord> = [];
  let at = 0;
  let before = "";

  for (const piece of item.str.split(/(?<gap>\s+)/v)) {
    const length = countGraphemes(piece);

    if (piece.trim().length > 0) {
      const from = offsetOf(at, before) - per * BLEED;
      const to = offsetOf(at + length, before + piece) + per * BLEED;

      words.push({
        bbox: boundsOf(cornersOf(from, to)),
        heading,
        line: { ...line, from, to },
        text: piece,
      });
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

/* Every word of a group is laid along the group's axis from where its run starts, as if the run
   lay exactly along it. A word tilted a few degrees off its neighbours then keeps its place in
   their line, where its own leaning box would drop it onto the line above or below. */
const orderedOn = (
  words: ReadonlyArray<LayerWord>,
  heading: number,
  order: Order,
): Array<WordInput> => {
  const turn = (heading * Math.PI) / 180;
  const across: Point = [Math.cos(turn), Math.sin(turn)];
  const down: Point = [-Math.sin(turn), Math.cos(turn)];

  const placedBy = new Map<WordInput, WordInput>(
    words.map(({ bbox, line, text }) => {
      const along = line.origin[0] * across[0] + line.origin[1] * across[1];
      const below = line.origin[0] * down[0] + line.origin[1] * down[1];

      return [
        {
          bbox: {
            x0: along + line.from,
            x1: along + line.to,
            y0: below - line.top,
            y1: below - line.bottom,
          },
          text,
        },
        { bbox, text },
      ];
    }),
  );

  return order([...placedBy.keys()]).flatMap((placed) => placedBy.get(placed) ?? []);
};

/* Headings run round a circle, so the widest empty stretch of it is the one place no group of
   like-headed words can straddle. Counting on from its far side puts 179 and -179 degrees side by
   side. */
const unwound = (words: ReadonlyArray<LayerWord>): Array<LayerWord> => {
  const sorted = words.toSorted((left, right) => left.heading - right.heading);
  let start = 0;
  let widest = 0;

  for (const [at, word] of sorted.entries()) {
    const previous = sorted.at(at - 1);
    const gap = previous === undefined ? 0 : (word.heading - previous.heading + 360) % 360;

    if (gap > widest) {
      widest = gap;
      start = at;
    }
  }

  return [...sorted.slice(start), ...sorted.slice(0, start)];
};

const offUpright = (heading: number) => {
  const turn = ((heading % 90) + 90) % 90;

  return Math.min(turn, 90 - turn);
};

const NEARLY_SQUARE = 10;

const squarest = (group: ReadonlyArray<LayerWord>) =>
  group.reduce(
    (best, word) => (offUpright(word.heading) < offUpright(best) ? word.heading : best),
    group[0]?.heading ?? 0,
  );

/* A group's axis is the way most of its nearly square words head: the body of the page, whichever
   way up it is, and not a stamp up its side or a slanted block that happens to outnumber it. A
   group with nothing square in it, a watermark, is read along its own slant. */
const axisOf = (group: ReadonlyArray<LayerWord>) => {
  const square = group.filter((word) => offUpright(word.heading) <= NEARLY_SQUARE);

  const [body = []] = [
    ...Map.groupBy(square, (word) => ((Math.round(word.heading / 90) % 4) + 4) % 4).values(),
  ].toSorted((left, right) => right.length - left.length);

  const inOrder = body.toSorted((left, right) => left.heading - right.heading);

  return inOrder[Math.floor(inOrder.length / 2)]?.heading ?? squarest(group);
};

/* Words are read together while each heads within forty degrees of the one before it, measured
   neighbour to neighbour so no fixed line can fall between two words of one name. Only text turned
   well away from the rest, a watermark across the page or a caption up its side, is read apart,
   after the body it lies across. */
const inFrameOrder = (words: ReadonlyArray<LayerWord>, order: Order): Array<WordInput> => {
  const groups: Array<Array<LayerWord>> = [];

  for (const word of unwound(words)) {
    const group = groups.at(-1);
    const previous = group?.at(-1);

    if (
      group === undefined ||
      previous === undefined ||
      (word.heading - previous.heading + 360) % 360 > SAME_HEADING
    ) {
      groups.push([word]);
    } else {
      group.push(word);
    }
  }

  return groups
    .toSorted((left, right) => right.length - left.length)
    .flatMap((group) => orderedOn(group, axisOf(group), order));
};

export { inFrameOrder, textLayerWords };

export type { MeasureText };
