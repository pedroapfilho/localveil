import { describe, expect, it } from "vitest";

import { annotationSurface, isAnnotationSurface } from "./annotations";

const VIEWPORT = { convertToViewportPoint: (x: number, y: number) => [x * 2, 400 - y * 2] };

const surface = (...annotations: Array<unknown>) => annotationSurface(annotations, VIEWPORT);

describe("annotationSurface", () => {
  it("is nothing for a page with no annotations", () => {
    expect(surface()).toBeUndefined();
  });

  it("reads the value typed into a form field", () => {
    expect(surface({ fieldValue: "Ana Lima", rect: [10, 20, 110, 40] })?.text).toBe("Ana Lima");
  });

  it("reads a comment's body and its author", () => {
    const read = surface({
      contentsObj: { str: "call her back" },
      rect: [10, 20, 30, 40],
      titleObj: { str: "Rui Costa" },
    });

    expect(read?.text).toBe("call her back Rui Costa");
  });

  it("reads the address a link opens", () => {
    expect(surface({ rect: [10, 20, 30, 40], url: "mailto:ana@example.com" })?.text).toBe(
      "mailto:ana@example.com",
    );
  });

  it("reads every value of a field that holds several", () => {
    expect(surface({ fieldValue: ["Ana", "Rui"], rect: [10, 20, 30, 40] })?.text).toBe("Ana Rui");
  });

  it("gives every word the annotation's whole rectangle, turned into canvas pixels", () => {
    const read = surface({ fieldValue: "Ana Lima", rect: [10, 20, 110, 40] });

    expect(read?.words.map((word) => word.bbox)).toEqual([
      { x0: 20, x1: 220, y0: 320, y1: 360 },
      { x0: 20, x1: 220, y0: 320, y1: 360 },
    ]);
  });

  it("still marks a page whose annotations say nothing, so it is never copied", () => {
    const read = surface({ rect: [10, 20, 30, 40], subtype: "Square" });

    expect(read?.text).toBe("");
    expect(read === undefined ? false : isAnnotationSurface(read)).toBe(true);
  });

  it("skips an annotation with no rectangle to paint", () => {
    expect(surface({ fieldValue: "Ana Lima" })?.words).toEqual([]);
  });

  it("skips what is not an annotation at all", () => {
    expect(surface(undefined, "note", 7)?.words).toEqual([]);
  });
});

describe("isAnnotationSurface", () => {
  it("is false for a reading of the page itself", () => {
    expect(isAnnotationSurface({ text: "Ana", words: [] })).toBe(false);
  });
});
