import { describe, expect, it } from "vitest";
import { applySlot, validateSlot, type Slot } from "../../../src/editions/Slot.js";

const textSlot = (find: string, extra: Partial<Slot> = {}): Slot => ({
  find,
  kind: "text",
  ...extra,
});

describe("validateSlot", () => {
  it("locates unique targets, literals, and selected occurrences", () => {
    expect(validateSlot("hello", textSlot("ell"))).toBe(1);
    expect(validateSlot("a.+*?b", textSlot(".+*?"))).toBe(1);
    expect(validateSlot("aaaa", textSlot("aa", { occurrence: 3 }))).toBe(2);
  });

  it("rejects non-string sources and invalid find metadata", () => {
    expect(() =>
      validateSlot(null as unknown as string, textSlot("a")),
    ).toThrow("source must be a string");

    expect(() =>
      validateSlot("a", { find: 7 as unknown as string, kind: "text" }),
    ).toThrow("slot.find must be non-empty");
    expect(() => validateSlot("a", textSlot(""))).toThrow(
      "slot.find must be non-empty",
    );

    for (const find of ["\n", "\u0000", "\u007f", "\u0085", "\u2028", "\u2029"]) {
      expect(() => validateSlot("a", textSlot(find))).toThrow(
        "slot.find contains control characters",
      );
    }
  });

  it("rejects invalid occurrence values", () => {
    for (const occurrence of [
      0,
      -1,
      1.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
    ]) {
      expect(() =>
        validateSlot("aaa", textSlot("a", { occurrence })),
      ).toThrow("slot.occurrence must be a positive integer");
    }
  });

  it("rejects missing, ambiguous, and out-of-range occurrences", () => {
    expect(() => validateSlot("abc", textSlot("z"))).toThrow(
      "slot.find was not found",
    );
    expect(() => validateSlot("abc", textSlot("z", { occurrence: 1 }))).toThrow(
      "slot occurrence was not found",
    );
    expect(() => validateSlot("aaa", textSlot("a"))).toThrow(
      "slot.find is ambiguous; provide occurrence",
    );
    expect(() => validateSlot("aaaa", textSlot("aa", { occurrence: 4 }))).toThrow(
      "slot occurrence was not found",
    );
  });

  it("enforces target shapes", () => {
    const badTargets: ReadonlyArray<readonly [string, Slot]> = [
      ["short color", { find: "#12", kind: "color" }],
      ["alpha color", { find: "#ggg", kind: "color" }],
      ["4-digit color", { find: "#abcd", kind: "color" }],
      ["8-digit color", { find: "#aabbccdd", kind: "color" }],
      ["exponent number", { find: "1e3", kind: "number" }],
      ["comma number", { find: "1,000", kind: "number" }],
      ["space-padded number", { find: " 1", kind: "number" }],
      ["trailing-dot number", { find: "1.", kind: "number" }],
      ["NaN number", { find: "NaN", kind: "number" }],
      ["hex number", { find: "0x10", kind: "number" }],
      ["digit-leading word", { find: "1foo", kind: "word" }],
      ["underscore-leading word", { find: "_foo", kind: "word" }],
      ["hyphenated word", { find: "foo-bar", kind: "word" }],
      ["mark-leading word", { find: "\u0301a", kind: "word" }],
      ["overlong text", { find: "a".repeat(141), kind: "text" }],
      ["unsafe text", { find: "a&b", kind: "text" }],
      ["template text", { find: "${x}", kind: "text" }],
      ["unknown kind", { find: "x", kind: "bogus" as Slot["kind"] }],
    ];

    for (const [, slot] of badTargets) {
      expect(() => validateSlot(slot.find, slot)).toThrow(
        "slot target has invalid shape for kind",
      );
    }
  });

  it("requires numeric targets to be whole tokens", () => {
    expect(validateSlot("x = -12.5;", { find: "-12.5", kind: "number" })).toBe(4);
    expect(validateSlot("(-.5)", { find: "-.5", kind: "number" })).toBe(1);

    const partials: ReadonlyArray<readonly [string, string]> = [
      ["v1", "1"],
      ["1.2.3", "1.2"],
      ["1e3", "1"],
      ["1_000", "1"],
      ["x-1", "-1"],
    ];

    for (const [source, find] of partials) {
      expect(() => validateSlot(source, { find, kind: "number" })).toThrow(
        "numeric target must be a whole token",
      );
    }
  });
});

