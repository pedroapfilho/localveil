import type { Detect, Span } from "@repo/redact-core";
import { describe, expect, it, vi } from "vitest";

import { defaultDecisions } from "../pipeline/detections";
import { applyDecisions, redactFile } from "../pipeline/redact-file";

import { TEXT_REDACTORS } from "./index";

const span = (start: number, end: number): Span => ({
  end,
  label: "private_person",
  score: 0.9,
  start,
});

const detecting =
  (spans: Array<Span>): Detect =>
  () =>
    Promise.resolve(spans);

const answering = (...replies: Array<Array<Span>>): Detect => {
  const queue = [...replies];

  return () => Promise.resolve(queue.shift() ?? []);
};

const noProgress = () => undefined;

const file = (name: string, type: string, content = "Hi Ana!") =>
  new File([content], name, { type });

describe("the text redactors", () => {
  it.each(["name", "password"])(
    "keeps a %s field and its repeat inside a definition",
    async (key) => {
      const result = await redactFile({
        detect: detecting([]),
        file: file("data.json", "application/json", `{"note":"(“Ada”)","${key}":"Ada"}`),
        onProgress: noProgress,
        redactor: TEXT_REDACTORS.json,
      });

      await expect(result.blob.text()).resolves.toBe(`{"note":"(“███”)","${key}":"███"}`);
      expect(result.redactionCount).toBe(2);
    },
  );

  it.each([
    [
      "csv",
      'notes,nome,sku\r\n"a ""note""\r\ncontinues","Ana\r\nLima",X-1',
      'notes,nome,sku\r\n"a ""note""\r\ncontinues","███\r\n████",X-1',
    ],
    [
      "json",
      String.raw`{ "na\u006de": "Ana Lima", "accountNumber": -1.234e+5, "sku": "X-1" }`,
      String.raw`{ "na\u006de": "████████", "accountNumber": █████████, "sku": "X-1" }`,
    ],
  ] as const)(
    "masks lexical values in %s without changing adjacent source bytes",
    async (extension, input, output) => {
      const result = await redactFile({
        detect: detecting([]),
        file: file(`data.${extension}`, "", input),
        onProgress: noProgress,
        redactor: TEXT_REDACTORS[extension],
      });

      await expect(result.blob.text()).resolves.toBe(output);
    },
  );

  it("masks the detected spans and counts them", async () => {
    const result = await redactFile({
      detect: detecting([span(3, 6)]),
      file: file("a.txt", "text/plain"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi ███!");
    expect(result.redactionCount).toBe(1);
    expect(result.warnings).toEqual([]);
  });

  it("excludes the complete multiline CSV header from output verification", async () => {
    const detect = vi.fn<Detect>().mockResolvedValue([]);
    const text = '"notes\ncontinued",sku\nplain,X-1';

    await redactFile({
      detect,
      file: file("data.csv", "", text),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.csv,
    });

    expect(detect.mock.calls.at(-1)).toEqual(["plain,X-1"]);
  });

  it("covers a CSV column the model walked past", async () => {
    const result = await redactFile({
      detect: detecting([]),
      file: file("people.csv", "text/csv", "nome,sku\nAna Lima,X-1"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.csv,
    });

    await expect(result.blob.text()).resolves.toBe("nome,sku\n████████,X-1");
  });

  it("covers a JSON value the model walked past", async () => {
    const result = await redactFile({
      detect: detecting([]),
      file: file("payload.json", "application/json", '{"senha": "hunter2"}'),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.json,
    });

    await expect(result.blob.text()).resolves.toBe('{"senha": "███████"}');
  });

  it("leaves prose on the prose path", async () => {
    const result = await redactFile({
      detect: detecting([]),
      file: file("app.log", "", "nome,sku\nAna Lima,X-1"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("nome,sku\nAna Lima,X-1");
  });

  it("does not report a CSV column name as a surviving detection", async () => {
    const result = await redactFile({
      detect: answering([span(9, 17)], [span(0, 4)]),
      file: file("people.csv", "text/csv", "sku,city\nAna Lima,Recife"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.csv,
    });

    expect(result.warnings).toEqual([]);
  });

  it("still reports something that survives in a CSV row", async () => {
    const result = await redactFile({
      detect: answering([span(9, 12)], [span(4, 8)]),
      file: file("people.csv", "text/csv", "sku,city\nAna Lima,Recife"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.csv,
    });

    expect(result.warnings).toEqual(["warning.notFullyRedacted"]);
  });

  it("warns when personal data is still readable in the masked output", async () => {
    const result = await redactFile({
      detect: answering([span(0, 2)], [span(3, 6)]),
      file: file("a.txt", "text/plain"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("██ Ana!");
    expect(result.warnings).toEqual(["warning.notFullyRedacted"]);
  });

  it("says nothing when the mask covered what the detector goes on to find", async () => {
    const result = await redactFile({
      detect: answering([span(3, 6)], [span(3, 6)]),
      file: file("a.txt", "text/plain"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi ███!");
    expect(result.warnings).toEqual([]);
  });

  it("says nothing when the detector tags two masked words and the space between", async () => {
    const result = await redactFile({
      detect: answering([span(3, 6), span(7, 12)], [span(3, 12)]),
      file: file("a.txt", "text/plain", "Hi Ana Silva!"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi ███ █████!");
    expect(result.warnings).toEqual([]);
  });

  it("leaves the role a contract defined for itself readable", async () => {
    const text = 'Zora Labs, Inc. ("Client") engages Pedro Filho. Client will pay Pedro Filho.';

    const at = (value: string, from = 0) => {
      const start = text.indexOf(value, from);

      return span(start, start + value.length);
    };

    const result = await redactFile({
      detect: answering([at("Client"), at("Pedro Filho"), at("Client", 30)]),
      file: file("deal.txt", "text/plain", text),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe(
      'Zora Labs, Inc. ("Client") engages ███████████. Client will pay ███████████.',
    );
  });

  it("counts overlapping spans as the one redaction they become", async () => {
    const result = await redactFile({
      detect: detecting([span(3, 6), span(4, 12)]),
      file: file("a.txt", "text/plain", "Hi Ana Silva!"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    expect(result.redactionCount).toBe(1);
  });

  it("keeps the original MIME type on the returned blob", async () => {
    const result = await redactFile({
      detect: detecting([]),
      file: file("a.csv", "text/csv"),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.csv,
    });

    expect(result.blob.type).toBe("text/csv");
  });

  it("warns instead of failing on an empty file", async () => {
    const detect = vi.fn<Detect>(() => Promise.resolve([]));

    const result = await redactFile({
      detect,
      file: file("a.txt", "text/plain", ""),
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    expect(result.warnings).toEqual(["warning.noText"]);
    expect(result.redactionCount).toBe(0);
    expect(detect).not.toHaveBeenCalled();
  });

  it("leaves the file untouched when every detection is dismissed", async () => {
    const source = file("a.txt", "text/plain");
    const analysis = await TEXT_REDACTORS.text.analyse(source, detecting([span(3, 6)]), noProgress);

    const result = await applyDecisions({
      analysis,
      decisions: { covered: [] },
      detect: detecting([]),
      file: source,
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi Ana!");
    expect(result.redactionCount).toBe(0);
  });

  it("previews exactly what it would cover", async () => {
    const analysis = await TEXT_REDACTORS.text.analyse(
      file("a.txt", "text/plain"),
      detecting([span(3, 6)]),
      noProgress,
    );

    expect(analysis.detections.map((detection) => detection.preview)).toContain("Ana");
  });

  it("covers everything when nothing is dismissed", async () => {
    const source = file("a.txt", "text/plain");
    const analysis = await TEXT_REDACTORS.text.analyse(source, detecting([span(3, 6)]), noProgress);

    const result = await applyDecisions({
      analysis,
      decisions: defaultDecisions(analysis.detections),
      detect: detecting([]),
      file: source,
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi ███!");
  });

  it("survives a round trip through structuredClone, as the worker boundary requires", async () => {
    const analysis = await TEXT_REDACTORS.text.analyse(
      file("a.txt", "text/plain"),
      detecting([span(3, 6)]),
      noProgress,
    );

    expect(structuredClone(analysis)).toEqual(analysis);
  });

  it("reports progress from start to finish", async () => {
    const seen: Array<number> = [];

    await redactFile({
      detect: detecting([]),
      file: file("a.txt", "text/plain"),
      onProgress: (fraction: number) => {
        seen.push(fraction);
      },
      redactor: TEXT_REDACTORS.text,
    });

    expect(seen.at(0)).toBe(0);
    expect(seen.at(-1)).toBe(1);
  });
});

describe("the analysed text snapshot", () => {
  it("refuses to mask when the analysis carried no source text", async () => {
    const source = file("a.txt", "text/plain");
    const analysis = await TEXT_REDACTORS.text.analyse(source, detecting([span(3, 6)]), noProgress);

    await expect(
      applyDecisions({
        analysis: { ...analysis, units: [] },
        decisions: defaultDecisions(analysis.detections),
        detect: detecting([]),
        file: source,
        onProgress: noProgress,
        redactor: TEXT_REDACTORS.text,
      }),
    ).rejects.toThrow(/carried no source text/v);
  });

  it("masks the snapshot rather than re-reading a file that has since changed", async () => {
    const source = file("a.txt", "text/plain");
    const analysis = await TEXT_REDACTORS.text.analyse(source, detecting([span(3, 6)]), noProgress);
    const changed = new File(["Hi Bob!"], "a.txt", { type: "text/plain" });

    const result = await applyDecisions({
      analysis,
      decisions: defaultDecisions(analysis.detections),
      detect: detecting([]),
      file: changed,
      onProgress: noProgress,
      redactor: TEXT_REDACTORS.text,
    });

    await expect(result.blob.text()).resolves.toBe("Hi ███!");
  });
});
