# Plan 010: Form fields, comments and links never leave a redacted PDF unread

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat f07a4d2..HEAD -- packages/redact/src/pdf/index.ts packages/redact/src/pdf/redact.test.ts`
> If either file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED
- **Depends on**: plans/008-read-redacted-pdf-back.md
- **Category**: bug
- **Planned at**: commit `f07a4d2`, 2026-11-30

## Why this matters

A PDF carries text outside its page content: the value typed into a form
field, the body and author of a comment, the address behind a link. localveil
reads only the page's text layer (`getTextContent`), so none of that is ever
shown to the detector. Two things then go wrong, both reproduced at commit
`f07a4d2`:

- A page where nothing was detected is copied into the output as it is. Its
  annotations come with it. A PDF with a form field holding a name, and a PDF
  with a sticky-note comment naming a person and a phone number, both came back
  with `redactionCount=0`, no warnings and the name still in the file.
- A page that is painted is rendered with the form values drawn in, and nothing
  covers them. A field holding a name came back with the name fully visible in
  the image.

After this plan, what annotations say is read and sent to the detector, a
detected annotation is painted out whole, and a page that has any annotation is
always painted instead of copied, which leaves the annotation objects behind.
The change was applied temporarily and measured: all 375 existing tests in
`@repo/redact` pass with it, plus 16 new ones, three of which fail without it.

## Current state

- `packages/redact/src/pdf/index.ts` — the PDF redactor. `readPages` reads each
  page; `applyPdf` writes the output.
- `packages/redact/src/pdf/redact.test.ts` — its unit tests. They replace
  `#pdfjs` and `pdf-lib` with fakes through `vi.mock`.
- `packages/redact/src/page/page-surface.ts` — `surfaceOf(words)` turns words
  with boxes into a `PageSurface` (`{ text, words }`); `coverUnit(readings,
decisions)` returns the rectangles to paint from every reading of a page.
- `packages/redact/src/pipeline/analysis.ts` — `analyseUnits`. A page is either
  one `PageSurface` or `{ readings: [...] }`. Every reading is sent to the
  detector, and every reading's detections are painted.
- `packages/redact/src/node/redacted-output.integration.test.ts` — created by
  plan 008. It has `pdfOf`, `textOf`, `pixelsOf`, `differingBox`,
  `lightPixelsIn`, `filler`, `openPdf`, `tagging`, the `redacted` helper inside
  the `describe`, the type `Draw` and the constant `NAME`.

How a page is read today:

```ts
// packages/redact/src/pdf/index.ts:147-189
const scanned = await withPage(pdf, number, async (proxy, viewport) => {
  const content = await proxy.getTextContent();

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
    return { found: true, language: layerLanguage, page: surfaceOf(typed), readings: 1 };
  }

  onProgress("stage.rendering", done);

  const canvas = await render(proxy, viewport);

  onProgress("stage.recognising", done);

  const reading = await read(canvas, layerLanguage);

  if (reading.legibility === "unreadable") {
    warnings.add("warning.lowConfidence");
  }

  const scan = scanOf(reading);

  return {
    found: reading.legibility !== "blank",
    language: layerLanguage ?? reading.language,
    page: scan,
    readings: scan.readings.length,
  };
});
```

How a page with nothing to cover is copied today:

```ts
// packages/redact/src/pdf/index.ts:258-264
const { rects, visible } = coverUnit(readings, decisions);

survived.push(...visible);

if (rects.length === 0 && (await copyPage(number))) {
  continue;
}
```

Facts about the libraries, checked in `node_modules` at this commit:

- pdf.js `page.getAnnotations()` returns an array of plain objects. Observed
  shapes: a form field is `{ subtype: "Widget", rect: [71.5, 599.5, 272.5,
620.5], fieldValue: "Maria Souza" }`; a comment is `{ subtype: "Text", rect:
[72, 558, 94, 580], contentsObj: { str: "Reviewer note: ..." } }`. A comment's
  author is in `titleObj.str` and a link's target in `url`. `rect` is in PDF
  page units, not canvas pixels.
