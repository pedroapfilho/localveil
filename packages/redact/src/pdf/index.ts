import type { Detect, DocumentLanguage } from "@repo/redact-core";
import { warnRecoverable } from "@repo/redact-core";
import type { PDFDocument } from "pdf-lib";

import { StandardFontFactory } from "#standard-fonts";

import { languageOf } from "../ocr/languages";
import type { ReadText } from "../ocr/read-text";
import type { PageSurface } from "../page/page-surface";
import {
  contextOf,
  coverUnit,
  paint,
  rectsFor,
  scanOf,
  surfaceOf,
  surfaceUnits,
} from "../page/page-surface";
import { inReadingOrder } from "../page/reading-order";
import { analyseUnits } from "../pipeline/analysis";
import type { Mark, Rect, Redactor, StageProgress, WarningKey, WordInput } from "../pipeline/types";
import { toArrayBuffer } from "../transport/zip";

import { annotationSurface, drawsAnnotations } from "./annotations";
import { OffscreenCanvasFactory } from "./canvas-factory";
import { NoFilterFactory } from "./filter-factory";
import { paintsReadableImage } from "./page-images";
import { inFrameOrder, textLayerWords } from "./text-layer";
import type { MeasureText } from "./text-layer";

const SCALE = 2;

const MIN_LAYER_WORDS = 12;

const CARRIED_ALONG = ["Annots", "AA", "AF", "B", "Metadata", "PieceInfo", "Thumb"];

let parserInstalled: Promise<void> | undefined;

const measureText = (): MeasureText => {
  const context = contextOf(new OffscreenCanvas(1, 1));

  return (text, fontFamily) => {
    context.font = `100px ${fontFamily}`;

    return context.measureText(text).width;
  };
};

const installParser = async () => {
  await import("#pdfjs-worker");

  if (!("pdfjsWorker" in globalThis)) {
    throw new Error("pdf.js loaded without registering its parser, so no PDF can be read");
  }
};

/* A PDF that names a standard font such as Helvetica without embedding it is drawn from pdf.js's own
   copies; without them pdf.js falls back to a canvas font taller and wider than the metrics the
   boxes are placed by, so letter edges show past them. */
const documentOptions = (data: Uint8Array) => ({
  BinaryDataFactory: StandardFontFactory,
  CanvasFactory: OffscreenCanvasFactory,
  data,
  disableFontFace: true,
  FilterFactory: NoFilterFactory,
});

const openPdf = async (file: File) => {
  parserInstalled ??= installParser();

  const [pdfjs, pdfLib, source] = await Promise.all([
    import("#pdfjs"),
    import("pdf-lib"),
    file.arrayBuffer(),

    parserInstalled,
  ]);

  const opened = pdfjs.getDocument(documentOptions(new Uint8Array(source)));

  return { loading: opened, ops: pdfjs.OPS, pdf: await opened.promise, pdfLib };
};

type OpenedPdf = Awaited<ReturnType<typeof openPdf>>;

type PdfDocument = OpenedPdf["pdf"];

type PdfPage = Awaited<ReturnType<PdfDocument["getPage"]>>;

type PdfViewport = ReturnType<PdfPage["getViewport"]>;

const withPdf = async <T>(
  file: File,
  work: (pdf: PdfDocument, pdfLib: OpenedPdf["pdfLib"], ops: OpenedPdf["ops"]) => Promise<T>,
): Promise<T> => {
  const { loading, ops, pdf, pdfLib } = await openPdf(file);

  try {
    return await work(pdf, pdfLib, ops);
  } finally {
    try {
      await loading.destroy();
    } catch (error) {
      warnRecoverable("Could not release a PDF after reading it", error);
    }
  }
};

const withPage = async <T>(
  pdf: PdfDocument,
  number: number,
  body: (page: PdfPage, viewport: PdfViewport) => Promise<T>,
): Promise<T> => {
  const page = await pdf.getPage(number);

  try {
    return await body(page, page.getViewport({ scale: SCALE }));
  } finally {
    page.cleanup();
  }
};

const render = async (page: PdfPage, viewport: PdfViewport) => {
  const canvas = new OffscreenCanvas(viewport.width, viewport.height);

  /* SAFETY: pdf.js renders onto an offscreen 2d context at runtime, but its RenderParameters
     type only admits a DOM CanvasRenderingContext2D, so the context is forced through unknown. */
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion, anti-slop/no-chained-type-assertions -- see the SAFETY note above
  const target = contextOf(canvas) as unknown as CanvasRenderingContext2D;

  await page.render({
    background: "#FFFFFF",
    canvas: null,
    canvasContext: target,
    viewport,
  }).promise;

  return canvas;
};

/* A text layer and what the page's annotations say are different things on one page, not two
   passes over the same words, so a detection in either stays a decision of its own. */
const pageOf = (readings: Array<PageSurface>) => {
  const [only] = readings;

  return readings.length === 1 && only !== undefined ? only : { placed: true, readings };
};

