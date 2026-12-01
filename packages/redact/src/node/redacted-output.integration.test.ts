import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import type { Detect } from "@repo/redact-core";
import type { PDFFont, PDFPage } from "pdf-lib";
import {
  decodePDFRawStream,
  degrees,
  PDFDocument,
  PDFName,
  PDFRawStream,
  PDFString,
  rgb,
  StandardFonts,
} from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { documentOptions } from "../pdf/index";

import { installCanvas } from "./canvas";
import { redactPath } from "./redact-path";

const NAME = "Maria Souza";

const SURNAME = "Souza";

const SCALE = 2;

const DARK = 60;

const SIZE = 11;

/* A recogniser's box hugs the letters it read, so a row of pixels at a letter's edge can stay light.
   An uncovered word leaves most of its box light. */
const EDGE_SHARE = 0.1;

const FILLER = [
  "This agreement is made between the parties named below on the date shown.",
  "Each party accepts the terms and will keep a signed copy for its records.",
];

type Draw = (sheet: PDFPage, font: PDFFont) => void;

type Pixels = { data: Uint8ClampedArray; height: number; width: number };

type Box = { x0: number; x1: number; y0: number; y1: number };

const tagging: Detect = (text) => {
  const spans = [];

  for (let start = text.indexOf(NAME); start !== -1; start = text.indexOf(NAME, start + 1)) {
    spans.push({ end: start + NAME.length, label: "private_person" as const, score: 0.9, start });
  }

  return Promise.resolve(spans);
};

const taggingSurname: Detect = (text) => {
  const start = text.indexOf(SURNAME);

  return Promise.resolve(
    start === -1
      ? []
      : [{ end: start + SURNAME.length, label: "private_person" as const, score: 0.9, start }],
  );
};

const filler: Draw = (sheet, font) => {
  for (const [index, line] of FILLER.entries()) {
    sheet.drawText(line, { font, size: SIZE, x: 72, y: 700 - index * 20 });
  }
};

const named: Draw = (sheet, font) => {
  filler(sheet, font);
  sheet.drawText(NAME, { font, size: SIZE, x: 200, y: 400 });
};

const turned =
  (pageAngle: number, textAngle: number, word?: string): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    if (word !== undefined) {
      sheet.drawText(word, { font, rotate: degrees(textAngle), size: SIZE, x: 200, y: 400 });
    }

    sheet.setRotation(degrees(pageAngle));
  };

const withField =
  (value: string): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const field = sheet.doc.getForm().createTextField("applicant.name");

    field.setText(value);
    field.addToPage(sheet, { font, height: 20, width: 200, x: 72, y: 600 });
  };

const NO_VIEW = 32;

const commented =
  (contents: string, flags = 0): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const { context } = sheet.doc;

    const note = context.register(
      context.obj({
        Contents: PDFString.of(contents),
        F: flags,
        Rect: [72, 560, 92, 580],
        Subtype: "Text",
        Type: "Annot",
      }),
    );

    sheet.node.set(PDFName.of("Annots"), context.obj([note]));
  };

/* A stamp says nothing a reader can ask for: its words exist only as what its appearance draws. */
const stamped =
  (words: string): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const { context } = sheet.doc;

    const appearance = context.register(
      context.stream(`BT /F1 24 Tf 10 12 Td (${words}) Tj ET`, {
        BBox: [0, 0, 240, 40],
        Resources: { Font: { F1: font.ref } },
        Subtype: "Form",
        Type: "XObject",
      }),
    );

    const stamp = context.register(
      context.obj({
        AP: { N: appearance },
        F: 4,
        Rect: [72, 500, 312, 540],
        Subtype: "Stamp",
        Type: "Annot",
      }),
    );

    sheet.node.set(PDFName.of("Annots"), context.obj([stamp]));
  };

const CARD = { height: 300, width: 1200 };

/* A machine's own sans-serif is a different face on each one, and a runner may have none: the card
   is lettered in a font that ships with pdf.js so the recogniser reads the same picture everywhere. */