- pdf.js 6.3's viewport has `convertToViewportPoint(x, y)`, which returns
  `[x, y]` in canvas pixels. It has no `convertToViewportRectangle`.
- pdf.js renders annotations by default (`annotationMode` defaults to
  `AnnotationMode.ENABLE`), so a form field's value is drawn into the page
  image. Leave that as it is: the value has to be visible for an undetected
  field to look like the source, and a detected one is painted over.
- pdf-lib `copyPages` copies the page's `/Annots` along with the page.

Repo conventions that apply (from `AGENTS.md`):

- kebab-case filenames; `type` not `interface`; arrow functions; exports at the
  end of the file.
- Comments explain WHY only. Never write a comment that narrates what the code
  does.
- Relative imports have no file extension.
- pdf.js is imported as `#pdfjs`, and `vi.mock` names `#pdfjs`, never
  `pdfjs-dist`.
- The linter rejects a function that returns `unknown`, a parameter typed
  `object`, and an unexplained `as` cast. The file in Step 2 already satisfies
  it; keep its shape.

## Commands you will need

Node 24 is required (`node -v` must print `v24.*`).

| Purpose        | Command                                                                                   | Expected on success |
| -------------- | ----------------------------------------------------------------------------------------- | ------------------- |
| Install        | `pnpm install`                                                                            | exit 0              |
| Output tests   | `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts` | all pass            |
| PDF unit tests | `pnpm --filter @repo/redact exec vitest run src/pdf`                                      | all pass            |
| Package tests  | `pnpm --filter @repo/redact test`                                                         | all pass            |
| Typecheck      | `pnpm typecheck`                                                                          | exit 0              |
| Lint           | `pnpm exec oxlint .`                                                                      | exit 0, no errors   |
| Format check   | `pnpm format:check`                                                                       | exit 0              |
| Format fix     | `pnpm format`                                                                             | rewrites files      |
| Dead code      | `pnpm fallow:dead`                                                                        | exit 0              |

## Scope

**In scope** (the only files you should create or modify):

- `packages/redact/src/pdf/annotations.ts` (create)
- `packages/redact/src/pdf/annotations.test.ts` (create)
- `packages/redact/src/pdf/index.ts`
- `packages/redact/src/pdf/redact.test.ts`
- `packages/redact/src/node/redacted-output.integration.test.ts`
- `README.md` (the two sentences named in Step 6 only)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/redact/src/pipeline/analysis.ts` and
  `packages/redact/src/page/page-surface.ts`. The existing "several readings of
  one page" mechanism already does what is needed.
- Stripping `/Annots` from a copied page with pdf-lib. Painting the page is the
  simpler, safer way to leave annotations behind.
- A new warning key. Adding one touches three message catalogues and the web
  app.
- File attachments embedded at document level. The output is built with
  `PDFDocument.create()`, so they are already not carried over.

## Git workflow

- Branch: `fix/pdf-annotations-read`
- Message style is conventional commits, as in `git log`:
  `fix: name a redacted image after the format it was written in`.
  Use: `fix(redact): read what a PDF's annotations say and never copy them out`
- Never add AI attribution to commits. Do NOT push or open a PR unless the
  operator instructed it.

## Steps

### Step 1: Add the failing output tests

In `packages/redact/src/node/redacted-output.integration.test.ts`:

1. Extend the pdf-lib import with `PDFName` and `PDFString`, keeping the names
   in alphabetical order (the formatter and linter expect it), for example
   `import { PDFDocument, PDFName, PDFString, StandardFonts } from "pdf-lib";`.
   If plan 009 already added `degrees`, keep it.
2. Add these two page builders before `pdfOf`:

```ts
const withField =
  (value: string): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const field = sheet.doc.getForm().createTextField("applicant.name");

    field.setText(value);
    field.addToPage(sheet, { font, height: 20, width: 200, x: 72, y: 600 });
  };

const commented =
  (contents: string): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    const { context } = sheet.doc;

    const note = context.register(
      context.obj({
        Contents: PDFString.of(contents),
        Rect: [72, 560, 92, 580],
        Subtype: "Text",
        Type: "Annot",
      }),
    );

    sheet.node.set(PDFName.of("Annots"), context.obj([note]));
  };
```

