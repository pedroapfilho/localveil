# Plan 011: A PDF page is never copied out with text or a picture nobody read

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: this plan is written against the code as plan
> 010 leaves it, not against a commit. Run
> `grep -n "pageOf\|annotationSurface\|isAnnotationSurface" packages/redact/src/pdf/index.ts`
> and expect at least 5 matches. Then compare the "Current state" excerpt
> against the live code. On a mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/010-pdf-annotations.md (hard: same function), plans/008-read-redacted-pdf-back.md
- **Category**: bug
- **Planned at**: commit `f07a4d2` plus plan 010, 2026-11-30

## Why this matters

localveil decides per PDF page how to read it. A page whose text layer has 12
or more words is read from that layer alone. A page with fewer is rendered and
read with OCR, and its thin text layer is thrown away. Both branches leak:

- **Thin or hidden text layer.** The discarded layer is still in the file. If
  OCR sees nothing to cover (white text, text behind an image, text outside the
  visible area), the page is copied into the output with that layer intact.
  Reproduced at `f07a4d2`: a page holding three white words, one of them a
  name, came back with `redactionCount=0` and the name selectable in the
  output. The only warning was "No readable text was found in this file".
- **A picture on a typed page.** A typed page is never rendered or recognised,
  so a scanned ID, a screenshot or a photographed letter pasted into it is
  never looked at. Whatever it shows goes out untouched, with no warning.

After this plan a thin text layer is read as one more reading of its page, and
a typed page that paints a picture large enough to hold text is recognised as
well as read. The change was applied temporarily on top of plan 010 and
measured: every existing test in `@repo/redact` passes with it, plus 12 new
unit tests and 2 tests that run real OCR, both of which fail without it.

## Current state

Files:

- `packages/redact/src/pdf/index.ts` — the PDF redactor. `openPdf` loads
  pdf.js, `withPdf` hands the opened document to a callback, `readPages` reads
  each page.
- `packages/redact/src/pdf/redact.test.ts` — unit tests with pdf.js and pdf-lib
  replaced by fakes through `vi.mock`.
- `packages/redact/src/node/redacted-output.integration.test.ts` — created by
  plan 008, extended by plans 009 and 010. It has `pdfOf`, `textOf`,
  `pixelsOf`, `differingBox`, `lightPixelsIn`, `filler`, `tagging`, the type
  `Draw` and the constants `NAME` and `SIZE`.

The page-reading callback as plan 010 leaves it:

```ts
// packages/redact/src/pdf/index.ts, inside readPages
const scanned = await withPage(pdf, number, async (proxy, viewport) => {
  const content = await proxy.getTextContent();
  const noted = annotationSurface(await proxy.getAnnotations(), viewport);
  const extras = noted === undefined ? [] : [noted];

  const layerText = content.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ")
    .trim();

  const layerLanguage = known ?? languageOf(layerText);

  if (layerText.length === 0) {
    warnings.add("warning.scannedPages");
  }

  const typed = inReadingOrder(
    textLayerWords({ items: content.items, styles: content.styles, viewport }, measureText()),
  );

  if (typed.length >= MIN_LAYER_WORDS) {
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

  const passes = [...scanOf(reading).readings, ...extras];

  return {
    found: reading.legibility !== "blank",
    language: layerLanguage ?? reading.language,
    page: { readings: passes },
    readings: passes.length,
  };
});
```

How readings work (from `packages/redact/src/pipeline/analysis.ts` and
`packages/redact/src/page/page-surface.ts`): a page is either one
`PageSurface` or `{ readings: [...] }`. Every reading's text is sent to the
detector and every reading's detections are painted. Only the FIRST reading
decides what counts as still visible: it feeds the rebuilt text layer and the
verification pass.

Facts about pdf.js 6.3, checked in `node_modules` at this commit:

- `page.getOperatorList()` resolves to `{ fnArray, argsArray }`: one operator
  code per drawing operation and its arguments.