const CARD_FONT = "Card Sans";

GlobalFonts.registerFromPath(
  new URL(
    "../../node_modules/pdfjs-dist/standard_fonts/LiberationSans-Regular.ttf",
    import.meta.url,
  ).pathname,
  CARD_FONT,
);

/* A picture of text, the way a scanned card pasted into a typed page is: nothing in the page's own
   text layer says what it shows. */
const cardPng = (holder: string) => {
  const canvas = createCanvas(CARD.width, CARD.height);
  const context = canvas.getContext("2d");

  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, CARD.width, CARD.height);
  context.fillStyle = "#000000";
  context.font = `64px "${CARD_FONT}"`;
  context.fillText("Passport holder", 40, 180);
  context.fillText(holder, 640, 180);

  return new Uint8Array(canvas.toBuffer("image/png"));
};

const withCard = async (holder: string) => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);
  const sheet = document.addPage([612, 792]);

  filler(sheet, font);
  sheet.drawImage(await document.embedPng(cardPng(holder)), {
    height: CARD.height / 3,
    width: CARD.width / 3,
    x: 72,
    y: 400,
  });

  return document.save();
};

const hidden: Draw = (sheet, font) => {
  sheet.drawText(`Prepared for ${NAME}`, { color: rgb(1, 1, 1), font, size: SIZE, x: 72, y: 700 });
};

const pdfOf = async (...pages: Array<Draw>) => {
  const document = await PDFDocument.create();
  const font = await document.embedFont(StandardFonts.Helvetica);

  for (const draw of pages) {
    draw(document.addPage([612, 792]), font);
  }

  return document.save();
};

const openPdf = async (bytes: Uint8Array) => {
  await import("#pdfjs-worker");

  const pdfjs = await import("#pdfjs");

  return pdfjs.getDocument(documentOptions(new Uint8Array(bytes))).promise;
};

const textOf = async (bytes: Uint8Array, number: number) => {
  const pdf = await openPdf(bytes);
  const page = await pdf.getPage(number);
  const content = await page.getTextContent();

  return content.items.map((item) => ("str" in item ? item.str : "")).join(" ");
};

const linked =
  (target: (sheet: PDFPage) => object = () => ({})): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const { context } = sheet.doc;

    const link = context.register(
      context.obj({
        Border: [0, 0, 0],
        Rect: [72, 695, 200, 712],
        Subtype: "Link",
        Type: "Annot",
        ...target(sheet),
      }),
    );

    sheet.node.set(PDFName.of("Annots"), context.obj([link]));
  };

const toFirstPage = (sheet: PDFPage) => ({ Dest: [sheet.doc.getPage(0).ref, "Fit"] });

const toScript = (sheet: PDFPage) => ({
  A: sheet.doc.context.obj({ JS: PDFString.of(`app.alert("${NAME}")`), S: "JavaScript" }),
});

const withChoices =
  (...choices: Array<string>): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const list = sheet.doc.getForm().createOptionList("reviewer");

    list.addOptions(choices);
    list.select("Approved");
    list.addToPage(sheet, { font, height: 60, width: 200, x: 72, y: 560 });
  };

/* Counted from the file's own page dictionaries, because a reader may choose not to report an
   annotation it finds there. */
const annotationEntriesOf = async (bytes: Uint8Array) => {
  const document = await PDFDocument.load(bytes);

  return document
    .getPages()
    .reduce((total, sheet) => total + (sheet.node.Annots()?.size() ?? 0), 0);
};

const hexOf = (text: string) => Buffer.from(text, "latin1").toString("hex");

/* Every object the file holds, with its streams unpacked, whether or not a page still points at it:
   what a copy drags along sits in the file with nothing referring to it. */
const everythingIn = async (bytes: Uint8Array) => {
  const document = await PDFDocument.load(bytes);

  return document.context
    .enumerateIndirectObjects()
    .map(([, held]) =>
      held instanceof PDFRawStream
        ? `${held.dict.toString()} ${new TextDecoder("latin1").decode(decodePDFRawStream(held).decode())}`
        : held.toString(),
    )
    .join("\n");
};