3. Add this helper before `pixelsOf`:

```ts
const annotationsOf = async (bytes: Uint8Array, number: number) => {
  const pdf = await openPdf(bytes);
  const page = await pdf.getPage(number);
  const annotations: Array<unknown> = await page.getAnnotations();

  return annotations;
};
```

4. Add these three tests inside the `describe` block, before the
   title-and-author test:

```ts
it("paints out a form field whose value the detector tagged", async () => {
  const source = await pdfOf(withField(NAME));
  const { bytes, redactionCount } = await redacted("field.pdf", source);
  const empty = await pdfOf(withField(""));
  const box = differingBox(await pixelsOf(source, 1), await pixelsOf(empty, 1));

  expect(redactionCount).toBe(1);
  expect(box.x1).toBeGreaterThan(box.x0);
  expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
  expect(await annotationsOf(bytes, 1)).toEqual([]);
  expect(new TextDecoder("latin1").decode(bytes)).not.toContain(NAME);
});

it("leaves no comment behind when the detector tagged what it says", async () => {
  const { bytes, redactionCount } = await redacted(
    "comment.pdf",
    await pdfOf(commented(`Reviewer note: call ${NAME} back`)),
  );

  expect(redactionCount).toBe(1);
  expect(await annotationsOf(bytes, 1)).toEqual([]);
  expect(new TextDecoder("latin1").decode(bytes)).not.toContain(NAME);
});

it("leaves no comment behind when the detector tagged nothing on the page", async () => {
  const { bytes } = await redacted(
    "untagged-comment.pdf",
    await pdfOf(commented("Reviewer note: call the client back")),
  );

  expect(await annotationsOf(bytes, 1)).toEqual([]);
  expect(await textOf(bytes, 1)).toContain("agreement");
  expect(new TextDecoder("latin1").decode(bytes)).not.toContain("Reviewer");
});
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ exactly 3 failures, the three tests just added. If they pass before you
change the source, STOP.

### Step 2: Create the annotation reader

Create `packages/redact/src/pdf/annotations.ts` with exactly this content:

```ts
import type { PageSurface } from "../page/page-surface";
import { surfaceOf } from "../page/page-surface";
import type { Bbox, WordInput } from "../pipeline/types";

type AnnotationSurface = PageSurface & { annotations: true };

type AnnotationViewport = { convertToViewportPoint: (x: number, y: number) => Array<unknown> };

const stringsOf = (value: unknown): Array<string> => {
  if (typeof value === "string") {
    return [value];
  }

  return Array.isArray(value) ? value.flatMap(stringsOf) : [];
};

const strOf = (value: unknown): Array<string> =>
  typeof value === "object" && value !== null && "str" in value ? stringsOf(value.str) : [];

/* What an annotation says lives outside the page's text: a comment's body and its author, the value
   typed into a form field, the address a link opens. */
const textsOf = (annotation: unknown): Array<string> => {
  if (typeof annotation !== "object" || annotation === null) {
    return [];
  }

  return [
    ...("contentsObj" in annotation ? strOf(annotation.contentsObj) : []),
    ...("titleObj" in annotation ? strOf(annotation.titleObj) : []),
    ...("fieldValue" in annotation ? stringsOf(annotation.fieldValue) : []),
    ...("url" in annotation ? stringsOf(annotation.url) : []),
  ];
};

const numberAt = (values: ReadonlyArray<unknown>, index: number) => {
  const value = values[index];

  return typeof value === "number" ? value : Number.NaN;
};

const boxOf = (annotation: unknown, viewport: AnnotationViewport): Bbox | undefined => {
  if (
    typeof annotation !== "object" ||
    annotation === null ||
    !("rect" in annotation) ||
    !Array.isArray(annotation.rect)
  ) {
    return undefined;
  }

  const rect: ReadonlyArray<unknown> = annotation.rect;
  const from = viewport.convertToViewportPoint(numberAt(rect, 0), numberAt(rect, 1));
  const to = viewport.convertToViewportPoint(numberAt(rect, 2), numberAt(rect, 3));
  const xs = [numberAt(from, 0), numberAt(to, 0)];
  const ys = [numberAt(from, 1), numberAt(to, 1)];

  return [...xs, ...ys].every(Number.isFinite)
    ? { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) }
    : undefined;
};