- The module exports `OPS`, the table of operator codes. The ones that paint a
  picture are `paintImageXObject` (85), `paintInlineImageXObject` (86),
  `paintImageMaskXObject` (83) and `paintImageXObjectRepeat` (88).
- A decoded image's arguments are `[objId, width, height]`. Observed on
  `packages/redact/fixtures/identity-card.pdf`: `["img_p0_1", 1600, 500]` and
  `["img_p0_2", 600, 800]`. An inline image or a stencil mask passes one object
  that has `width` and `height`.

Repo conventions that apply (from `AGENTS.md`):

- kebab-case filenames; `type` not `interface`; arrow functions; exports at the
  end of the file.
- Comments explain WHY only. Never write a comment that narrates what the code
  does.
- Relative imports have no file extension.
- pdf.js is imported as `#pdfjs`, and `vi.mock` names `#pdfjs`, never
  `pdfjs-dist`.
- The linter sorts object keys with lowercase before uppercase (`getDocument`
  before `OPS`) and rejects destructuring an `any[]`.
- Two suites need real Tesseract data and run only when asked:
  `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact test`. The first run downloads
  a language file.

## Commands you will need

Node 24 is required (`node -v` must print `v24.*`).

| Purpose                | Command                                                                                                       | Expected on success    |
| ---------------------- | ------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Install                | `pnpm install`                                                                                                | exit 0                 |
| PDF unit tests         | `pnpm --filter @repo/redact exec vitest run src/pdf`                                                          | all pass               |
| Output tests, no OCR   | `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`                     | all pass, 2 skipped    |
| Output tests, with OCR | `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts` | all pass, none skipped |
| Package tests          | `pnpm --filter @repo/redact test`                                                                             | all pass               |
| Typecheck              | `pnpm typecheck`                                                                                              | exit 0                 |
| Lint                   | `pnpm exec oxlint .`                                                                                          | exit 0, no errors      |
| Format check           | `pnpm format:check`                                                                                           | exit 0                 |
| Format fix             | `pnpm format`                                                                                                 | rewrites files         |
| Dead code              | `pnpm fallow:dead`                                                                                            | exit 0                 |

## Scope

**In scope** (the only files you should create or modify):

- `packages/redact/src/pdf/page-images.ts` (create)
- `packages/redact/src/pdf/page-images.test.ts` (create)
- `packages/redact/src/pdf/index.ts`
- `packages/redact/src/pdf/redact.test.ts`
- `packages/redact/src/node/redacted-output.integration.test.ts`
- `README.md` (the sentences named in Step 7 only)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `MIN_LAYER_WORDS` and the OCR confidence thresholds in
  `packages/redact/src/ocr/read-text.ts`.
- Detecting a garbled text layer (fonts whose character map is wrong, so the
  layer reads as nonsense while the page looks fine). It is a real gap and
  needs its own heuristic and corpus. See Maintenance notes.
- `packages/redact/src/pipeline/analysis.ts` and
  `packages/redact/src/page/page-surface.ts`.
- A new warning key.

## Git workflow

- Branch: `fix/pdf-unread-layers-and-pictures`
- Message style is conventional commits, as in `git log`:
  `fix: name a redacted image after the format it was written in`.
  Use: `fix(redact): read a thin text layer and the pictures on a typed page`
- Never add AI attribution to commits. Do NOT push or open a PR unless the
  operator instructed it.

## Steps

### Step 1: Add the failing output tests

These two tests run real OCR, so they sit behind the same switch the repo's
other OCR suite uses.

In `packages/redact/src/node/redacted-output.integration.test.ts`:

1. Add `import { createCanvas } from "@napi-rs/canvas";` as the first import,
   and add `rgb` to the pdf-lib import, keeping the names in alphabetical
   order.
2. If the file already has a detector named `taggingSurname` (plan 009 adds
   it), use that name wherever this step says `taggingWord` and skip the
   definition below. Otherwise add this after `tagging`:

