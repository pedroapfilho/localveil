# Plan 012: The pattern layer stays fast, keeps IBANs and cards, and keeps whole addresses

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before moving to the
> next step. If anything in the "STOP conditions" section occurs, stop and
> report — do not improvise. When done, update the status row for this plan
> in `plans/README.md` — unless a reviewer dispatched you and told you they
> maintain the index.
>
> **Drift check (run first)**: `git diff --stat f07a4d2..HEAD -- packages/pii-detect/src/patterns.ts packages/pii-detect/src/tighten.ts`
> If either file changed since this plan was written, compare the
> "Current state" excerpts against the live code before proceeding; on a
> mismatch, treat it as a STOP condition.

## Status

- **Priority**: P1
- **Effort**: S
- **Risk**: LOW
- **Depends on**: none
- **Category**: bug
- **Planned at**: commit `f07a4d2`, 2026-11-30

## Why this matters

Beneath the detection model, localveil runs a pattern layer over every document:
regular expressions plus check-digit arithmetic for emails, CPFs, IBANs, card
numbers and so on. Three defects in it were measured at commit `f07a4d2`:

1. **The email pattern is quadratic.** On a long run of letters with no `@` it
   took 98 ms at 10,000 characters, 388 ms at 20,000 and 1,574 ms at 40,000.
   A megabyte of such text (a hex dump, a base64 blob, minified data) would
   freeze the detection worker for minutes.
2. **A valid IBAN or card number is dropped when something follows it.** The
   patterns are greedy, so `GB82 WEST 1234 5698 7654 32 BIC` is matched with
   ` BIC` attached and `4111 1111 1111 1111 12/29` with ` 12` attached. The
   whole match then fails its checksum and is discarded. Nothing shorter is
   tried, so the number gets no pattern span at all.
3. **A full address is shrunk to its street and number.** When the model tags
   `Av. Exemplo, 1000 - Bairro Falso, Cidade Teste` as an address and the
   street pattern verifies `Av. Exemplo, 1000` inside it, the model's span is
   thrown away and only the street part is covered. The neighbourhood and city
   stay readable.

The fix in this plan was applied temporarily and measured: all 240 existing
tests in `@repo/pii-detect` pass, the worst-case inputs take about 30 ms, and on
the eval corpus the exact-boundary address score goes from 66.7 to 93.3 recall
with every other table unchanged.

## Current state

- `packages/pii-detect/src/patterns.ts` — the pattern table `PATTERNS` and
  `patternSpans(text)`, which runs every pattern over the whole document.
- `packages/pii-detect/src/tighten.ts` — `tightenToVerified(found, verified, text)`.
  `found` are the model's spans, `verified` are the pattern spans. It exists so
  that a model span of `CNPJ 45.448.325/0001-70` is replaced by the verified
  number alone and the caption `CNPJ` stays readable.
- `packages/pii-detect/src/detector.ts:152` — the one caller:
  `return tightenToVerified(mergeChunkSpans(found), patternSpans(text), text);`
- Tests: `packages/pii-detect/src/patterns.test.ts` and
  `packages/pii-detect/src/tighten.test.ts`.

```ts
// packages/pii-detect/src/patterns.ts:4-8
type Pattern = {
  label: PiiLabel;
  matcher: RegExp;
  verify?: (value: string) => boolean;
};
```

```ts
// packages/pii-detect/src/patterns.ts:151-154, 165-169, 175-179
  {
    label: "private_email",
    matcher: /[\p{Letter}\p{Number}._%+\-]+@[\p{Letter}\p{Number}.\-]+\.\p{Letter}{2,}/giv,
  },
  ...
  {
    label: "account_number",
    matcher: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/gv,
    verify: isIban,
  },
  ...
  {
    label: "account_number",
    matcher: /\b(?:\d[ \-]?){12,18}\d\b/gv,
    verify: luhn,
  },
```

