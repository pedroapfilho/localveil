import { describe, expect, it } from "vitest";

import { MIN_IMAGE_PIXELS, paintsReadableImage } from "./page-images";

const OPS = {
  paintImageMaskXObject: 83,
  paintImageXObject: 85,
  paintImageXObjectRepeat: 88,
  paintInlineImageXObject: 86,
};

const TEXT = 44;

const painting = (...ops: Array<[fn: number, args: unknown]>) =>
  paintsReadableImage(
    { argsArray: ops.map(([, args]) => args), fnArray: ops.map(([fn]) => fn) },
    OPS,
  );

describe("paintsReadableImage", () => {
  it("is false for a page that paints no picture", () => {
    expect(painting([TEXT, ["Ana Lima"]])).toBe(false);
  });

  it("adds up a picture stored in strips", () => {
    expect(
      painting(
        [OPS.paintImageXObject, ["strip", MIN_IMAGE_PIXELS / 2, 1]],
        [OPS.paintImageXObject, ["strip", MIN_IMAGE_PIXELS / 2, 1]],
      ),
    ).toBe(true);
  });

  it("is true for a repeated picture, whose size it is not told", () => {
    expect(painting([OPS.paintImageXObjectRepeat, ["img", 1, 1, [0, 0]]])).toBe(true);
  });

  it("is true for a picture large enough to hold a scanned card", () => {
    expect(painting([OPS.paintImageXObject, ["img_p0_1", 1600, 500]])).toBe(true);
  });

  it("is false for a logo", () => {
    expect(painting([OPS.paintImageXObject, ["img_p0_1", 60, 40]])).toBe(false);
  });

  it("draws the line at the pixel count it names", () => {
    expect(painting([OPS.paintImageXObject, ["img", MIN_IMAGE_PIXELS, 1]])).toBe(true);
    expect(painting([OPS.paintImageXObject, ["img", MIN_IMAGE_PIXELS - 1, 1]])).toBe(false);
  });

  it("reads the size an inline image or a stencil mask carries on itself", () => {
    expect(painting([OPS.paintInlineImageXObject, [{ height: 800, width: 600 }]])).toBe(true);
    expect(painting([OPS.paintImageMaskXObject, [{ height: 800, width: 600 }]])).toBe(true);
  });

  it("finds the one large picture among small ones", () => {
    expect(
      painting(
        [OPS.paintImageXObject, ["logo", 60, 40]],
        [TEXT, ["Ana Lima"]],
        [OPS.paintImageXObject, ["scan", 1600, 500]],
      ),
    ).toBe(true);
  });

  it("is false for an operator whose arguments it cannot read", () => {
    expect(painting([OPS.paintImageXObject, undefined])).toBe(false);
    expect(painting([OPS.paintImageXObject, ["img"]])).toBe(false);
  });
});