/* The first reading says what stays visible, and a full text layer is the better witness of that.
   A thin layer is no witness, but its words are still in the file and have to be read, or a copied
   page carries them out unseen. */
const readingsOf = (typed: ReadonlyArray<WordInput>, scan: ReadonlyArray<PageSurface>) => {
  const layer = typed.length === 0 ? [] : [surfaceOf(typed)];

  if (typed.length < MIN_LAYER_WORDS) {
    return [...scan, ...layer];
  }

  // What a recogniser adds to a full text layer is read for what it holds, not to define terms.
  return [...layer, ...scan.map((surface) => Object.assign(surface, { aside: true }))];
};

type Read = PageSurface & { marks: Array<Mark> };

const touching = (left: ReadonlyArray<Rect>, right: ReadonlyArray<Rect>) =>
  left.some((one) =>
    right.some(
      (other) =>
        one.x < other.x + other.width &&
        one.x + one.width > other.x &&
        one.y < other.y + other.height &&
        one.y + one.height > other.y,
    ),
  );

const valueOf = ({ text }: Read, { end, start }: Mark) =>
  text
    .slice(start, end)
    .normalize("NFD")
    .replaceAll(/[^\p{Letter}\p{Number}]/gv, "")
    .toLowerCase();

const twinsOn = (layer: Read, recognised: ReadonlyArray<Read>): Array<[Mark, Mark]> => {
  const own = layer.marks.map((mark) => ({
    mark,
    rects: rectsFor(layer, [mark]),
    value: valueOf(layer, mark),
  }));

  return recognised.flatMap((reading) =>
    reading.marks.flatMap((mark): Array<[Mark, Mark]> => {
      const rects = rectsFor(reading, [mark]);
      const value = valueOf(reading, mark);

      const twin = own.find(
        (entry) =>
          entry.mark.label === mark.label && entry.value === value && touching(entry.rects, rects),
      );

      return twin === undefined ? [] : [[mark, twin.mark]];
    }),
  );
};

type Page = PageSurface | { placed?: boolean; readings: Array<PageSurface> };

const isPlaced = (page: Page | undefined) =>
  page !== undefined && "placed" in page && page.placed === true;

/* A recogniser reading a page that has its own text layer reads that text a second time. What it
   found where the layer found the same value is the layer's detection again and takes its decision,
   at whichever score is higher. Anything else stays a decision of its own: a name in a picture, or
   a whole name where the layer only made out part of it. */
const sharedDecisions = (pages: ReadonlyArray<Page>, units: ReadonlyArray<ReadonlyArray<Read>>) => {
  const shared = new Map<string, string>();
  const scores = new Map<string, number>();

  for (const [at, [layer, ...rest]] of units.entries()) {
    const recognised = rest.filter((entry) => !("drawn" in entry));

    if (layer !== undefined && recognised.length > 0 && isPlaced(pages[at])) {
      for (const [mark, { id }] of twinsOn(layer, recognised)) {
        shared.set(mark.id, id);
        scores.set(id, Math.max(scores.get(id) ?? 0, mark.score));
      }
    }
  }

  return { scores, shared };
};

/* What an annotation draws and what a picture shows are in no text layer, so only a recogniser
   reads a stamp's words or a pasted scan. */
const showsUnreadText = async (
  proxy: PdfPage,
  ops: OpenedPdf["ops"],
  extras: ReadonlyArray<PageSurface>,
) => extras.some(drawsAnnotations) || paintsReadableImage(await proxy.getOperatorList(), ops);

const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>
  withPdf(file, async (pdf, _pdfLib, ops) => {
    onProgress("stage.reading");

    const warnings = new Set<WarningKey>();
    const pages: Array<Page> = [];

    let language: DocumentLanguage | undefined;
    let anyText = false;
    let readings = 0;

    for (let number = 1; number <= pdf.numPages; number += 1) {
      const done = (number - 1) / pdf.numPages;

      onProgress("stage.extracting", done);

      const known = language;

      const scanned = await withPage(pdf, number, async (proxy, viewport) => {
        const content = await proxy.getTextContent();
        const noted = annotationSurface(await proxy.getAnnotations({ intent: "any" }), viewport);
        const extras = noted === undefined ? [] : [noted];

        const layerText = content.items
          .map((item) => ("str" in item ? item.str : ""))
          .join(" ")
          .trim();

        const layerLanguage = known ?? languageOf(layerText);

        if (layerText.length === 0) {
          warnings.add("warning.scannedPages");
        }

        const typed = inFrameOrder(
          textLayerWords({ items: content.items, styles: content.styles, viewport }, measureText()),
          inReadingOrder,
        );

        const layered = typed.length >= MIN_LAYER_WORDS;

        if (layered && !(await showsUnreadText(proxy, ops, extras))) {
          return {
            found: true,
            language: layerLanguage,
            page: pageOf([surfaceOf(typed), ...extras]),
            readings: 1 + extras.length,
          };
        }

        onProgress("stage.rendering", done);

        const canvas = await render(proxy, viewport);

        onProgress("stage.recognising", done);

        const reading = await read(canvas, layerLanguage);

        if (reading.legibility === "unreadable") {
          warnings.add("warning.lowConfidence");
        }

        const passes = [...readingsOf(typed, scanOf(reading).readings), ...extras];

        return {
          found: typed.length > 0 || reading.legibility !== "blank",
          language: layerLanguage ?? reading.language,
          page: { placed: layered, readings: passes },
          readings: passes.length,
        };
      });

      language = scanned.language;
      readings += scanned.readings;
      anyText ||= scanned.found;
      pages.push(scanned.page);
    }

    if (!anyText) {
      warnings.add("warning.noText");
    }

    return { pages, readings, warnings };
  });

