import type { Span } from "@repo/redact-core";
import { describe, expect, it } from "vitest";

import { tightenToVerified } from "./tighten";

const span = (start: number, end: number, score: number, label: Span["label"] = "account_number") =>
  ({ end, label, score, start }) satisfies Span;

const TEXT = "CNPJ 45.448.325/0001-70 emitido";

const VERIFIED = span(5, 23, 1);

const kept = (found: Array<Span>, verified: Array<Span>, text = TEXT) =>
  tightenToVerified(found, verified, text).map((entry) => text.slice(entry.start, entry.end));

describe("tightenToVerified", () => {
  it("drops a model span that only adds a label word to a verified number", () => {
    expect(kept([span(0, 23, 0.9)], [VERIFIED])).toEqual(["45.448.325/0001-70"]);
  });

  it("drops it even when the model scored it as certain", () => {
    expect(kept([span(0, 23, 1)], [VERIFIED])).toEqual(["45.448.325/0001-70"]);
  });

  it("keeps a model span whose extra text carries digits", () => {
    const text = "111.444.777-35 e 529.982.247-25";

    expect(kept([span(0, 31, 0.9)], [span(0, 14, 1)], text)).toHaveLength(2);
  });

  it("leaves a model span that no verified span sits inside", () => {
    expect(kept([span(0, 23, 0.9)], [])).toEqual(["CNPJ 45.448.325/0001-70"]);
  });

  it("does not tighten across labels", () => {
    expect(kept([span(0, 23, 0.9, "private_person")], [VERIFIED])).toHaveLength(2);
  });

  it("keeps a verified span even when another verified span encloses it", () => {
    expect(tightenToVerified([], [span(0, 23, 1), VERIFIED], TEXT)).toHaveLength(2);
  });

  it("keeps a model span that merely overlaps rather than encloses", () => {
    expect(kept([span(0, 12, 0.9)], [VERIFIED])).toHaveLength(2);
  });

  it("keeps a model address that runs on past the street the pattern verified", () => {
    const text = "Av. Exemplo, 1000 - Bairro Falso, Cidade Teste";

    expect(
      kept(
        [span(0, text.length, 0.9, "private_address")],
        [span(0, 17, 1, "private_address")],
        text,
      ),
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

  it("keeps a model address whose town is as short as a caption", () => {
    const text = "Porto Alegre, CEP 90000-000";

    expect(
      kept(
        [span(0, text.length, 0.9, "private_address")],
        [span(18, 27, 1, "private_address")],
        text,
      ),
    ).toContain(text);
  });

  it("still drops a model span that adds a three-word caption", () => {
    const text = "Registro Geral nº 12.345.678-9";

    expect(kept([span(0, text.length, 0.9)], [span(18, 30, 1)], text)).toEqual(["12.345.678-9"]);
  });

  it("returns nothing when nothing was found", () => {
    expect(tightenToVerified([], [], TEXT)).toEqual([]);
  });
});