```ts
const taggingWord: Detect = (text) => {
  const start = text.indexOf("Souza");

  return Promise.resolve(
    start === -1 ? [] : [{ end: start + 5, label: "private_person" as const, score: 0.9, start }],
  );
};
```

3. Add these builders before `pdfOf`:

```ts
const CARD = { height: 300, width: 1200 };

/* A picture of text, the way a scanned card pasted into a typed page is: nothing in the page's own
   text layer says what it shows. */
const cardPng = (holder: string) => {
  const canvas = createCanvas(CARD.width, CARD.height);
  const context = canvas.getContext("2d");

  context.fillStyle = "#FFFFFF";
  context.fillRect(0, 0, CARD.width, CARD.height);
  context.fillStyle = "#000000";
  context.font = "64px sans-serif";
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
```

4. Add this block at the end of the file, after the existing `describe`:

```ts
describe.skipIf(process.env.OCR_PIPELINE_TEST === undefined)(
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

      const { bytes, redactionCount } = await redactPath(file, taggingWord, () => undefined);
      const box = differingBox(await pixelsOf(source, 1), await pixelsOf(await withCard(""), 1));
      const area = (box.x1 - box.x0 + 1) * (box.y1 - box.y0 + 1);

      expect(redactionCount).toBeGreaterThan(0);
      expect(box.x1).toBeGreaterThan(box.x0);
      expect(lightPixelsIn(await pixelsOf(bytes, 1), box) / area).toBeLessThan(0.02);
    }, 600_000);

    it("covers words in a text layer that no recogniser can see", async () => {
      const file = path.join(directory, "hidden.pdf");

      await writeFile(file, await pdfOf(hidden));

      const { bytes, redactionCount } = await redactPath(file, tagging, () => undefined);

      expect(redactionCount).toBe(1);
      expect(await textOf(bytes, 1)).not.toContain("Maria");
      expect(new TextDecoder("latin1").decode(bytes)).not.toContain(NAME);
    }, 600_000);
  },
);
```