const detectingReadings = (detect: Detect, count: number, onProgress: StageProgress): Detect => {
  let detected = 0;

  return (text) => {
    onProgress("stage.detecting", detected / count);
    detected += 1;

    return detect(text);
  };
};

const applyPdf: Redactor["apply"] = async ({ analysis, decisions, file, onProgress }) => {
  const pages = surfaceUnits(analysis);

  const built = await withPdf(file, async (pdf, pdfLib) => {
    const out = await pdfLib.PDFDocument.create();
    const font = await out.embedFont(pdfLib.StandardFonts.Helvetica);

    const warnings = new Set<WarningKey>();
    const survived: Array<WordInput> = [];

    /* A copy takes everything its page points at, and a page points at more than what it draws:
       annotations, a script to run when it opens, the thread of an article that runs on to another
       page, its own metadata and thumbnail. They come off the source before anything is copied,
       because taking them off the copy leaves what they pointed at in the output with nothing
       referring to it. */
    const withoutAnnotations = async (bytes: ArrayBuffer) => {
      const source = await pdfLib.PDFDocument.load(bytes);

      for (const sheet of source.getPages()) {
        for (const key of CARRIED_ALONG) {
          sheet.node.delete(pdfLib.PDFName.of(key));
        }
      }

      return source;
    };

    let original: Promise<PDFDocument> | undefined;
    let copying = true;

    const copyPage = async (number: number) => {
      if (!copying) {
        return false;
      }

      try {
        const from = await (original ??= file.arrayBuffer().then(withoutAnnotations));

        const [copied] = await out.copyPages(from, [number - 1]);

        out.addPage(copied);

        return true;
      } catch (error) {
        copying = false;

        warnRecoverable("Could not copy an untouched page, so it is painted instead", error);

        return false;
      }
    };

    for (const [index, readings] of pages.entries()) {
      const number = index + 1;
      const done = index / pages.length;

      onProgress("stage.redacting", done);

      const { rects, visible } = coverUnit(readings, decisions);

      survived.push(...visible);

      // What a field or a stamp shows is drawn by its annotation, so only a picture of the page keeps it.
      if (rects.length === 0 && !readings.some(drawsAnnotations) && (await copyPage(number))) {
        continue;
      }

      await withPage(pdf, number, async (proxy, viewport) => {
        const canvas = await render(proxy, viewport);

        paint(canvas, rects);

        onProgress("stage.assembling", done);

        const encoded = await canvas.convertToBlob({ type: "image/png" });
        const png = await out.embedPng(await encoded.arrayBuffer());
        const sheet = out.addPage([viewport.width / SCALE, viewport.height / SCALE]);

        sheet.drawImage(png, {
          height: viewport.height / SCALE,
          width: viewport.width / SCALE,
          x: 0,
          y: 0,
        });

        for (const word of visible) {
          try {
            sheet.drawText(word.text, {
              font,
              opacity: 0,
              size: (word.bbox.y1 - word.bbox.y0) / SCALE,
              x: word.bbox.x0 / SCALE,

              y: (viewport.height - word.bbox.y1) / SCALE,
            });
          } catch {
            warnings.add("warning.droppedCharacters");
          }
        }
      });
    }

    return {
      blob: new Blob([toArrayBuffer(await out.save())], { type: "application/pdf" }),
      name: file.name,
      visible: surfaceOf(survived).text,
      warnings: [...warnings],
    };
  });

  return built;
};

const createPdfRedactor = (read: ReadText): Redactor => ({
  analyse: async (file, detect, onProgress) => {
    const { pages, readings, warnings } = await readPages(file, read, onProgress);

    const { detections, units } = await analyseUnits({
      detect: detectingReadings(detect, readings, onProgress),
      kind: "pages",
      units: pages,
    });

    const { scores, shared } = sharedDecisions(pages, units);

    return {
      detections: detections.flatMap((detection) =>
        shared.has(detection.id)
          ? []
          : [{ ...detection, score: Math.max(detection.score, scores.get(detection.id) ?? 0) }],
      ),
      units: units.map((unit) =>
        unit.map((reading) => ({
          ...reading,
          marks: reading.marks.map((mark) => ({ ...mark, id: shared.get(mark.id) ?? mark.id })),
        })),
      ),
      warnings: [...warnings],
    };
  },
  apply: applyPdf,
});

export { createPdfRedactor, documentOptions };
