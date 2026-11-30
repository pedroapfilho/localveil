type ImageOps = {
  paintImageMaskXObject: number;
  paintImageXObject: number;
  paintImageXObjectRepeat: number;
  paintInlineImageXObject: number;
};

type OperatorList = { argsArray: ReadonlyArray<unknown>; fnArray: ReadonlyArray<number> };

const MIN_IMAGE_PIXELS = 40_000;

const sizeIn = (value: unknown) =>
  typeof value === "object" &&
  value !== null &&
  "width" in value &&
  typeof value.width === "number" &&
  "height" in value &&
  typeof value.height === "number"
    ? value.width * value.height
    : 0;

/* pdf.js passes a decoded image as an id followed by its width and height, and an inline image or a
   stencil mask as one object that carries both. */
const pixelsOf = (args: unknown) => {
  if (!Array.isArray(args)) {
    return 0;
  }

  const values: ReadonlyArray<unknown> = args;
  const [first, width, height] = values;

  return typeof width === "number" && typeof height === "number" ? width * height : sizeIn(first);
};

/* A picture this large can hold a line of readable text, a scanned card or a screenshot, that the
   page's own text layer knows nothing about. A logo or a rule is smaller and not worth a second
   reading of the page. */
const paintsReadableImage = ({ argsArray, fnArray }: OperatorList, ops: ImageOps) => {
  const painters = new Set([
    ops.paintImageMaskXObject,
    ops.paintImageXObject,
    ops.paintImageXObjectRepeat,
    ops.paintInlineImageXObject,
  ]);

  return fnArray.some((fn, at) => painters.has(fn) && pixelsOf(argsArray[at]) >= MIN_IMAGE_PIXELS);
};

export { MIN_IMAGE_PIXELS, paintsReadableImage };

export type { ImageOps };