```ts
// packages/pii-detect/src/patterns.ts:212-231
const patternSpans = (text: string): Array<Span> => {
  const found: Array<Span> = [];

  for (const { label, matcher, verify } of PATTERNS) {
    for (const match of text.matchAll(matcher)) {
      const [start, end] = match.indices?.groups?.value ?? [
        match.index,
        match.index + match[0].length,
      ];

      if (verify !== undefined && !verify(text.slice(start, end))) {
        continue;
      }

      found.push({ end, label, score: 1, start });
    }
  }

  return absorbNested(found).toSorted((left, right) => left.start - right.start);
};
```

```ts
// packages/pii-detect/src/tighten.ts:5-23
const digitsIn = (value: string) => /\d/v.test(value);

const tightenToVerified = (
  found: Array<Span>,
  verified: Array<Span>,
  text: string,
): Array<Span> => [
  ...found.filter(
    (span) =>
      !verified.some(
        (exact) =>
          exact.label === span.label &&
          encloses(span, exact) &&
          !digitsIn(text.slice(span.start, exact.start)) &&
          !digitsIn(text.slice(exact.end, span.end)),
      ),
  ),
  ...verified,
];
```

The existing test style, to match:

```ts
// packages/pii-detect/src/patterns.test.ts:5-6, 57-59
const covered = (text: string) =>
  patternSpans(text).map(({ end, start }) => text.slice(start, end));

it("finds a card number", () => {
  expect(covered("card 4111 1111 1111 1111 exp")).toEqual(["4111 1111 1111 1111"]);
});
```

```ts
// packages/pii-detect/src/tighten.test.ts:6-7, 13-14, 17-19
const span = (start: number, end: number, score: number, label: Span["label"] = "account_number") =>
  ({ end, label, score, start }) satisfies Span;

const kept = (found: Array<Span>, verified: Array<Span>, text = TEXT) =>
  tightenToVerified(found, verified, text).map((entry) => text.slice(entry.start, entry.end));

it("drops a model span that only adds a label word to a verified number", () => {
  expect(kept([span(0, 23, 0.9)], [VERIFIED])).toEqual(["45.448.325/0001-70"]);
});
```

Repo conventions that apply (from `AGENTS.md`):

- `type` not `interface`; arrow functions; exports at the end of the file.
- Comments explain WHY only. Never write a comment that narrates what the code
  does.
- Regular expressions carry the `v` flag.
- Every value in tests and in `packages/eval/corpus` is invented. Never put a
  real person's data in a test. `4111 1111 1111 1111` and
  `GB82 WEST 1234 5698 7654 32` are the standard published test numbers the
  suite already uses.

## Commands you will need

Node 24 is required (`node -v` must print `v24.*`).

| Purpose                     | Command                               | Expected on success |
| --------------------------- | ------------------------------------- | ------------------- |
| Install                     | `pnpm install`                        | exit 0              |
| Package tests               | `pnpm --filter @repo/pii-detect test` | all pass            |
| Typecheck                   | `pnpm typecheck`                      | exit 0              |
| Lint                        | `pnpm exec oxlint .`                  | exit 0, no errors   |
| Format check                | `pnpm format:check`                   | exit 0              |
| Format fix                  | `pnpm format`                         | rewrites files      |
| Dead code                   | `pnpm fallow:dead`                    | exit 0              |
| Eval (optional, see Step 5) | `pnpm --filter @repo/eval start`      | prints six tables   |

## Scope

**In scope** (the only files you should modify):

- `packages/pii-detect/src/patterns.ts`
- `packages/pii-detect/src/patterns.test.ts`
- `packages/pii-detect/src/tighten.ts`
- `packages/pii-detect/src/tighten.test.ts`
- `plans/README.md` (status row only)

**Out of scope** (do NOT touch):

- Any other pattern in `PATTERNS`. Missing formats (the 2026 alphanumeric CNPJ,
  US and ISO dates, Spanish phone groupings) are real gaps, but each widening
  risks false positives and must be measured with the eval harness in its own
  change.
- `packages/pii-detect/src/detector.ts`.
- `packages/eval/BASELINE.md`. Re-baselining is the maintainer's call.
- The check-digit functions `isCpf`, `isCnpj`, `isIban`, `luhn`, `isSpanishId`.

## Git workflow