const holdsTheName = async (bytes: Uint8Array) => {
  const held = await everythingIn(bytes);
  const everything = held.toLowerCase();

  return everything.includes(NAME.toLowerCase()) || everything.includes(hexOf("Maria"));
};

const annotationsOf = async (bytes: Uint8Array, number: number) => {
  const pdf = await openPdf(bytes);
  const page = await pdf.getPage(number);
  const annotations: Array<unknown> = await page.getAnnotations({ intent: "any" });

  return annotations;
};

const pixelsOf = async (bytes: Uint8Array, number: number): Promise<Pixels> => {
  const pdf = await openPdf(bytes);
  const page = await pdf.getPage(number);
  const viewport = page.getViewport({ scale: SCALE });
  const canvas = new OffscreenCanvas(viewport.width, viewport.height);
  const context = canvas.getContext("2d");

  if (context === null) {
    throw new Error("The node canvas gave no 2d context");
  }

  await page.render({
    background: "#FFFFFF",
    canvas: null,
    // pdf.js types only admit a DOM context; pdf/index.ts makes the same cast.
    canvasContext: context as unknown as CanvasRenderingContext2D,
    viewport,
  }).promise;

  return {
    data: context.getImageData(0, 0, canvas.width, canvas.height).data,
    height: canvas.height,
    width: canvas.width,
  };
};

const redAt = (pixels: Pixels, x: number, y: number) =>
  pixels.data[(y * pixels.width + x) * 4] ?? 0;

/* Where two renders of the same page differ is where the name's glyphs are, found without trusting
   any geometry the redactor itself computed. */
const differingBox = (left: Pixels, right: Pixels): Box => {
  const box = { x0: left.width, x1: -1, y0: left.height, y1: -1 };

  for (let y = 0; y < left.height; y += 1) {
    for (let x = 0; x < left.width; x += 1) {
      if (Math.abs(redAt(left, x, y) - redAt(right, x, y)) > DARK) {
        box.x0 = Math.min(box.x0, x);
        box.x1 = Math.max(box.x1, x);
        box.y0 = Math.min(box.y0, y);
        box.y1 = Math.max(box.y1, y);
      }
    }
  }

  return box;
};

const lightPixelsIn = (pixels: Pixels, box: Box) => {
  let light = 0;

  for (let y = box.y0; y <= box.y1; y += 1) {
    for (let x = box.x0; x <= box.x1; x += 1) {
      if (redAt(pixels, x, y) > DARK) {
        light += 1;
      }
    }
  }

  return light;
};

installCanvas();

/* A page that draws an annotation is recognised, which needs Tesseract's language data. */
const NO_RECOGNISER = process.env.OCR_PIPELINE_TEST === undefined;