**Verify**: `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ exactly 2 failures, the two tests just added. If they pass before you change
the source, STOP.

### Step 2: Create the picture check

Create `packages/redact/src/pdf/page-images.ts` with exactly this content:

```ts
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
```

**Verify**: `pnpm --filter @repo/redact exec tsc --noEmit` → exit 0

### Step 3: Unit-test the picture check

Create `packages/redact/src/pdf/page-images.test.ts` with exactly this content:

```ts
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

  it("is true for a picture large enough to hold a scanned card", () => {
    expect(painting([OPS.paintImageXObject, ["img_p0_1", 1600, 500]])).toBe(true);
  });

  it("is false for a logo", () => {
    expect(painting([OPS.paintImageXObject, ["img_p0_1", 120, 40]])).toBe(false);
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
        [OPS.paintImageXObject, ["logo", 120, 40]],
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
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/page-images.test.ts`
→ `Tests  7 passed (7)`

### Step 4: Read the thin layer, and recognise a typed page that paints a picture

Apply this change to `packages/redact/src/pdf/index.ts`. It is the exact diff
that was measured, against the file as plan 010 leaves it. Apply it with
`git apply -p1 <file>` from the repo root, or by hand:

```diff
--- a/packages/redact/src/pdf/index.ts	2026-11-30 15:30:11
+++ b/packages/redact/src/pdf/index.ts	2026-11-30 15:30:11
@@ -16,6 +16,7 @@
 import { annotationSurface, isAnnotationSurface } from "./annotations";
 import { OffscreenCanvasFactory } from "./canvas-factory";
 import { NoFilterFactory } from "./filter-factory";
+import { paintsReadableImage } from "./page-images";
 import { textLayerWords } from "./text-layer";
 import type { MeasureText } from "./text-layer";

@@ -67,7 +68,7 @@

   const opened = pdfjs.getDocument(documentOptions(new Uint8Array(source)));

-  return { loading: opened, pdf: await opened.promise, pdfLib };
+  return { loading: opened, ops: pdfjs.OPS, pdf: await opened.promise, pdfLib };
 };

 type OpenedPdf = Awaited<ReturnType<typeof openPdf>>;
@@ -80,12 +81,12 @@

 const withPdf = async <T>(
   file: File,
-  work: (pdf: PdfDocument, pdfLib: OpenedPdf["pdfLib"]) => Promise<T>,
+  work: (pdf: PdfDocument, pdfLib: OpenedPdf["pdfLib"], ops: OpenedPdf["ops"]) => Promise<T>,
 ): Promise<T> => {
-  const { loading, pdf, pdfLib } = await openPdf(file);
+  const { loading, ops, pdf, pdfLib } = await openPdf(file);

   try {
-    return await work(pdf, pdfLib);
+    return await work(pdf, pdfLib, ops);
   } finally {
     try {
       await loading.destroy();
@@ -136,7 +137,7 @@
 };

 const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>
-  withPdf(file, async (pdf) => {
+  withPdf(file, async (pdf, _pdfLib, ops) => {
     onProgress("stage.reading");

     const warnings = new Set<WarningKey>();
@@ -173,7 +174,9 @@
           textLayerWords({ items: content.items, styles: content.styles, viewport }, measureText()),
         );

-        if (typed.length >= MIN_LAYER_WORDS) {
+        const layered = typed.length >= MIN_LAYER_WORDS;
+
+        if (layered && !paintsReadableImage(await proxy.getOperatorList(), ops)) {
           return {
             found: true,
             language: layerLanguage,
@@ -194,10 +197,15 @@
           warnings.add("warning.lowConfidence");
         }

-        const passes = [...scanOf(reading).readings, ...extras];
+        /* The first reading says what stays visible. A full text layer is the better witness of
+           that; a thin one is not, but its words are still in the file and still have to be read,
+           or a page copied untouched carries them out unseen. */
+        const layer = typed.length === 0 ? [] : [surfaceOf(typed)];
+        const scan = scanOf(reading).readings;
+        const passes = layered ? [...layer, ...scan, ...extras] : [...scan, ...layer, ...extras];

         return {
-          found: reading.legibility !== "blank",
+          found: typed.length > 0 || reading.legibility !== "blank",
           language: layerLanguage ?? reading.language,
           page: { readings: passes },
           readings: passes.length,
```

What it does:

- `openPdf` and `withPdf` pass pdf.js's `OPS` table through to `readPages`.
- A page with a full text layer returns early only when it paints no picture
  large enough to hold text. Otherwise it is rendered and recognised too.
- The readings are ordered so the first is the best witness of what stays
  visible: the text layer when it is full, the recognised page when the layer
  is thin. A thin layer's words are still added as a reading, so they are
  detected and, when detected, painted, which rebuilds the page as an image and
  drops the layer.
- `found` is true when the layer has any word, so a page holding only hidden
  text no longer reports "no readable text".

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/redact.test.ts`
→ every test FAILS with an error about `getOperatorList` or `OPS`. That is
expected: the fake pdf.js has neither yet. Step 5 adds them.

### Step 5: Teach the fake pdf.js about pictures, and test the new rules

Apply this change to `packages/redact/src/pdf/redact.test.ts` (same base as
Step 4):

```diff
--- a/packages/redact/src/pdf/redact.test.ts	2026-11-30 15:30:11
+++ b/packages/redact/src/pdf/redact.test.ts	2026-11-30 15:30:11
@@ -12,6 +12,7 @@

 type FakePage = {
   annotations?: Array<object>;
+  images?: Array<[width: number, height: number]>;
   layer: string;
   layout?: Array<[x: number, y: number]>;
   legibility?: TextReading["legibility"];
@@ -37,6 +38,13 @@

 const TYPED = [2, 0, 0, -2, 0, 400];

+const OPS = vi.hoisted(() => ({
+  paintImageMaskXObject: 83,
+  paintImageXObject: 85,
+  paintImageXObjectRepeat: 88,
+  paintInlineImageXObject: 86,
+}));
+
 vi.mock("#pdfjs-worker", () => {
   Object.assign(globalThis, { pdfjsWorker: {} });

@@ -61,6 +69,11 @@
             events.push(`cleanup:${String(number)}`);
           },
           getAnnotations: () => Promise.resolve(page.annotations ?? []),
+          getOperatorList: () =>
+            Promise.resolve({
+              argsArray: (page.images ?? []).map(([width, height]) => ["img", width, height]),
+              fnArray: (page.images ?? []).map(() => OPS.paintImageXObject),
+            }),
           getTextContent: () => {
             events.push(`text:${String(number)}`);

@@ -90,6 +103,7 @@
       numPages: state.pages.length,
     }),
   }),
+  OPS,
 }));

 vi.mock("pdf-lib", () => ({
@@ -629,7 +643,74 @@
     );
   });
 });
+
+describe("a typed page that also paints a picture", () => {
+  const LONG =
+    "Fatura para o cliente em Recife com telefone e endereco e conta e data e mais palavras";
+
+  const pictured = (images: Array<[number, number]>, scanned: Array<string>): FakePage => ({
+    images,
+    layer: LONG,
+    scanned,
+  });

+  beforeEach(() => {
+    state.layerTransform = TYPED;
+  });
+
+  it("is recognised as well, so a name only the picture shows is covered", async () => {
+    state.pages = [pictured([[1600, 500]], ["Titular", "Ana", "Lima"])];
+
+    const { redactionCount } = await run(naming("Ana Lima"));
+
+    expect(fixedWords).toHaveBeenCalledOnce();
+    expect(redactionCount).toBe(1);
+    expect(state.painted).toHaveLength(1);
+  });
+
+  it("still puts its own text layer back as what stayed visible", async () => {
+    state.pages = [pictured([[1600, 500]], ["Titular", "Ana", "Lima"])];
+
+    await run(naming("Ana Lima"));
+
+    expect(state.drawn[0]).toContain("Fatura");
+    expect(state.drawn[0]).not.toContain("Titular");
+  });
+
+  it("is left to its text layer when the picture is too small to hold a line of text", async () => {
+    state.pages = [pictured([[120, 40]], ["Titular", "Ana", "Lima"])];
+
+    await run(naming("Ana Lima"));
+
+    expect(fixedWords).not.toHaveBeenCalled();
+  });
+});
+
+describe("a page whose text layer is too thin to trust", () => {
+  beforeEach(() => {
+    state.layerTransform = TYPED;
+  });
+
+  it("still has that layer read, so words no recogniser can see are covered", async () => {
+    state.pages = [{ layer: "Prepared for Ana Lima", scanned: [] }];
+
+    const { redactionCount, warnings } = await run(naming("Ana Lima"));
+
+    expect(redactionCount).toBe(1);
+    expect(state.copied).toEqual([]);
+    expect(state.painted.length).toBeGreaterThan(0);
+    expect(warnings).not.toContain("warning.noText");
+  });
+
+  it("is still copied when neither reading holds anything to cover", async () => {
+    state.pages = [{ layer: "Prepared for the client", scanned: [] }];
+
+    await run(naming("Ana Lima"));
+
+    expect(state.copied).toEqual([0]);
+  });
+});
+
 describe("the pdf.js resources it holds", () => {
   it("are released page by page and as a document at the end of the pass", async () => {
     state.pages = [page("Invoice total due"), page("Signed by Ana Lima")];
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf` → all pass.

### Step 6: Run the output tests with OCR

**Verify**: `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ all pass, none skipped.

**Verify**: `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact test` → all pass.
This also runs the repo's older OCR suite
(`src/node/redact-path.integration.test.ts`), which must still pass.

### Step 7: Correct the README

`README.md` describes PDF reading in a way the code stopped matching when
plan 004 landed. Fix these passages and nothing else, in the README's plain
style:

1. Under "### Reading documents", replace the sentence that begins
   `A PDF's own text layer is read only to sample a language;` with:

   > A page whose text layer says enough is read from that layer, and a page
   > whose layer is thin or missing is rendered and recognised instead. A thin
   > layer is still read, and a typed page that carries a picture large enough
   > to hold text is recognised as well, so nothing on a page goes out unread.

2. In the `<details>` block titled "PDF", replace the paragraph that begins
   `Each page is rendered at twice its point size onto an` with:

   > A page with a full text layer is read from it, each word placed by the
   > measured width of the text before it. A page without one is rendered at
   > twice its point size onto an `OffscreenCanvas` and recognised.

**Verify**: `pnpm format:check` → exit 0

### Step 8: Run the gates

**Verify**, each must exit 0:

- `pnpm --filter @repo/redact test`
- `pnpm typecheck`
- `pnpm exec oxlint .`
- `pnpm format:check` (if it fails, run `pnpm format` and re-check)
- `pnpm fallow:dead`

## Test plan

- 2 output tests behind `OCR_PIPELINE_TEST` (Step 1): a name shown only by a
  picture on a typed page is painted over; words in a hidden text layer are
  gone from the output.
- 7 unit tests for `paintsReadableImage` (Step 3).
- 5 unit tests in `redact.test.ts` (Step 5): a typed page with a large picture
  is recognised and covered; its own text layer still feeds the rebuilt layer;
  a small picture does not trigger recognition; a thin layer is read and
  covered; a thin-layer page with nothing to cover is still copied.
- Every test that existed before this plan passes. The only edits to existing
  test code are the additions to the fake pdf.js in the Step 5 diff.

## Done criteria

- [ ] `pnpm --filter @repo/redact test` exits 0
- [ ] `OCR_PIPELINE_TEST=1 pnpm --filter @repo/redact test` exits 0
- [ ] `grep -n "paintsReadableImage" packages/redact/src/pdf/index.ts` returns 2
      matches (the import and the call)
- [ ] `pnpm typecheck`, `pnpm exec oxlint .`, `pnpm format:check` and
      `pnpm fallow:dead` all exit 0
- [ ] No files outside the in-scope list are modified (`git status --short`)
- [ ] `plans/README.md` status row for 011 updated

## STOP conditions

Stop and report back (do not improvise) if:

- The drift check finds no `pageOf` or `annotationSurface` in
  `packages/redact/src/pdf/index.ts`. Plan 010 has not landed, and the diffs in
  this plan will not apply.
- The Step 4 or Step 5 diff does not apply.
- After Step 5 an existing unit test fails. Do not change an existing
  expectation; report which test and why.
- The OCR run cannot download its language file (no network). Report that the
  two gated tests could not be run; do not mark the plan done.
- In Step 6 the picture test fails on the pixel share (`toBeLessThan(0.02)`)
  by a small margin. Report the measured value. Do not raise the threshold
  yourself.
- `OPS.paintImageXObject` is undefined in the installed pdf.js.

## Maintenance notes

- **Cost:** a typed page that paints a picture of 40,000 pixels or more is now
  rendered and recognised, which adds a few seconds for that page. A document
  with a large letterhead image on every page pays that on every page.
  `MIN_IMAGE_PIXELS` in `page-images.ts` is the dial. It counts the image's own
  pixels, not its size on the page, so a small logo stored at high resolution
  also triggers it. If that proves costly, measure the picture's area on the
  page by tracking the transform operators that precede it.
- **Deferred: garbled text layers.** A page whose fonts carry a wrong character
  map has a full text layer that reads as nonsense. The detector finds nothing
  in it, the page is copied, and the readable glyphs stay. Recognising such a
  page would fix it, but telling nonsense from real text needs a heuristic
  measured on real files.
- **Deferred: OCR words under confidence 60** are dropped from both detection
  and painting (`packages/redact/src/ocr/read-text.ts`). A name read at 55
  stays visible with no warning unless over a quarter of the page is affected.
- When a typed page is also recognised, the recognised text is not part of the
  verification pass, because only the first reading is. A reviewer changing
  the reading order must keep the full text layer first on such pages.