- Branch: `fix/pattern-layer-drops`
- Message style is conventional commits, as in `git log`:
  `fix: name a redacted image after the format it was written in`.
  Use: `fix(pii-detect): keep numbers and addresses the pattern layer was dropping`
- Never add AI attribution to commits. Do NOT push or open a PR unless the
  operator instructed it.

## Steps

### Step 1: Add the failing tests

In `packages/pii-detect/src/patterns.test.ts`, inside
`describe("patternSpans", ...)`, add:

```ts
it("finds an IBAN that a bank code follows", () => {
  expect(covered("IBAN GB82 WEST 1234 5698 7654 32 BIC: ABCDGB2L")).toEqual([
    "GB82 WEST 1234 5698 7654 32",
  ]);
});

it("finds a card number that its expiry follows", () => {
  expect(covered("card 4111 1111 1111 1111 12/29")).toEqual(["4111 1111 1111 1111"]);
});

it("finds a card number that its security code follows", () => {
  expect(covered("card 4111 1111 1111 1111 123")).toEqual(["4111 1111 1111 1111"]);
});

it("still leaves a card-length number alone when no shorter run passes Luhn either", () => {
  expect(covered("ref 4111 1111 1111 1112 12")).toEqual([]);
});

it("reads a long run with no address in it without stalling", () => {
  const started = performance.now();

  expect(patternSpans("a".repeat(200_000))).toEqual([]);
  expect(patternSpans(`x@${"a.".repeat(100_000)}`)).toEqual([]);
  expect(performance.now() - started).toBeLessThan(2000);
});
```

In `packages/pii-detect/src/tighten.test.ts`, inside the `describe`, add:

```ts
it("keeps a model address that runs on past the street the pattern verified", () => {
  const text = "Av. Exemplo, 1000 - Bairro Falso, Cidade Teste";

  expect(
    kept([span(0, text.length, 0.9, "private_address")], [span(0, 17, 1, "private_address")], text),
  ).toContain(text);
});

it("keeps a model address that says more than a caption before the verified part", () => {
  const text = "Sítio Falso, Zona Rural, CEP 00000-000";

  expect(
    kept(
      [span(0, text.length, 0.9, "private_address")],
      [span(29, 38, 1, "private_address")],
      text,
    ),
  ).toContain(text);
});

it("still drops a model span that adds a three-word caption", () => {
  const text = "Registro Geral nº 12.345.678-9";

  expect(kept([span(0, text.length, 0.9)], [span(18, 30, 1)], text)).toEqual(["12.345.678-9"]);
});
```

**Verify**: `pnpm --filter @repo/pii-detect test` → exactly 6 failures: the
IBAN test, the two card tests, the stalling test and the two "keeps a model
address" tests. The "still leaves a card-length number alone" and "still drops
a model span" tests pass already. (The stalling test may take around 20 seconds
to fail. That is the bug.)

### Step 2: Apply the fix

Apply this change. It is the exact diff that was measured:

