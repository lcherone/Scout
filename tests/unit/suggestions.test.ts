import { describe, expect, it } from "vitest";
import { pickPromptSuggestions, promptSuggestions } from "../../src/suggestions.js";

describe("prompt suggestions", () => {
  it("selects a bounded rotating set with injectable deterministic randomness", () => {
    let value = 0;
    const forward = pickPromptSuggestions(() => value++, 4);
    value = 0;
    const repeated = pickPromptSuggestions(() => value++, 4);
    const reverse = pickPromptSuggestions(() => -(value++), 4);
    expect(forward).toEqual(repeated);
    expect(forward).toHaveLength(4);
    expect(reverse).not.toEqual(forward);
    expect(forward.every((suggestion) => promptSuggestions.includes(suggestion))).toBe(true);
  });
});