describe("strengthened validation", () => {
  it("rejects empty replacements for every kind", () => {
    const cases: ReadonlyArray<readonly [string, string, Slot]> = [
      ["text", "hello", { find: "hello", kind: "text" }],
      ["word", "alpha", { find: "alpha", kind: "word" }],
      ["color", "#abc", { find: "#abc", kind: "color" }],
      ["number", "n = 1", { find: "1", kind: "number" }],
    ];

    for (const [, source, slot] of cases) {
      expect(() => applySlot(source, slot, "")).toThrow();
    }
  });

  it("rejects unequal-length color replacements and accepts equal-length ones", () => {
    const unequal: ReadonlyArray<readonly [string, string]> = [
      ["#abc", "#aabbcc"],
      ["#aabbcc", "#abc"],
    ];

    for (const [find, replacement] of unequal) {
      expect(() => applySlot(find, { find, kind: "color" }, replacement)).toThrow();
    }

    expect(applySlot("#abc", { find: "#abc", kind: "color" }, "#0F0")).toBe("#0F0");
    expect(applySlot("#A1b2C3", { find: "#A1b2C3", kind: "color" }, "#ff00aa")).toBe(
      "#ff00aa",
    );
  });

  it("rejects bad number bounds", () => {
    const badBounds: ReadonlyArray<
      readonly [string, Pick<Slot, "min" | "max">]
    > = [
      ["min > max", { min: 2, max: 1 }],
      ["NaN min", { min: Number.NaN }],
      ["NaN max", { max: Number.NaN }],
      ["infinite min", { min: Number.NEGATIVE_INFINITY }],
      ["infinite max", { max: Number.POSITIVE_INFINITY }],
      ["non-number max", { max: "2" as unknown as number }],
    ];

    for (const [, bounds] of badBounds) {
      const slot: Slot = { find: "1", kind: "number", ...bounds };
      expect(() => validateSlot("1", slot)).toThrow();
    }
  });

  it("accepts inclusive bounds, including equal min and max", () => {
    const bounded: Slot = { find: "5", kind: "number", min: 0, max: 10 };
    expect(applySlot("x=5;", bounded, "0")).toBe("x=0;");
    expect(applySlot("x=5;", bounded, "10")).toBe("x=10;");

    const fixed: Slot = { find: "5", kind: "number", min: 5, max: 5 };
    expect(applySlot("x=5;", fixed, "5.0")).toBe("x=5.0;");
  });

  it("rejects partial color targets", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["#abcdef", "#abc"],
      ["#abcdef12", "#abcdef"],
    ];

    for (const [source, find] of cases) {
      expect(() => validateSlot(source, { find, kind: "color" })).toThrow();
    }
  });

  it("rejects partial word targets", () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["foobar", "foo"],
      ["barfoo", "foo"],
      ["foo_bar", "foo"],
      ["foo2", "foo"],
      ["cafe\u0301x", "cafe\u0301"],
    ];

    for (const [source, find] of cases) {
      expect(() => validateSlot(source, { find, kind: "word" })).toThrow();
    }
  });

  it("accepts complete color and word tokens at punctuation boundaries", () => {
    expect(validateSlot("color:#abc;", { find: "#abc", kind: "color" })).toBe(6);
    expect(validateSlot("¡café!", { find: "café", kind: "word" })).toBe(1);
  });
});

