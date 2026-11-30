import { describe, expect, it } from "vitest";

import { annotationSurface, drawsAnnotations } from "./annotations";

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

  it("reads every option a list offers, chosen or not", () => {
    const read = surface({
      fieldValue: "Approved",
      options: [
        { displayValue: "Approved", exportValue: "1" },
        { displayValue: "Ana Lima", exportValue: "2" },
      ],
      rect: [10, 20, 30, 40],
    });

    expect(read?.text).toContain("Ana Lima");
  });

  it("reads a value once when the field is drawn with the same words", () => {
    expect(
      surface({ fieldValue: "Ana Lima", rect: [10, 20, 30, 40], textContent: ["Ana Lima"] })?.text,
    ).toBe("Ana Lima");
  });

  it("reads the text a field is drawn with when that differs from its value", () => {
    expect(
      surface({ fieldValue: "2", rect: [10, 20, 30, 40], textContent: ["Ana Lima"] })?.text,
    ).toBe("2 Ana Lima");
  });

  it("does not read a popup, which only repeats its comment somewhere nothing is drawn", () => {
    const read = surface(
      { contentsObj: { str: "call Ana" }, rect: [10, 20, 30, 40], subtype: "Text" },
      { contentsObj: { str: "call Ana" }, rect: [200, 20, 300, 90], subtype: "Popup" },
    );

    expect(read?.text).toBe("call Ana");
  });

  it("is nothing for a page whose only annotations are links that say nothing", () => {
    expect(surface({ rect: [10, 20, 30, 40], subtype: "Link" })).toBeUndefined();
  });

  it("holds back a page whose link is drawn with an appearance of its own", () => {
    const read = surface({ hasAppearance: true, rect: [10, 20, 30, 40], subtype: "Link" });

    expect(read === undefined ? false : drawsAnnotations(read)).toBe(true);
  });

  it("reads where a link goes without holding its page back from being copied", () => {
    const read = surface({
      rect: [10, 20, 30, 40],
      subtype: "Link",
      url: "mailto:ana@example.com",
    });

    expect(read?.text).toBe("mailto:ana@example.com");
    expect(read === undefined ? true : drawsAnnotations(read)).toBe(false);
  });

  it("still marks a page whose annotations say nothing, so it is never copied", () => {
    const read = surface({ rect: [10, 20, 30, 40], subtype: "Square" });

    expect(read?.text).toBe("");
    expect(read === undefined ? false : drawsAnnotations(read)).toBe(true);
  });

  it("skips an annotation with no rectangle to paint", () => {
    expect(surface({ fieldValue: "Ana Lima" })?.words).toEqual([]);
  });

  it("skips what is not an annotation at all", () => {
    expect(surface(undefined, "note", 7)?.words).toEqual([]);
  });
});

describe("drawsAnnotations", () => {
  it("is false for a reading of the page itself", () => {
    expect(drawsAnnotations({ text: "Ana", words: [] })).toBe(false);
  });
});
