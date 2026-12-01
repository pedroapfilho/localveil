# Plan 008: A redacted PDF is read back from its own bytes in CI

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat f07a4d2..HEAD -- packages/redact/src/node packages/redact/src/pdf/index.ts`
> If any in-scope file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: tests
- **Planned at**: commit `f07a4d2`, 2026-11-30

## Why this matters

localveil's one promise is that a redacted file no longer contains the personal
data. For PDFs nothing in CI checks that on real output. The PDF redactor's unit
tests (`packages/redact/src/pdf/redact.test.ts`) mock both pdf.js and pdf-lib,
and the only suite that runs the real pipeline
(`packages/redact/src/node/redact-path.integration.test.ts`) is switched off
unless `OCR_PIPELINE_TEST` is set, and even then asserts only that the output
starts with `%PDF-` and that `redactionCount > 0`.

This plan adds one test file that builds small PDFs in memory, runs them through
the real pipeline, re-opens the output with real pdf.js, and asserts the name is
gone from the text layer, from the pixels and from the metadata. It needs no
model weights and no OCR, so it runs in the normal `pnpm test`. Plans 009, 010
and 011 fix real leaks in this code and each extends this file with the case it
fixes, so this must land first.

## Current state

- `packages/redact/src/node/redact-path.ts` — `redactPath(path, detect, onProgress)`
  reads a file from disk and runs the whole pipeline in Node. Returns
  `{ bytes, name, redactionCount, warnings }`.
- `packages/redact/src/node/canvas.ts` — `installCanvas()` installs
  `OffscreenCanvas` and friends from `@napi-rs/canvas` onto `globalThis`.
- `packages/redact/src/pdf/index.ts` — the PDF redactor. It exports
  `documentOptions(data: Uint8Array)`, the options object pdf.js needs in Node
  (font and canvas factories). A page whose text layer has 12 or more words
  (`MIN_LAYER_WORDS = 12`, line 23) is read from that layer and never sent to
  OCR. Every test PDF in this plan has at least 12 words per page for that
  reason: OCR would download Tesseract data, which CI must not do.
- `packages/redact/src/node/reading-order.integration.test.ts` — the exemplar to
  model the new file on. It is ungated, builds PDFs with pdf-lib, writes them to
  a temp directory and calls `redactPath`:

  ```ts
  // packages/redact/src/node/reading-order.integration.test.ts:19-29
  const pdfWith = async (placed: Array<Placed>) => {
    const document = await PDFDocument.create();
    const font = await document.embedFont(StandardFonts.Helvetica);
    const sheet = document.addPage([PAGE.width, PAGE.height]);

    for (const { at, text } of placed) {
      sheet.drawText(text, { font, size: SIZE, x: at[0], y: at[1] });
    }

    return document.save();
  };
  ```

- The current weak assertions, for reference (do not change them in this plan):

  ```ts
  // packages/redact/src/node/redact-path.integration.test.ts:31-40
  it("rebuilds a PDF with the name covered", async () => {
    const { bytes, redactionCount } = await redactPath(
      `${FIXTURES}sample.pdf`,
      tagging("John"),
      () => undefined,
    );

    expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
    expect(redactionCount).toBeGreaterThan(0);
  }, 600_000);
  ```

Repo conventions that apply (from `AGENTS.md`):

- kebab-case filenames; `type` not `interface`; arrow functions; exports at the
  end of the file.
- Comments explain WHY only. Never write a comment that narrates what the code
  does.
- Relative imports have no file extension.
- pdf.js is imported as `#pdfjs` and `#pdfjs-worker`, never as `pdfjs-dist`.
- Vitest collects `src/**/*.test.ts`. A file named `*.integration.test.ts` is
  collected like any other.

## Commands you will need

Node 24 is required (`node -v` must print `v24.*`).

| Purpose        | Command                                                                                   | Expected on success   |
| -------------- | ----------------------------------------------------------------------------------------- | --------------------- |
| Install        | `pnpm install`                                                                            | exit 0                |
| This test only | `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts` | `Tests  5 passed (5)` |
| Package tests  | `pnpm --filter @repo/redact test`                                                         | all pass              |
| Typecheck      | `pnpm typecheck`                                                                          | exit 0                |
| Lint           | `pnpm exec oxlint .`                                                                      | exit 0, no errors     |
| Format check   | `pnpm format:check`                                                                       | exit 0                |
| Format fix     | `pnpm format`                                                                             | rewrites files        |
| Dead code      | `pnpm fallow:dead`                                                                        | exit 0                |

## Scope

**In scope** (the only file you should create or modify, besides the index):

