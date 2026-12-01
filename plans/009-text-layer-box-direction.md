# Plan 009: A black box lands on a word whatever direction its text runs

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat f07a4d2..HEAD -- packages/redact/src/pdf/text-layer.ts packages/redact/src/pdf/text-layer.test.ts`
> If either file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: plans/008-read-redacted-pdf-back.md
- **Category**: bug
- **Planned at**: commit `f07a4d2`, 2026-11-30

## Why this matters

When a PDF page has a text layer, localveil places each black box from that
layer's geometry. The code assumes every run of text is horizontal on the
rendered page. For a page saved with `/Rotate 90`, `180` or `270` whose text
then displays sideways or upside down, or for any text drawn at an angle (a
vertical table header, a stamp, a watermark), the box is painted somewhere
else and the word stays fully readable. No warning is raised, because the
verification step decides what is "covered" from the same wrong geometry.

This was reproduced at commit `f07a4d2`: a PDF with a name on a page rotated 90
degrees came back with `redactionCount=1`, no warnings, the name fully visible
and a black bar painted in the margin. The fix below was applied temporarily
and measured: all 385 existing tests in `@repo/redact` pass, and five new tests
that fail without it pass with it.

## Current state

- `packages/redact/src/pdf/text-layer.ts` — turns pdf.js text-layer items into
  words with a bounding box in canvas pixels. `wordsIn` is the function to fix.
- `packages/redact/src/pdf/text-layer.test.ts` — its unit tests. They all use
  the unrotated viewport `[2, 0, 0, -2, 0, 400]`.
- `packages/redact/src/node/redacted-output.integration.test.ts` — created by
  plan 008. It has the helpers `pdfOf`, `textOf`, `pixelsOf`, `differingBox`,
  `lightPixelsIn`, `filler`, the type `Draw` and the constants `SIZE`, `SCALE`.

`placed` is a 6-number affine matrix `[a, b, c, d, e, f]`: the item's own
transform composed with the page viewport's. `(a, b)` is the direction the text
advances in, in canvas pixels; `(c, d)` is the direction "up" for the glyphs;
`(e, f)` is where the run starts. For an upright run on an unrotated page that
is `(a, b) = (s, 0)` and `(c, d) = (0, -s)`, because canvas y grows downward.

The code today reads only `e` and `f` and then assumes the upright case:

```ts
// packages/redact/src/pdf/text-layer.ts:81-107
  const height = Math.hypot(placed[2], placed[3]) || item.height * pageScale;
  const width = item.width * pageScale;
  const per = width / glyphs;
  const measured = measure(item.str, style.fontFamily);

  const offsetOf = (graphemes: number, text: string) =>
    measured > 0 ? (measure(text, style.fontFamily) / measured) * width : graphemes * per;

  const baseline = placed[5];

  const words: Array<WordInput> = [];
  let at = 0;
  let before = "";

  for (const piece of item.str.split(/(?<gap>\s+)/v)) {
    const length = countGraphemes(piece);

    if (piece.trim().length > 0) {
      words.push({
        bbox: {
          x0: placed[4] + offsetOf(at, before) - per * BLEED,
          x1: placed[4] + offsetOf(at + length, before + piece) + per * BLEED,
          y0: baseline - height * style.ascent,
          y1: baseline - height * style.descent,
        },
        text: piece,
      });
    }
```

Measured at `f07a4d2`, with glyph positions found by rendering (not by this
code), in canvas pixels `x0,y0,x1,y1`:

| Page `/Rotate` | Text angle | Where the glyphs are | Box today              | Box after the fix      |
| -------------- | ---------- | -------------------- | ---------------------- | ---------------------- |
| 0              | 0          | 401,768,523,784      | 394,764,529,789 covers | 394,764,529,789 covers |
| 90             | 0          | 799,401,815,523      | 794,380,929,405 misses | 795,394,820,529 covers |
| 180            | 0          | 700,799,822,815      | 818,780,953,805 misses | 695,795,830,820 covers |
| 270            | 0          | 768,700,784,822      | 778,804,913,829 misses | 764,695,789,830 covers |
| 0              | 90         | 384,660,400,782      | 394,764,529,789 misses | 380,655,405,790 covers |
| 0              | 30         | 394,714,506,782      | 394,764,529,789 misses | 385,702,514,791 covers |

The upright row is identical before and after. That is the invariant: output
for upright text must not change.

Repo conventions that apply (from `AGENTS.md`):

- kebab-case filenames; `type` not `interface`; arrow functions; exports at the
  end of the file.
- Comments explain WHY only. Never write a comment that narrates what the code
  does.
- Relative imports have no file extension.
- Do not keep backward-compatibility paths. Replace the old code; do not leave
  it beside the new.

## Commands you will need

Node 24 is required (`node -v` must print `v24.*`).

| Purpose               | Command                                                                                   | Expected on success               |
| --------------------- | ----------------------------------------------------------------------------------------- | --------------------------------- |
| Install               | `pnpm install`                                                                            | exit 0                            |
| Text-layer unit tests | `pnpm --filter @repo/redact exec vitest run src/pdf/text-layer.test.ts`                   | all pass                          |
| Output tests          | `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts` | `Tests  10 passed (10)` once done |
| Package tests         | `pnpm --filter @repo/redact test`                                                         | all pass                          |
| Typecheck             | `pnpm typecheck`                                                                          | exit 0                            |
| Lint                  | `pnpm exec oxlint .`                                                                      | exit 0, no errors                 |
| Format check          | `pnpm format:check`                                                                       | exit 0                            |
| Format fix            | `pnpm format`                                                                             | rewrites files                    |
| Dead code             | `pnpm fallow:dead`                                                                        | exit 0                            |

## Scope

**In scope** (the only files you should modify):

- `packages/redact/src/pdf/text-layer.ts`
- `packages/redact/src/pdf/text-layer.test.ts`
- `packages/redact/src/node/redacted-output.integration.test.ts`
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- `packages/redact/src/page/reading-order.ts`. It sorts words into reading
  order assuming horizontal lines, so sideways text reaches the detector in a
  scrambled order. That is a separate, larger problem (see Maintenance notes).
  Do not attempt it here.
- `packages/redact/src/page/page-surface.ts`. `uncovered` treats a word as
  hidden when any rectangle touches it. That is deliberate and tested ("drops a
  word a rect only clips"): it keeps a partly covered word out of the rebuilt
  text layer.
- `packages/redact/src/pdf/index.ts`.
- Vertical writing mode (the `vertical` flag pdf.js sets on some CJK fonts).

## Git workflow

- Branch: `fix/text-layer-box-direction`
- Message style is conventional commits, as in `git log`:
  `fix: name a redacted image after the format it was written in`.
  Use: `fix(redact): place a text-layer box along the direction its text runs`
- Never add AI attribution to commits. Do NOT push or open a PR unless the
  operator instructed it.

## Steps

### Step 1: Add the failing tests

In `packages/redact/src/node/redacted-output.integration.test.ts`:

1. Change the pdf-lib import to
   `import { degrees, PDFDocument, StandardFonts } from "pdf-lib";`
2. Add `const SURNAME = "Souza";` next to the other constants.
3. Add this detector after the existing `tagging`:

```ts
const taggingSurname: Detect = (text) => {
  const start = text.indexOf(SURNAME);

  return Promise.resolve(
    start === -1
      ? []
      : [{ end: start + SURNAME.length, label: "private_person" as const, score: 0.9, start }],
  );
};
```

4. Add this page builder before `pdfOf`:

```ts
const turned =
  (pageAngle: number, textAngle: number, withSurname: boolean): Draw =>
  (sheet, font) => {
    filler(sheet, font);

    if (withSurname) {
      sheet.drawText(SURNAME, { font, rotate: degrees(textAngle), size: SIZE, x: 200, y: 400 });
    }

    sheet.setRotation(degrees(pageAngle));
  };
```

5. Add this test inside the `describe` block, before the title-and-author test:

```ts
it.each([
  [90, 0],
  [180, 0],
  [270, 0],
  [0, 90],
  [0, 30],
])(
  "covers a word on a page turned %i degrees whose text is turned %i",
  async (pageAngle, textAngle) => {
    const source = await pdfOf(turned(pageAngle, textAngle, true));
    const file = path.join(directory, `turned-${String(pageAngle)}-${String(textAngle)}.pdf`);

    await writeFile(file, source);

    const { bytes, redactionCount } = await redactPath(file, taggingSurname, () => undefined);

    const blank = await pdfOf(turned(pageAngle, textAngle, false));
    const box = differingBox(await pixelsOf(source, 1), await pixelsOf(blank, 1));

    expect(redactionCount).toBe(1);
    expect(box.x1).toBeGreaterThan(box.x0);
    expect(lightPixelsIn(await pixelsOf(bytes, 1), box)).toBe(0);
    expect(await textOf(bytes, 1)).not.toContain(SURNAME);
  },
);
```

The target is one word on purpose. Words that are not on one horizontal line
each get their own rectangle, so the gap between two words is not painted, and
the pixel check covers the whole glyph box.

**Verify**: `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ `5 failed | 5 passed`. The five failures are the new "covers a word on a page
turned" tests. If they pass before you change the source, STOP.

### Step 2: Place each word by its four corners

Apply this change to `packages/redact/src/pdf/text-layer.ts`. It is the exact
diff that was measured:

```diff
diff --git a/packages/redact/src/pdf/text-layer.ts b/packages/redact/src/pdf/text-layer.ts
index 4d0af29..76ea02b 100644
--- a/packages/redact/src/pdf/text-layer.ts
+++ b/packages/redact/src/pdf/text-layer.ts
@@ -1,4 +1,6 @@
-import type { WordInput } from "../pipeline/types";
+import type { Bbox, WordInput } from "../pipeline/types";
+
+type Point = readonly [x: number, y: number];

 type Matrix = readonly [number, number, number, number, number, number];

@@ -64,6 +66,12 @@ const compose = (outer: Matrix, inner: Matrix): Matrix => [

 type Setting = { measure: MeasureText; pageScale: number; style: LayerStyle };

+const directionOf = (x: number, y: number, fallback: Point): Point => {
+  const length = Math.hypot(x, y);
+
+  return length === 0 ? fallback : [x / length, y / length];
+};
+
 /* A run only reports its total width, so each word is placed by how much of the run's measured width
    the text before it takes, the way pdf.js lays out its own text layer. Spacing by character count
    drifts with a proportional font and leaves letters past the box. */
@@ -86,7 +94,35 @@ const wordsIn = (
   const offsetOf = (graphemes: number, text: string) =>
     measured > 0 ? (measure(text, style.fontFamily) / measured) * width : graphemes * per;

-  const baseline = placed[5];
+  /* A run advances along its own baseline and rises along its own up axis, and neither is the
+     canvas's once the page or the text is turned. The box is whatever upright rectangle holds the
+     word's four corners. */
+  const along = directionOf(placed[0], placed[1], [1, 0]);
+  const up = directionOf(placed[2], placed[3], [0, -1]);
+
+  const cornerAt = (advance: number, rise: number): Point => [
+    placed[4] + along[0] * advance + up[0] * height * rise,
+    placed[5] + along[1] * advance + up[1] * height * rise,
+  ];
+
+  const boxOf = (from: number, to: number): Bbox => {
+    const corners = [
+      cornerAt(from, style.ascent),
+      cornerAt(from, style.descent),
+      cornerAt(to, style.ascent),
+      cornerAt(to, style.descent),
+    ];
+
+    const xs = corners.map(([x]) => x);
+    const ys = corners.map(([, y]) => y);
+
+    return {
+      x0: Math.min(...xs),
+      x1: Math.max(...xs),
+      y0: Math.min(...ys),
+      y1: Math.max(...ys),
+    };
+  };

   const words: Array<WordInput> = [];
   let at = 0;
@@ -97,12 +133,10 @@ const wordsIn = (

     if (piece.trim().length > 0) {
       words.push({
-        bbox: {
-          x0: placed[4] + offsetOf(at, before) - per * BLEED,
-          x1: placed[4] + offsetOf(at + length, before + piece) + per * BLEED,
-          y0: baseline - height * style.ascent,
-          y1: baseline - height * style.descent,
-        },
+        bbox: boxOf(
+          offsetOf(at, before) - per * BLEED,
+          offsetOf(at + length, before + piece) + per * BLEED,
+        ),
         text: piece,
       });
     }
```

**Verify**: `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
→ `Tests  10 passed (10)`

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/text-layer.test.ts`
→ all pass, with no existing expectation edited.

### Step 3: Add unit tests for the turned cases

In `packages/redact/src/pdf/text-layer.test.ts`, add a
`describe("a run that does not run left to right", ...)` block. Model the tests
on the existing ones in that file (they call `textLayerWords` with `STYLES`,
`VIEWPORT` and `byCharacter`). You need items with a rotated transform, which
the file's `item` helper cannot make, so build the item object inline:
`{ height: 10, str: "Ana", transform: [a, b, c, d, x, y], width: 30 }`.

Cover these, using the viewport `[2, 0, 0, -2, 0, 400]` unless stated:

1. Text turned 90 degrees, item transform `[0, 10, -10, 0, 100, 100]`: the box
   is taller than it is wide (`y1 - y0 > x1 - x0`).
2. Text turned 180 degrees, item transform `[-10, 0, 0, -10, 100, 100]`: the
   box extends to the left of the run's origin, which maps to canvas x = 200
   (`x0 < 200` and `x1 <= 200 + 10 + 0.01`, where 10 is half a glyph of bleed).
3. A page viewport rotated 90 degrees, `[0, 2, 2, 0, 0, 0]`, with an upright
   item `[10, 0, 0, 10, 100, 100]`: the box is taller than it is wide.
4. A degenerate transform `[0, 0, 0, 0, 100, 100]` yields a box whose four
   numbers all pass `Number.isFinite`.

If a number you derive disagrees with what the code returns, re-derive it
before touching the source: the source change in Step 2 is measured against
real PDFs and is the reference.

**Verify**: `pnpm --filter @repo/redact exec vitest run src/pdf/text-layer.test.ts`
→ all pass, including 4 new tests.

### Step 4: Run the gates

**Verify**, each must exit 0:

- `pnpm --filter @repo/redact test`
- `pnpm typecheck`
- `pnpm exec oxlint .`
- `pnpm format:check` (if it fails, run `pnpm format` and re-check)
- `pnpm fallow:dead`

## Test plan

- Five integration tests (Step 1): a word covered on pages rotated 90, 180 and
  270 degrees and for text drawn at 90 and 30 degrees, each asserting every
  pixel under the word is black and the word is gone from the text layer.
- Four unit tests (Step 3) on `textLayerWords`.
- Every existing test in `text-layer.test.ts` passes unedited. That is the
  check that upright output did not move.

## Done criteria

- [ ] `pnpm --filter @repo/redact exec vitest run src/node/redacted-output.integration.test.ts`
      reports 10 passed
- [ ] `git diff f07a4d2 -- packages/redact/src/pdf/text-layer.test.ts` shows
      only added lines (no existing expectation changed)
- [ ] `grep -n "const baseline = placed\[5\]" packages/redact/src/pdf/text-layer.ts`
      returns no matches
- [ ] `pnpm --filter @repo/redact test`, `pnpm typecheck`, `pnpm exec oxlint .`,
      `pnpm format:check` and `pnpm fallow:dead` all exit 0
- [ ] No files outside the in-scope list are modified (`git status --short`)
- [ ] `plans/README.md` status row for 009 updated

## STOP conditions

Stop and report back (do not improvise) if:

- `packages/redact/src/node/redacted-output.integration.test.ts` does not
  exist. Plan 008 has not landed.
- The new tests in Step 1 pass before the source change.
- Any existing test in `text-layer.test.ts` or `redact.test.ts` fails after
  Step 2. Upright geometry must be unchanged; do not edit an existing
  expectation to make it pass.
- The diff in Step 2 does not apply because `wordsIn` no longer matches the
  "Current state" excerpt.

## Maintenance notes

- **Deferred: reading order of sideways text.** `inReadingOrder` in
  `packages/redact/src/page/reading-order.ts` groups words into lines by their
  bottom edge. On a page whose text displays sideways the words reach the
  detector scrambled, so the model finds fewer names even though any name it
  does find is now covered correctly. The fix is to find the dominant text
  direction per page and sort in that frame. It needs its own plan and the eval
  harness.
- `rectsFor` in `page-surface.ts` merges words into one rectangle only when
  they share a horizontal line. For sideways text each word is its own
  rectangle and the space between two covered words stays unpainted. That
  exposes nothing, and it is why the tests use a one-word target.
- A reviewer should confirm no existing expectation in `text-layer.test.ts` was
  edited.