describe("applySlot", () => {
  it("replaces the selected occurrence and preserves surrounding text", () => {
    const slot: Slot = { find: "red", kind: "word", occurrence: 2 };
    expect(applySlot("red green red", slot, "blue")).toBe("red green blue");
  });

  it("applies valid replacements for all kinds", () => {
    const cases: ReadonlyArray<
      readonly [string, string, Slot, string, string]
    > = [
      ["color 3", "#abc", { find: "#abc", kind: "color" }, "#0F0", "#0F0"],
      [
        "color 6",
        "#A1b2C3",
        { find: "#A1b2C3", kind: "color" },
        "#ff00aa",
        "#ff00aa",
      ],
      [
        "number",
        "n = -1.5;",
        { find: "-1.5", kind: "number", min: -2, max: 0.5 },
        "+.5",
        "n = +.5;",
      ],
      ["word", "café!", { find: "café", kind: "word" }, "naïve_2", "naïve_2!"],
      [
        "text",
        "say old!",
        { find: "old", kind: "text" },
        "new: ok",
        "say new: ok!",
      ],
    ];

    for (const [, source, slot, replacement, expected] of cases) {
      expect(applySlot(source, slot, replacement)).toBe(expected);
    }
  });

  it("enforces exact replacements and rejects no-ops", () => {
    const exact: Slot = { find: "old", kind: "text", exact: "new" };
    expect(applySlot("a old b", exact, "new")).toBe("a new b");
    expect(() => applySlot("a old b", exact, "other")).toThrow(
      "replacement does not match exact",
    );
    expect(() => applySlot("hello", textSlot("hello"), "hello")).toThrow(
      "replacement is a no-op",
    );
  });

  it("rejects non-string and control-bearing replacements", () => {
    const slot = textSlot("old");
    expect(() =>
      applySlot("a old b", slot, 42 as unknown as string),
    ).toThrow("replacement must be a string");

    for (const replacement of ["\n", "\u0000", "\u007f", "\u0085", "\u2028", "\u2029"]) {
      expect(() => applySlot("a old b", slot, replacement)).toThrow(
        "replacement contains control characters",
      );
    }
  });

  it("rejects invalid replacement shapes", () => {
    const cases: ReadonlyArray<readonly [Slot, string]> = [
      [{ find: "#abc", kind: "color" }, "#12"],
      [{ find: "#abc", kind: "color" }, "#abcd"],
      [{ find: "#abc", kind: "color" }, "#aabbccdd"],
      [{ find: "#abc", kind: "color" }, "abc"],
      [{ find: "#abc", kind: "color" }, "#ggg"],
      [{ find: "1", kind: "number" }, "1e3"],
      [{ find: "1", kind: "number" }, "1."],
      [{ find: "1", kind: "number" }, "1,000"],
      [{ find: "1", kind: "number" }, " 1"],
      [{ find: "1", kind: "number" }, "NaN"],
      [{ find: "1", kind: "number" }, "0x10"],
      [{ find: "alpha", kind: "word" }, "1alpha"],
      [{ find: "alpha", kind: "word" }, "_alpha"],
      [{ find: "alpha", kind: "word" }, "alpha-beta"],
      [{ find: "alpha", kind: "word" }, "alpha beta"],
    ];

    for (const [slot, replacement] of cases) {
      expect(() => applySlot(slot.find, slot, replacement)).toThrow(
        "replacement has invalid shape for kind",
      );
    }
  });

  it("rejects unsafe text replacements", () => {
    for (const replacement of ["'", '"', "`", "<", ">", "&", "${x}"]) {
      expect(() => applySlot("old", textSlot("old"), replacement)).toThrow(
        "replacement has invalid shape for kind",
      );
    }
  });

  it("accepts 140-character text and rejects 141", () => {
    const max = "a".repeat(140);
    const next = "b".repeat(140);

    expect(applySlot(`x${max}y`, textSlot(max), next)).toBe(`x${next}y`);
    expect(() => validateSlot(`c${max}`, textSlot(`c${max}`))).toThrow(
      "slot target has invalid shape for kind",
    );
    expect(() => applySlot("old", textSlot("old"), "z".repeat(141))).toThrow(
      "replacement has invalid shape for kind",
    );
  });
});