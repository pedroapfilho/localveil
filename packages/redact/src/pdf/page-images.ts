type ImageOps = {
  paintImageMaskXObject: number;
  paintImageXObject: number;
  paintImageXObjectRepeat: number;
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
   is often stored in strips. A repeated picture reports where it is drawn, not how big it is, so
   it counts as enough on its own. */
const paintsReadableImage = ({ argsArray, fnArray }: OperatorList, ops: ImageOps) => {
  const sized = new Set([
    ops.paintImageMaskXObject,
    ops.paintImageXObject,
    ops.paintInlineImageXObject,
  ]);

  let pixels = 0;

  for (const [at, fn] of fnArray.entries()) {
    if (fn === ops.paintImageXObjectRepeat) {
      return true;
    }

    pixels += sized.has(fn) ? pixelsOf(argsArray[at]) : 0;
  }

  return pixels >= MIN_IMAGE_PIXELS;
};

export { MIN_IMAGE_PIXELS, paintsReadableImage };

export type { ImageOps };