```diff
diff --git a/packages/pii-detect/src/patterns.ts b/packages/pii-detect/src/patterns.ts
index da7baa1..30494ed 100644
--- a/packages/pii-detect/src/patterns.ts
+++ b/packages/pii-detect/src/patterns.ts
@@ -4,6 +4,7 @@ import { absorbNested } from "@repo/redact-core";
 type Pattern = {
   label: PiiLabel;
   matcher: RegExp;
+  trimsTail?: boolean;
   verify?: (value: string) => boolean;
 };

@@ -150,7 +151,8 @@ const STREET_ADDRESS = new RegExp(
 const PATTERNS: ReadonlyArray<Pattern> = [
   {
     label: "private_email",
-    matcher: /[\p{Letter}\p{Number}._%+\-]+@[\p{Letter}\p{Number}.\-]+\.\p{Letter}{2,}/giv,
+    matcher:
+      /[\p{Letter}\p{Number}._%+\-]{1,64}@[\p{Letter}\p{Number}.\-]{1,253}\.\p{Letter}{2,}/giv,
   },
   {
     label: "account_number",
@@ -165,6 +167,7 @@ const PATTERNS: ReadonlyArray<Pattern> = [
   {
     label: "account_number",
     matcher: /\b[A-Z]{2}\d{2}(?:[ ]?[A-Z0-9]){11,30}\b/gv,
+    trimsTail: true,
     verify: isIban,
   },
   {
@@ -175,6 +178,7 @@ const PATTERNS: ReadonlyArray<Pattern> = [
   {
     label: "account_number",
     matcher: /\b(?:\d[ \-]?){12,18}\d\b/gv,
+    trimsTail: true,
     verify: luhn,
   },
   {
@@ -209,21 +213,49 @@ const PATTERNS: ReadonlyArray<Pattern> = [
   },
 ];

+/* A greedy match runs on into whatever follows the number, "BIC" after an IBAN or an expiry after
+   a card, and the whole then fails its arithmetic. Dropping one trailing group at a time finds the
+   number that was there. */
+const verifiedEnd = (
+  text: string,
+  start: number,
+  end: number,
+  { trimsTail, verify }: Pattern,
+): number | undefined => {
+  if (verify === undefined) {
+    return end;
+  }
+
+  for (let stop = end; stop > start; stop = text.lastIndexOf(" ", stop - 1)) {
+    const candidate = text.slice(start, stop).trimEnd();
+
+    if (verify(candidate)) {
+      return start + candidate.length;
+    }
+
+    if (trimsTail !== true) {
+      return undefined;
+    }
+  }
+
+  return undefined;
+};
+
 const patternSpans = (text: string): Array<Span> => {
   const found: Array<Span> = [];

-  for (const { label, matcher, verify } of PATTERNS) {
-    for (const match of text.matchAll(matcher)) {
-      const [start, end] = match.indices?.groups?.value ?? [
+  for (const pattern of PATTERNS) {
+    for (const match of text.matchAll(pattern.matcher)) {
+      const [start, matched] = match.indices?.groups?.value ?? [
         match.index,
         match.index + match[0].length,
       ];

-      if (verify !== undefined && !verify(text.slice(start, end))) {
-        continue;
-      }
+      const end = verifiedEnd(text, start, matched, pattern);

-      found.push({ end, label, score: 1, start });
+      if (end !== undefined) {
+        found.push({ end, label: pattern.label, score: 1, start });
+      }
     }
   }

diff --git a/packages/pii-detect/src/tighten.ts b/packages/pii-detect/src/tighten.ts
index 4698782..13a5e9e 100644
--- a/packages/pii-detect/src/tighten.ts
+++ b/packages/pii-detect/src/tighten.ts
@@ -1,9 +1,19 @@
 import type { Span } from "@repo/redact-core";

+const MOST_LABEL_WORDS = 3;
+
 const encloses = (outer: Span, inner: Span) => outer.start <= inner.start && outer.end >= inner.end;

 const digitsIn = (value: string) => /\d/v.test(value);

+const wordsIn = (value: string) => value.match(/[\p{Letter}\p{Number}]+/gv)?.length ?? 0;
+
+/* A model span is only its verified number plus a caption when what it adds is a few words in
+   front, "CPF:" or "Registro nº". Anything after the number, or a longer run before it, is the
+   rest of an address or a sentence and has to stay covered. */
+const isCaption = (before: string, after: string) =>
+  !digitsIn(before) && wordsIn(before) <= MOST_LABEL_WORDS && wordsIn(after) === 0;
+
 const tightenToVerified = (
   found: Array<Span>,
   verified: Array<Span>,
@@ -15,8 +25,7 @@ const tightenToVerified = (
         (exact) =>
           exact.label === span.label &&
           encloses(span, exact) &&
-          !digitsIn(text.slice(span.start, exact.start)) &&
-          !digitsIn(text.slice(exact.end, span.end)),
+          isCaption(text.slice(span.start, exact.start), text.slice(exact.end, span.end)),
       ),
   ),
   ...verified,
```

What it does:

- **Email:** the local part is bounded at 64 characters and the domain at 253,
  the limits email addresses have anyway. Each starting position now does a
  bounded amount of work, so the scan is linear.
- **IBAN and card:** `trimsTail: true` marks the two patterns whose greedy
  match can run on into the next token. `verifiedEnd` drops one trailing
  space-separated group at a time and re-runs the checksum. A pattern without
  the flag is verified once, as before.