describe("a redacted PDF, read back from its own bytes", () => {
  let directory = "";

  const redacted = async (name: string, bytes: Uint8Array) => {
    const file = path.join(directory, name);

    await writeFile(file, bytes);

    return redactPath(file, tagging, () => undefined);
  };

  beforeAll(async () => {
    directory = await mkdtemp(path.join(tmpdir(), "localveil-redacted-output-"));
  });

  it("carries no trace of the name in the text layer of the page it painted", async () => {
    const { bytes, redactionCount } = await redacted("typed.pdf", await pdfOf(named));
    const text = await textOf(bytes, 1);

    expect(redactionCount).toBe(1);
    expect(text).not.toContain("Maria");
    expect(text).not.toContain("Souza");
    expect(text).toContain("agreement");
  });

  it("leaves every pixel under the name black", async () => {
    const source = await pdfOf(named);
    const { bytes } = await redacted("pixels.pdf", source);

    const box = differingBox(await pixelsOf(source, 1), await pixelsOf(await pdfOf(filler), 1));

    expect(box.x1).toBeGreaterThan(box.x0);
    expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
  });

  it("keeps a page with nothing to cover readable while the page beside it is painted", async () => {
    const { bytes } = await redacted("two-pages.pdf", await pdfOf(named, filler));

    expect(await textOf(bytes, 1)).not.toContain("Maria");
    expect(await textOf(bytes, 2)).toContain(FILLER[0]);
  });

  it("covers the name on a page where the detector never tagged it", async () => {
    let asked = 0;

    const onlyFirstPage: Detect = (text) => {
      asked += 1;

      return asked === 1 ? tagging(text) : Promise.resolve([]);
    };

    const file = path.join(directory, "repeats.pdf");

    await writeFile(
      file,
      await pdfOf(named, (sheet, font) => {
        filler(sheet, font);
        sheet.drawText(NAME, { font, size: SIZE, x: 72, y: 660 });
      }),
    );

    const { bytes } = await redactPath(file, onlyFirstPage, () => undefined);

    expect(await textOf(bytes, 1)).not.toContain("Maria");
    expect(await textOf(bytes, 2)).not.toContain("Maria");
  });

  it.skipIf(NO_RECOGNISER)(
    "paints out a form field whose value the detector tagged",
    async () => {
      const source = await pdfOf(withField(NAME));
      const { bytes, redactionCount } = await redacted("field.pdf", source);
      const empty = await pdfOf(withField(""));
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(empty, 1));

      expect(redactionCount).toBe(1);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
      expect(await annotationsOf(bytes, 1)).toEqual([]);
      expect(await annotationEntriesOf(bytes)).toBe(0);
      expect(await holdsTheName(bytes)).toBe(false);
    },
    600_000,
  );

  it.skipIf(NO_RECOGNISER)(
    "leaves no comment behind when the detector tagged what it says",
    async () => {
      const { bytes, redactionCount } = await redacted(
        "comment.pdf",
        await pdfOf(commented(`Reviewer note: call ${NAME} back`)),
      );

      expect(redactionCount).toBe(1);
      expect(await annotationsOf(bytes, 1)).toEqual([]);
      expect(await annotationEntriesOf(bytes)).toBe(0);
      expect(await holdsTheName(bytes)).toBe(false);
    },
    600_000,
  );

  it.skipIf(NO_RECOGNISER)(
    "leaves no comment behind when the detector tagged nothing on the page",
    async () => {
      const { bytes } = await redacted(
        "untagged-comment.pdf",
        await pdfOf(commented("Reviewer note: call the client back")),
      );

      expect(await annotationsOf(bytes, 1)).toEqual([]);
      expect(await textOf(bytes, 1)).toContain("agreement");
      expect(await annotationEntriesOf(bytes)).toBe(0);
    },
    600_000,
  );

  it.skipIf(NO_RECOGNISER)(
    "leaves no comment behind that a viewer was told not to show",
    async () => {
      const { bytes } = await redacted(
        "hidden-comment.pdf",
        await pdfOf(commented(`Reviewer note: call ${NAME} back`, NO_VIEW)),
      );

      expect(await annotationsOf(bytes, 1)).toEqual([]);
      expect(await annotationEntriesOf(bytes)).toBe(0);
      expect(await holdsTheName(bytes)).toBe(false);
    },
    600_000,
  );

  it("copies a page whose only annotation is a link that says nothing, without the link", async () => {
    const { bytes } = await redacted("linked.pdf", await pdfOf(linked()));

    expect(await textOf(bytes, 1)).toContain(FILLER[0]);
    expect(await annotationEntriesOf(bytes)).toBe(0);
  });

  it("carries nothing of a painted page out through a link that points at it", async () => {
    const { bytes } = await redacted("pointing.pdf", await pdfOf(named, linked(toFirstPage)));

    expect(await textOf(bytes, 2)).toContain(FILLER[0]);
    expect(await holdsTheName(bytes)).toBe(false);
  });

  it("carries nothing of a painted page out through an article thread that runs on from it", async () => {
    const { bytes } = await redacted(
      "threaded.pdf",
      await pdfOf(named, (sheet, font) => {
        filler(sheet, font);

        const { context } = sheet.doc;
        const bead = context.register(context.obj({ P: sheet.doc.getPage(0).ref, Type: "Bead" }));

        sheet.node.set(PDFName.of("B"), context.obj([bead]));
      }),
    );

    expect(await textOf(bytes, 2)).toContain(FILLER[0]);
    expect(await holdsTheName(bytes)).toBe(false);
  });

  it("leaves behind a script a page would have run on opening", async () => {
    const { bytes } = await redacted(
      "opening.pdf",
      await pdfOf((sheet, font) => {
        filler(sheet, font);

        const { context } = sheet.doc;

        const script = context.obj({ JS: PDFString.of(`app.alert("${NAME}")`), S: "JavaScript" });

        sheet.node.set(PDFName.of("AA"), context.obj({ O: script }));
      }),
    );

    expect(await holdsTheName(bytes)).toBe(false);
  });

  it("reads a name in order when its two words tilt a shade differently", async () => {
    const { bytes, redactionCount } = await redacted(
      "tilted.pdf",
      await pdfOf((sheet, font) => {
        filler(sheet, font);
        sheet.drawText("Maria", { font, rotate: degrees(7.4), size: SIZE, x: 72, y: 600 });
        sheet.drawText("Souza", { font, rotate: degrees(7.6), size: SIZE, x: 104, y: 604 });
      }),
    );

    expect(redactionCount).toBe(1);
    expect(await textOf(bytes, 1)).not.toContain("Maria");
  });

  it("reads a name in order when a third word tilts the other way from its two", async () => {
    const { bytes, redactionCount } = await redacted(
      "three-headings.pdf",
      await pdfOf((sheet, font) => {
        filler(sheet, font);
        sheet.drawText("Maria", { font, rotate: degrees(7.4), size: SIZE, x: 72, y: 600 });
        sheet.drawText("Souza", { font, rotate: degrees(7.6), size: SIZE, x: 104, y: 604 });
        sheet.drawText("Sample", { font, rotate: degrees(-7.5), size: SIZE, x: 300, y: 500 });
        sheet.drawText("A line that sits below the name.", { font, size: SIZE, x: 72, y: 560 });
      }),
    );

    expect(redactionCount).toBe(1);
    expect(await textOf(bytes, 1)).not.toContain("Maria");
  });

  it.each([
    [0, 6, 0],
    [0, 8, 0],
    [0, 20, 0],
    [14.9, 15.1, 4],
  ])(
    "reads a name in order when its words head %f and %f degrees between level lines",
    async (first, second, lift) => {
      const file = path.join(directory, `headings-${String(first)}-${String(second)}.pdf`);

      const source = await pdfOf((sheet, font) => {
        filler(sheet, font);
        sheet.drawText("Maria", { font, rotate: degrees(first), size: SIZE, x: 72, y: 600 });
        sheet.drawText("Souza", {
          font,
          rotate: degrees(second),
          size: SIZE,
          x: 106,
          y: 600 + lift,
        });
        sheet.drawText("today", { font, size: SIZE, x: 150, y: 600 });
        sheet.drawText("A line that sits below the name.", { font, size: SIZE, x: 72, y: 560 });
      });

      await writeFile(file, source);

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);

      expect(redactionCount).toBe(1);
      expect(await textOf(bytes, 1)).not.toContain("Maria");
    },
  );

  it("reads level text on its own lines when tilted text outnumbers it", async () => {
    const { bytes, redactionCount } = await redacted(
      "outnumbered.pdf",
      await pdfOf((sheet, font) => {
        sheet.drawText("Each party accepts the terms.", { font, size: SIZE, x: 72, y: 700 });
        sheet.drawText("Applicant:", { font, size: SIZE, x: 72, y: 650 });
        sheet.drawText("Maria", { font, size: SIZE, x: 180, y: 650 });
        sheet.drawText("Souza", { font, size: SIZE, x: 214, y: 650 });
        sheet.drawText("Reference: 2024-118 approved", { font, size: SIZE, x: 72, y: 636 });
        sheet.drawText("signed", { font, size: SIZE, x: 195, y: 664 });

        for (let line = 0; line < 8; line += 1) {
          sheet.drawText("special offer ends soon for all members today only", {
            font,
            rotate: degrees(35),
            size: SIZE,
            x: 300,
            y: 150 + line * 18,
          });
        }
      }),
    );

    expect(redactionCount).toBe(1);
    expect(await textOf(bytes, 1)).not.toContain("Maria");
  });

  it.each([
    [0, 1],
    [1, 1],
    [-1, -1],
  ])(
    "reads a body heading %i degrees on its own lines beside slanted text and a stamp up the side",
    async (body, side) => {
      const file = path.join(directory, `stamped-${String(body)}-${String(side)}.pdf`);

      const source = await pdfOf((sheet, font) => {
        const lines = [
          "This agreement is made between the parties named below.",
          "The applicant Maria Souza agrees to the conditions set out in this form.",
          "Each party accepts the terms and will keep a signed copy.",
          "Payment is due within thirty days and will be settled by transfer.",
          "This form was completed and signed on the date shown above.",
        ];

        for (const [at, line] of lines.entries()) {
          sheet.drawText(line, {
            font,
            rotate: degrees(body),
            size: SIZE,
            x: 72,
            y: 700 - at * 16,
          });
        }

        sheet.drawText("DRAFT COPY", {
          font,
          rotate: degrees(side * 30),
          size: 24,
          x: 150,
          y: 300,
        });
        sheet.drawText("DRAFT COPY", {
          font,
          rotate: degrees(side * 60),
          size: 24,
          x: 350,
          y: 300,
        });
        sheet.drawText("Submitted to the registry on file", {
          font,
          rotate: degrees(side * 90),
          size: SIZE,
          x: 40,
          y: 400,
        });
      });

      await writeFile(file, source);

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);

      expect(redactionCount).toBe(1);
      expect(await textOf(bytes, 1)).not.toContain("Maria");
    },
  );

  it("reads a name in order when its words are slanted into italics", async () => {
    const { bytes, redactionCount } = await redacted(
      "slanted.pdf",
      await pdfOf((sheet, font) => {
        filler(sheet, font);
        sheet.drawText("Maria", { font, size: SIZE, x: 72, y: 600, ySkew: degrees(12) });
        sheet.drawText("Souza", { font, size: SIZE, x: 104, y: 600, ySkew: degrees(12) });
      }),
    );

    expect(redactionCount).toBe(1);
    expect(await textOf(bytes, 1)).not.toContain("Maria");
  });

  it("leaves behind a script a link would have run", async () => {
    const { bytes } = await redacted("script.pdf", await pdfOf(linked(toScript)));

    expect(await holdsTheName(bytes)).toBe(false);
  });

  it("copies a page whose links only open addresses", async () => {
    const { bytes } = await redacted(
      "web-link.pdf",
      await pdfOf(
        linked((sheet) => ({
          A: sheet.doc.context.obj({ S: "URI", URI: PDFString.of("https://example.com/terms") }),
        })),
      ),
    );

    expect(await textOf(bytes, 1)).toContain(FILLER[0]);
    expect(await annotationEntriesOf(bytes)).toBe(0);
  });

  it("reads upright text in order when a slanted watermark lies across the page", async () => {
    const { bytes, redactionCount } = await redacted(
      "watermark.pdf",
      await pdfOf((sheet, font) => {
        filler(sheet, font);
        sheet.drawText(NAME, { font, size: SIZE, x: 350, y: 582 });
        sheet.drawText("DRAFT", { font, rotate: degrees(-45), size: 40, x: 119, y: 376 });
      }),
    );

    expect(redactionCount).toBe(1);
    expect(await textOf(bytes, 1)).not.toContain("Maria");
  });

  it.skipIf(NO_RECOGNISER)(
    "paints out a list that offers a name among its options",
    async () => {
      const source = await pdfOf(withChoices("Approved", NAME));
      const { bytes, redactionCount } = await redacted("choices.pdf", source);
      const plain = await pdfOf(withChoices("Approved", ""));
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(plain, 1));

      expect(redactionCount).toBe(1);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
    },
    600_000,
  );

  it.each([
    [90, 0],
    [180, 0],
    [270, 0],
    [0, 90],
    [0, 30],
  ])(
    "reads two words in order on a page turned %i degrees whose text is turned %i",
    async (pageAngle, textAngle) => {
      const file = path.join(directory, `named-${String(pageAngle)}-${String(textAngle)}.pdf`);

      await writeFile(file, await pdfOf(turned(pageAngle, textAngle, NAME)));

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);
      const text = await textOf(bytes, 1);

      expect(redactionCount).toBe(1);
      expect(text).not.toContain("Maria");
      expect(text).not.toContain("Souza");
    },
  );

  it.each([
    [90, 0],
    [180, 0],
    [270, 0],
    [0, 90],
    [0, 30],
  ])(
    "covers a word on a page turned %i degrees whose text is turned %i",
    async (pageAngle, textAngle) => {
      const source = await pdfOf(turned(pageAngle, textAngle, SURNAME));
      const file = path.join(directory, `turned-${String(pageAngle)}-${String(textAngle)}.pdf`);

      await writeFile(file, source);

      const { bytes, redactionCount } = await redactPath(file, taggingSurname, () => undefined);

      const blank = await pdfOf(turned(pageAngle, textAngle));
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(blank, 1));

      expect(redactionCount).toBe(1);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
      expect(await textOf(bytes, 1)).not.toContain(SURNAME);
    },
  );

  it("drops the source document's title and author", async () => {
    const document = await PDFDocument.load(await pdfOf(named));

    document.setTitle(`Contract for ${NAME}`);
    document.setAuthor(NAME);

    const { bytes } = await redacted("metadata.pdf", await document.save());
    const written = await PDFDocument.load(bytes);

    expect(written.getTitle() ?? "").not.toContain("Maria");
    expect(written.getAuthor() ?? "").not.toContain("Maria");
  });
});

