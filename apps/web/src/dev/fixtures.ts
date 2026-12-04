import type { Detection, WarningKey } from "@repo/redact";
import type { PiiLabel } from "@repo/redact-core";

import type { ModelEntry } from "../model-library";
import type { Job, JobState } from "../store";

type Fixture = {
  entries: Record<string, ModelEntry>;
  jobs: Array<Job>;
  modelLoading: boolean;
};

const jobsOf = (rows: Array<[path: string, state: JobState]>): Array<Job> =>
  rows.map(([path, state], index) => ({
    file: new File([], path),
    id: `fixture-${String(index)}`,
    path,
    ...state,
  }));

const done = (redactionCount: number, warnings: Array<WarningKey> = []): JobState => ({
  phase: "done",
  result: { blob: new Blob(), name: "redacted", redactionCount, warnings },
});

const detectionsOf = (
  rows: Array<[label: PiiLabel, preview: string, score: number, page?: number]>,
  prefix = "detection",
): Array<Detection> =>
  rows.map(([label, preview, score, page], index) => ({
    end: index + 1,
    id: `${prefix}-${String(index)}`,
    label,
    page,
    preview,
    score,
    start: index,
  }));

const reviewing = (detections: Array<Detection>): JobState => ({
  analysis: { detections, units: [], warnings: [] },
  covered: detections.flatMap((entry) => (entry.score >= 0.65 ? [entry.id] : [])),
  phase: "reviewing",
  progress: 0.6,
});

const DEMO: Fixture = {
  entries: {},
  jobs: jobsOf([
    ["invoice.pdf", done(12)],
    [
      "notes.txt",
      reviewing(
        detectionsOf([
          ["private_person", "Jane Doe", 0.98],
          ["private_email", "jane@acme.example", 0.97],
          ["private_phone", "555-0100", 0.61],
        ]),
      ),
    ],
    ["scan.png", { phase: "analysing", progress: 0.4, stage: "stage.recognising" }],
    ["contacts.csv", { phase: "queued" }],
  ]),
  modelLoading: false,
};

const ALL_WARNINGS: Array<WarningKey> = [
  "warning.notFullyRedacted",
  "warning.droppedCharacters",
  "warning.lowConfidence",
  "warning.noText",
  "warning.scannedPages",
];

const LABELS: Array<PiiLabel> = [
  "account_number",
  "private_address",
  "private_date",
  "private_email",
  "private_person",
  "private_phone",
  "private_url",
  "secret",
];

const BULK_NAMES = ["Jo", "王秀英", "Aleksandra Wiśniewska-Kowalczyk", "dana", "🦊 Fox"];

const bulkDetections = (count: number, score: number, prefix: string): Array<Detection> =>
  detectionsOf(
    Array.from({ length: count }, (_unused, index) => [
      LABELS[index % LABELS.length] ?? "secret",
      `${BULK_NAMES[index % BULK_NAMES.length] ?? "J"} ${String(index)}`,
      score,
      index,
    ]),
    prefix,
  );

const WORST_DETECTIONS: Array<Detection> = [
  ...detectionsOf([
    [
      "private_email",
      "bartholomew.fitzgerald@northwind-industries-holdings.example.com",
      0.999,
      1283,
    ],
    ["private_email", "a@b.test", 0.65],
    ["private_person", "J", 0.9949],
    ["private_person", "Đặng Thị Ngọc Hân", 0.91, 0],
    ["private_person", "نور الهدى عبد الرحمن", 0.88],
    ["private_person", "👩🏽‍💻 Priya", 0.87],
    ["private_person", "<script>alert(1)</script>", 0.86],
    [
      "private_address",
      "Rua Professor Doutor\nJoaquim de Almeida Prado e Albuquerque, 1284, apto 1201-B, Bloco C",
      0.8,
      11,
    ],
    [
      "private_url",
      "https://example.com/workspaces/acme/projects/q3-launch/docs/9f8e7d6c5b4a?tab=comm",
      0.77,
    ],
    ["secret", "9f8e7d6c-5b4a-4c3d-8e2f-1a0b9c8d7e6f", 0.7],
    ["account_number", "DE89 3704 0044 0532 0130 00", 0.66],
    ["private_date", "1970-01-01", 0.651],
    ["private_phone", "+55 (11) 91234-5678", 0.6449],
  ]),
  ...bulkDetections(300, 0.7, "bulk"),
  ...bulkDetections(300, 0.3, "maybe"),
];

const WORST: Fixture = {
  entries: {
    "gliner-multi-pii": { progress: 0.9971, stoppable: true },
    "gliner-pii-base": { status: { loaded: 196_757_173, state: "partial", total: 196_757_174 } },
    "gliner-pii-edge": { status: { bytes: 45_820_894, state: "ready" } },
  },
  jobs: jobsOf([
    [
      "Clientes/2026/Contratos assinados/Q3 Board Deck — FINAL (revised) v12 [approved by legal].pdf",
      reviewing(WORST_DETECTIONS),
    ],
    ["IMG_20250914_183022_HDR_portrait_edited_edited.HEIC", done(12_847, ALL_WARNINGS)],
    ["a", done(1)],
    [
      "Benachrichtigungseinstellungen_Datenschutzgrundverordnung_Einwilligungserklärung.txt",
      {
        error:
          "TypeError: Cannot read properties of undefined (reading 'getPage') at https://localveil.web.localhost/assets/redact-worker-9f8e7d6c5b4a4c3d8e2f1a0b9c8d7e6f.js:1284:55193",
        phase: "error",
      },
    ],
    [
      "نور الهدى عبد الرحمن.pdf",
      { phase: "analysing", progress: 1.42, stage: "stage.recognising" },
    ],
    ["王秀英 履歴書 最終版 修正済み.pdf", { phase: "queued" }],
    ["🦊 Fox  scan .png", { phase: "applying", progress: Number.NaN }],
    ["notes.txt", done(0)],
    ["notes.txt", { error: "", failure: "failure.modelGone", phase: "error" }],
    ["   ", reviewing([])],
    ["Line one\nLine two.md", reviewing(detectionsOf([["private_person", "Jo", 0.5]]))],
  ]),
  modelLoading: true,
};

const EMPTY: Fixture = { entries: {}, jobs: [], modelLoading: false };

const ONE: Fixture = {
  entries: {},
  jobs: jobsOf([["notes.txt", reviewing(detectionsOf([["private_person", "Jo", 0.98]]))]]),
  modelLoading: false,
};

const HUGE_ROWS = 1000;

const HUGE: Fixture = {
  entries: {},
  jobs: jobsOf(
    Array.from({ length: HUGE_ROWS }, (_unused, index) => [
      `Arquivo morto/2019/IMG_20250914_${String(183_022 + index)}_HDR.HEIC`,
      index % 3 === 0 ? { phase: "queued" } : done(index),
    ]),
  ),
  modelLoading: false,
};

const FIXTURES = { demo: DEMO, empty: EMPTY, huge: HUGE, one: ONE, worst: WORST };

type FixtureName = keyof typeof FIXTURES;

const isFixtureName = (value: string | null): value is FixtureName =>
  value !== null && Object.hasOwn(FIXTURES, value);

export { FIXTURES, isFixtureName };

export type { FixtureName };