- **Tightening:** a model span is replaced by its verified part only when what
  it adds is a caption: at most three words before the number, no digits in
  them, and nothing but punctuation after it.

**Verify**: `pnpm --filter @repo/pii-detect test` → all pass (240 existing plus
the 8 new tests).

### Step 3: Run the gates

**Verify**, each must exit 0:

- `pnpm typecheck`
- `pnpm exec oxlint .`
- `pnpm format:check` (if it fails, run `pnpm format` and re-check)
- `pnpm fallow:dead`

### Step 4: Confirm the old shapes are gone

**Verify**:

- `grep -n '_%+\\-\]+@' packages/pii-detect/src/patterns.ts` → no matches (the
  unbounded local part is gone)
- `grep -n "trimsTail: true" packages/pii-detect/src/patterns.ts` → exactly 2
  matches

### Step 5: Score the corpus (only if the weights are already cached)

Check `ls ~/.cache/localveil/models/*model_q4.onnx`. If the file is missing,
skip this step and say so in your report: running the eval would download
894 MB.

If it exists, run `pnpm --filter @repo/eval start`. Compare the six printed
tables with the ones in `packages/eval/BASELINE.md`.

**Verify**: the only differences are in "Detection, exact boundaries":

```
private_address   87.5   93.3   90.3     14      2      1
TOTAL             73.1   95.0   82.6    133     49      7
```

(the baseline has `62.5 66.7 64.5 10 6 5` and `70.9 92.1 80.1 129 53 11`), and
"Whole analysis" still ends `TOTAL 97.2 100.0 98.6 140 4 0`. Any other
difference is a STOP condition. Do not edit `BASELINE.md`; put the two changed
rows in your report.

## Test plan

- 5 new tests in `patterns.test.ts`, 3 in `tighten.test.ts` (Step 1).
- All 240 existing tests pass unedited. In particular the existing tightening
  tests ("drops a model span that only adds a label word", "keeps a model span
  whose extra text carries digits", "does not tighten across labels") must stay
  as they are.

## Done criteria

- [ ] `pnpm --filter @repo/pii-detect test` exits 0 with 8 more passing tests
      than at `f07a4d2`
- [ ] `git diff f07a4d2 -- packages/pii-detect/src/patterns.test.ts packages/pii-detect/src/tighten.test.ts`
      shows only added lines
- [ ] Both greps in Step 4 give the expected result
- [ ] `pnpm typecheck`, `pnpm exec oxlint .`, `pnpm format:check` and
      `pnpm fallow:dead` all exit 0
- [ ] No files outside the in-scope list are modified (`git status --short`)
- [ ] `plans/README.md` status row for 012 updated

## STOP conditions

Stop and report back (do not improvise) if:

- The diff in Step 2 does not apply because the code no longer matches the
  "Current state" excerpts.
- An existing test fails after Step 2. Do not edit an existing expectation.
- In Step 5 any table other than "Detection, exact boundaries" differs from the
  baseline, or "Whole analysis" recall drops below 100.0.
- You find yourself wanting to add `trimsTail` to another pattern. The phone
  patterns use `verify` to reject matches, so trimming would turn a rejected
  match into an accepted one.

## Maintenance notes

- Trimming raises the chance of a false card match slightly: Luhn passes about
  one random digit string in ten, and each trimmed candidate is another try.
  `luhn` still requires 13 to 19 digits, which limits it to a few tries. If
  false card matches show up in review, tighten the card pattern itself.
- An email whose local part is longer than 64 characters is now matched from
  its last 64 characters on. Such addresses are outside the standard.
- `MOST_LABEL_WORDS = 3` in `tighten.ts` is a judgement: it must cover captions
  like `Registro Geral nº` and must stay short enough that a street name is
  never mistaken for a caption. When a longer caption is not tightened, the
  cost is only that the caption is covered along with the number.
- Follow-up deferred: the missing formats listed under "Out of scope", and a
  character-coverage table in the eval. The eval's overlap matching scored the
  half-covered addresses as hits, which is why this defect was invisible in
  `BASELINE.md` everywhere except the exact-boundary table.