describe.skipIf(NO_RECOGNISER)(
  "a redacted PDF whose pages need recognising, read back from its own bytes",
  () => {
    let directory = "";

    beforeAll(async () => {
      directory = await mkdtemp(path.join(tmpdir(), "localveil-recognised-output-"));
    });

    it("covers a name that only a picture on a typed page shows", async () => {
      const source = await withCard("Souza");
      const file = path.join(directory, "card.pdf");

      await writeFile(file, source);

      const { bytes, redactionCount } = await redactPath(file, taggingSurname, () => undefined);
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(await withCard(""), 1));
      const area = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);

      expect(redactionCount).toBeGreaterThan(0);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box) / area).toBeLessThan(EDGE_SHARE);
    }, 600_000);

    it("covers a name that only a stamp's appearance draws on a typed page", async () => {
      const source = await pdfOf(stamped(NAME));
      const file = path.join(directory, "stamp.pdf");

      await writeFile(file, source);

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);
      const blank = await pdfOf(stamped(""));
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(blank, 1));
      const area = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);

      expect(redactionCount).toBeGreaterThan(0);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box) / area).toBeLessThan(EDGE_SHARE);
      expect(await annotationEntriesOf(bytes)).toBe(0);
      expect(await textOf(bytes, 1)).toContain("agreement");
    }, 600_000);

    it("covers words in a text layer that no recogniser can see", async () => {
      const file = path.join(directory, "hidden.pdf");

      await writeFile(file, await pdfOf(hidden));

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);

      expect(redactionCount).toBe(1);
      expect(await textOf(bytes, 1)).not.toContain("Maria");
    }, 600_000);
  },
);