- `packages/redact/src/node/redacted-output.integration.test.ts` (create)
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/redact/src/pdf/index.ts` and every other non-test source file. This
  plan adds tests for behaviour that already works. It fixes nothing.
- `packages/redact/src/node/redact-path.integration.test.ts` — the gated suite.
- Tests for rotated pages, form fields, annotations or hidden text. Those cases
  leak today and belong to plans 009, 010 and 011. Adding them here would add
  failing tests.

## Git workflow

- Branch: `test/redacted-output-read-back`
- One commit. Message style is conventional commits, as in `git log`:
  `test: drop tests that cannot fail and serve a real port in the model worker test`.
  Use: `test: read a redacted PDF back from its own bytes`
- Never add AI attribution to commits. Do NOT push or open a PR unless the
  operator instructed it.

## Steps

### Step 1: Create the test file

Create `packages/redact/src/node/redacted-output.integration.test.ts` with
exactly this content. It was run against commit `f07a4d2` and all five tests
passed, with lint, format and typecheck clean.

```ts
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";

import type { Detect } from "@repo/redact-core";
import type { PDFFont, PDFPage } from "pdf-lib";
import { PDFDocument, StandardFonts } from "pdf-lib";
import { beforeAll, describe, expect, it } from "vitest";

import { documentOptions } from "../pdf/index";

import { installCanvas } from "./canvas";
import { redactPath } from "./redact-path";

const NAME = "Maria Souza";

const SCALE = 2;

const DARK = 60;

const SIZE = 11;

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

const filler: Draw = (sheet, font) => {
  for (const [index, line] of FILLER.entries()) {
    sheet.drawText(line, { font, size: SIZE, x: 72, y: 700 - index * 20 });
  }
};

const named: Draw = (sheet, font) => {
  filler(sheet, font);
  sheet.drawText(NAME, { font, size: SIZE, x: 200, y: 400 });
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

  it("drops the source document's title and author", async () => {
    const document = await PDFDocument.load(await pdfOf(named));

    document.setTitle(`Contract for ${NAME}`);
    document.setAuthor(NAME);

    const { bytes } = await redacted("metadata.pdf", await document.save());
    const written = await PDFDocument.load(bytes);

    expect(written.getTitle() ?? "").not.toContain("Maria");
    expect(written.getAuthor() ?? "").not.toContain("Maria");
    expect(new TextDecoder("latin1").decode(bytes)).not.toContain(NAME);
  });
});
```

How the pixel test works, so you can extend it later: `differingBox` renders the
page with the name and the same page without it, and the rectangle where the two
renders differ is where the name's glyphs are. That location comes from pdf.js
drawing the page, not from any geometry the redactor computed, so the check
cannot be fooled by the redactor being consistently wrong about where a word is.

**Verify**: `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ `Tests  5 passed (5)`

### Step 2: Run the gates

**Verify**, each must exit 0:

- `pnpm --filter @repo/redact test`
- `pnpm typecheck`
- `pnpm exec oxlint .`
- `pnpm format:check` (if it fails, run `pnpm format` and re-check)
- `pnpm fallow:dead`

### Step 3: Prove the tests can fail

A test that cannot fail is worthless. Temporarily break the redactor and confirm
the new tests notice, then undo it.

In `packages/redact/src/pdf/index.ts` find `paint(canvas, rects);` inside
`applyPdf` and comment that one line out. Run the test file.

**Verify**: the test "leaves every pixel under the name black" FAILS.

Then restore the file: `git checkout -- packages/redact/src/pdf/index.ts`

**Verify**: `git status --short` lists only the new test file, and the test file
passes again.

## Test plan

The five tests in the file are the deliverable:

1. The painted page's text layer contains neither word of the name and still
   contains the other words.
2. Every pixel inside the name's glyph box is black in the output.
3. In a two-page document, the page with nothing to cover keeps its text.
4. A name tagged only on page 1 is also covered on page 2 (the repeats layer).
5. The source's title and author are not carried into the output, and the
   name's bytes appear nowhere in the output file.

## Done criteria

- [ ] `packages/redact/src/node/redacted-output.integration.test.ts` exists and
      `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
      reports 5 passed
- [ ] `pnpm --filter @repo/redact test`, `pnpm typecheck`, `pnpm exec oxlint .`,
      `pnpm format:check` and `pnpm fallow:dead` all exit 0
- [ ] `git status --short` shows no modified file other than the new test file
      and `plans/README.md`
- [ ] `plans/README.md` status row for 008 updated

## STOP conditions

Stop and report back (do not improvise) if:

- Any of the five tests fails against unmodified source. That would be a real
  redaction bug this plan did not anticipate. Report the failing test and its
  output; do not weaken the assertion.
- The test run tries to reach the network or mentions Tesseract or
  `traineddata`. That means a test page fell under 12 text-layer words and went
  to OCR.
- Step 3's deliberate break does not make a test fail.

## Maintenance notes

- Plans 009 (rotated text), 010 (form fields and annotations) and 011 (thin text
  layers and embedded images) each add cases to this file. Keep `pdfOf`,
  `textOf`, `pixelsOf`, `differingBox` and `lightPixelsIn` general enough to
  reuse.
- The pixel check covers the whole glyph bounding box, including the space
  between two words. That works here because both words sit on one horizontal
  line and get one rectangle. For text that is not horizontal each word gets its
  own rectangle, so such tests must use a single-word target.
- This suite is the regression gate for replacing `pdf-lib` (last released in 2021) if that is ever done.