/* Every word of an annotation carries the annotation's whole rectangle, so one detected word covers
   all of it: a form field is painted out entire, not letter by letter from a guess at its layout. */
const wordsOf = (annotation: unknown, viewport: AnnotationViewport): Array<WordInput> => {
  const bbox = boxOf(annotation, viewport);

  if (bbox === undefined) {
    return [];
  }

  return textsOf(annotation).flatMap((text) =>
    text.split(/\s+/v).flatMap((word) => (word.length === 0 ? [] : [{ bbox, text: word }])),
  );
};

const annotationSurface = (
  annotations: ReadonlyArray<unknown>,
  viewport: AnnotationViewport,
): AnnotationSurface | undefined =>
  annotations.length === 0
    ? undefined
    : {
        ...surfaceOf(annotations.flatMap((annotation) => wordsOf(annotation, viewport))),
        annotations: true,
      };

const isAnnotationSurface = (reading: PageSurface) =>
  "annotations" in reading && reading.annotations === true;

export { annotationSurface, isAnnotationSurface };
```

Every word of one annotation gets the annotation's whole rectangle as its box.
That is deliberate: when the detector tags any word in a field, the whole field
is painted out, without guessing where each letter sits inside it.

**Verify**: `pnpm --filter @repo/redact exec tsc --noEmit` → exit 0

### Step 3: Unit-test the reader

Create `packages/redact/src/pdf/annotations.test.ts` with exactly this content:

```ts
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
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/annotations.test.ts`
→ `Tests  10 passed (10)`

### Step 4: Read annotations with each page, and never copy an annotated page

Apply this change to `packages/redact/src/pdf/index.ts`. It is the exact diff
that was measured:

```diff
diff --git a/packages/redact/src/pdf/index.ts b/packages/redact/src/pdf/index.ts
index 53152fb..160ea24 100644
--- a/packages/redact/src/pdf/index.ts
+++ b/packages/redact/src/pdf/index.ts
@@ -13,6 +13,7 @@ import { analyseUnits } from "../pipeline/analysis";
 import type { Redactor, StageProgress, WarningKey, WordInput } from "../pipeline/types";
 import { toArrayBuffer } from "../transport/zip";

+import { annotationSurface, isAnnotationSurface } from "./annotations";
 import { OffscreenCanvasFactory } from "./canvas-factory";
 import { NoFilterFactory } from "./filter-factory";
 import { textLayerWords } from "./text-layer";
@@ -126,6 +127,14 @@ const render = async (page: PdfPage, viewport: PdfViewport) => {
   return canvas;
 };

+/* A page read once keeps the identity typed text has, a detection where it sits; a page with more
+   than one reading is a set of alternatives like a scan. */
+const pageOf = (readings: Array<PageSurface>) => {
+  const [only] = readings;
+
+  return readings.length === 1 && only !== undefined ? only : { readings };
+};
+
 const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>
   withPdf(file, async (pdf) => {
     onProgress("stage.reading");
@@ -146,6 +155,8 @@ const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>

       const scanned = await withPage(pdf, number, async (proxy, viewport) => {
         const content = await proxy.getTextContent();
+        const noted = annotationSurface(await proxy.getAnnotations(), viewport);
+        const extras = noted === undefined ? [] : [noted];

         const layerText = content.items
           .map((item) => ("str" in item ? item.str : ""))
@@ -163,7 +174,12 @@ const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>
         );

         if (typed.length >= MIN_LAYER_WORDS) {
-          return { found: true, language: layerLanguage, page: surfaceOf(typed), readings: 1 };
+          return {
+            found: true,
+            language: layerLanguage,
+            page: pageOf([surfaceOf(typed), ...extras]),
+            readings: 1 + extras.length,
+          };
         }

         onProgress("stage.rendering", done);
@@ -178,13 +194,13 @@ const readPages = (file: File, read: ReadText, onProgress: StageProgress) =>
           warnings.add("warning.lowConfidence");
         }

-        const scan = scanOf(reading);
+        const passes = [...scanOf(reading).readings, ...extras];

         return {
           found: reading.legibility !== "blank",
           language: layerLanguage ?? reading.language,
-          page: scan,
-          readings: scan.readings.length,
+          page: { readings: passes },
+          readings: passes.length,
         };
       });

