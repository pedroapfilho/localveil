import { describe, expect, it } from "vitest";

import { translate, translator } from "./translate";

const messages = {
  greeting: "Hello {name}, you have {count} files",
  plain: "Nothing to fill in",
};

describe("translate", () => {
  it("returns a message with no placeholders untouched", () => {
    expect(translate(messages, "plain")).toBe("Nothing to fill in");
  });

  it("fills every placeholder, numbers included", () => {
    expect(translate(messages, "greeting", { count: 3, name: "Ana" })).toBe(
      "Hello Ana, you have 3 files",
    );
  });

  it("writes numbers the way the locale does", () => {
    expect(translator("en")("toast.fileLimit", { count: 12_847 })).toBe(
      "Only the first 12,847 files were added.",
    );
    expect(translator("pt")("files.selected.other", { count: 12_847 })).toBe("12.847 selecionados");
  });

  it("throws on a key the catalogue does not have", () => {
    expect(() => translate(messages, "missing")).toThrow('No translation for "missing"');
  });

  it("throws when a placeholder has no value rather than rendering it raw", () => {
    expect(() => translate(messages, "greeting", { name: "Ana" })).toThrow(
      'Translation "greeting" needs a value for "count"',
    );
  });

  it("does not read inherited properties as translations", () => {
    expect(() => translate(messages, "toString")).toThrow('No translation for "toString"');
  });
});
