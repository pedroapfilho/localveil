type ImageOps = {
  paintImageMaskXObject: number;
  paintImageXObject: number;
  paintInlineImageXObject: number;
};

type OperatorList = { argsArray: ReadonlyArray<unknown>; fnArray: ReadonlyArray<number> };

const MIN_IMAGE_PIXELS = 10_000;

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

/* Pictures adding up to this much can hold a line of readable text, a scanned card or a
   screenshot, that the page's own text layer knows nothing about. They are added up because a scan
   is often stored in strips. */
const paintsReadableImage = ({ argsArray, fnArray }: OperatorList, ops: ImageOps) => {
  const sized = new Set([
    ops.paintImageMaskXObject,
    ops.paintImageXObject,
    ops.paintInlineImageXObject,
  ]);

  const pixels = fnArray.reduce(
    (total, fn, at) => total + (sized.has(fn) ? pixelsOf(argsArray[at]) : 0),
    0,
  );

  return pixels >= MIN_IMAGE_PIXELS;
};

export { MIN_IMAGE_PIXELS, paintsReadableImage };

export type { ImageOps };