@@ -259,7 +275,9 @@ const applyPdf: Redactor["apply"] = async ({ analysis, decisions, file, onProgre

       survived.push(...visible);

-      if (rects.length === 0 && (await copyPage(number))) {
+      /* A copied page keeps its annotations: the comment, the value typed into a field, the file
+         attached to it. Painting is the only way out that leaves them behind. */
+      if (rects.length === 0 && !readings.some(isAnnotationSurface) && (await copyPage(number))) {
         continue;
       }

```

What it does:

- Each page's annotations become one more reading of that page, marked
  `annotations: true`. `analyseUnits` sends its text to the detector like any
  other reading, and `coverUnit` paints its detections.
- `pageOf` keeps a page with a single reading exactly as it was (a bare
  `PageSurface`), so pages without annotations behave as before.
- In `applyPdf`, a page whose readings include an annotation surface is never
  copied. It is rendered and embedded as an image, which is what drops the
  annotation objects from the output.

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/redact.test.ts`
→ every test FAILS with an error about `getAnnotations` not being a function.
That is expected: the fake pdf.js page has no such method yet. Step 5 adds it.

### Step 5: Teach the fake pdf.js about annotations, and test the new rule

Apply this change to `packages/redact/src/pdf/redact.test.ts`:

```diff
diff --git a/packages/redact/src/pdf/redact.test.ts b/packages/redact/src/pdf/redact.test.ts
index 6dc0a26..49bb64b 100644
--- a/packages/redact/src/pdf/redact.test.ts
+++ b/packages/redact/src/pdf/redact.test.ts
@@ -11,6 +11,7 @@ import type { FileStageKey } from "../pipeline/stages";
 import type { StageProgress } from "../pipeline/types";

 type FakePage = {
+  annotations?: Array<object>;
   layer: string;
   layout?: Array<[x: number, y: number]>;
   legibility?: TextReading["legibility"];
@@ -59,6 +60,7 @@ vi.mock("#pdfjs", () => ({
           cleanup: () => {
             events.push(`cleanup:${String(number)}`);
           },
+          getAnnotations: () => Promise.resolve(page.annotations ?? []),
           getTextContent: () => {
             events.push(`text:${String(number)}`);

@@ -71,7 +73,12 @@ vi.mock("#pdfjs", () => ({
               styles: {},
             });
           },
-          getViewport: () => ({ height: 200, transform: state.layerTransform, width: 400 }),
+          getViewport: () => ({
+            convertToViewportPoint: (x: number, y: number) => [x, y],
+            height: 200,
+            transform: state.layerTransform,
+            width: 400,
+          }),
           render: ({ canvasContext }: { canvasContext: { canvas: object } }) => {
             events.push(`render:${String(number)}`);
             rendered.set(canvasContext.canvas, page);
@@ -320,6 +327,36 @@ describe("pages without redactions", () => {
   });
 });

+describe("a page that carries annotations", () => {
+  const NOTE = { contentsObj: { str: "call Rui Costa back" }, rect: [0, 0, 20, 20] };
+
+  it("is painted rather than copied, even with nothing to cover", async () => {
+    state.pages = [{ ...page("Invoice total due"), annotations: [NOTE] }];
+
+    await run();
+
+    expect(state.copied).toEqual([]);
+    expect(state.drawn).toHaveLength(1);
+  });
+
+  it("is covered where the annotation says a name the page does not", async () => {
+    state.pages = [{ ...page("Invoice total due"), annotations: [NOTE] }];
+
+    const { redactionCount } = await run(naming("Rui Costa"));
+
+    expect(redactionCount).toBe(1);
+    expect(state.painted).toHaveLength(1);
+  });
+
+  it("leaves the page beside it to be copied", async () => {
+    state.pages = [{ ...page("Invoice total due"), annotations: [NOTE] }, page("Thank you")];
+
+    await run();
+
+    expect(state.copied).toEqual([1]);
+  });
+});
+
 describe("the check on the output", () => {
   it("warns when the detector still finds personal data in what stayed visible", async () => {
     const answers = [[], [{ end: 20, label: "private_person" as const, score: 0.9, start: 12 }]];
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf` → all pass.

**Verify**: `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ all pass, including the three tests from Step 1.

### Step 6: Correct the README

`README.md` says under "Privacy" and in the PDF section that pages are
rasterised. Since plan 004 a page with nothing to cover is copied instead, and
after this plan a page with annotations is always painted. Find the paragraph
that begins `A redacted PDF is rasterised rather than annotated.` (under
"## Formats") and add one sentence after it, in the README's plain style:

> A page with nothing to cover is copied as it is, unless it carries a form
> field, a comment or a link: what those say is read like the rest of the page,
> and the page is rebuilt as an image so none of them travel with it.

Change nothing else in the README.

**Verify**: `pnpm format:check` → exit 0

### Step 7: Run the gates

**Verify**, each must exit 0:

- `pnpm --filter @repo/redact test`
- `pnpm typecheck`
- `pnpm exec oxlint .`
- `pnpm format:check` (if it fails, run `pnpm format` and re-check)
- `pnpm fallow:dead`

## Test plan

- 3 output tests (Step 1): a detected form field is painted out and its pixels
  are black; a comment is gone whether or not the detector tagged it.
- 10 unit tests for `annotationSurface` and `isAnnotationSurface` (Step 3).
- 3 unit tests in `redact.test.ts` (Step 5): an annotated page is painted, not
  copied; a name only the annotation says is covered; the page beside it is
  still copied.
- All 375 tests that existed in `@repo/redact` at `f07a4d2` pass. The only
  edits to existing test code are the three additions to the fake page in the
  Step 5 diff.

## Done criteria

- [ ] `pnpm --filter @repo/redact test` exits 0
- [ ] `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
      passes with 3 more tests than before this plan
- [ ] `grep -n "isAnnotationSurface" packages/redact/src/pdf/index.ts` returns 2
      matches (the import and the copy guard)
- [ ] `pnpm typecheck`, `pnpm exec oxlint .`, `pnpm format:check` and
      `pnpm fallow:dead` all exit 0
- [ ] No files outside the in-scope list are modified (`git status --short`)
- [ ] `plans/README.md` status row for 010 updated

## STOP conditions

Stop and report back (do not improvise) if:

- `packages/redact/src/node/redacted-output.integration.test.ts` does not
  exist. Plan 008 has not landed.
- The Step 4 diff does not apply because `readPages` or `applyPdf` no longer
  matches the "Current state" excerpts.
- After Step 5 an existing unit test still fails. Do not change an existing
  expectation; report which test and why.
- `page.getAnnotations` or `viewport.convertToViewportPoint` does not exist in
  the installed pdf.js (`packages/redact/node_modules/pdfjs-dist`). The version
  has changed since this plan was written.
- The typecheck in Step 2 fails on `"annotations" in reading`. Report the
  error; do not add a type assertion to silence it.

## Maintenance notes

- **Cost:** a page with any annotation, including an ordinary link, is now
  always rebuilt as an image. A long document with links on every page loses
  the smaller, sharper output that copying gave it. If that matters in
  practice, the refinement is to copy the page and remove `/Annots` with
  pdf-lib when the annotation surface has no detections. That needs its own
  tests against real output.
- **An undetected form value stays visible** in the page image, exactly like
  any undetected word. It is no longer in the file as text.
- A reading marked `annotations: true` is never the first reading of a page, so
  it never feeds the rebuilt text layer or the verification pass. If the order
  of readings in `readPages` changes, re-check that.
- Plan 011 changes the same `withPage` callback in `readPages`. It is written
  against the code as this plan leaves it.
- A reviewer should run the three output tests against the parent commit and
  confirm they fail there.
