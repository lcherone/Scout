import { describe, expect, it } from "vitest";
import { promptSuggestions } from "../../src/suggestions.js";
import { detectSuggestionContext, rankPromptSuggestions } from "../../src/public/suggestion-engine.js";

describe("contextual prompt suggestions", () => {
  it("extracts ticket IDs from raw text and Jira URLs", () => {
    expect(detectSuggestionContext("ss3-184")).toMatchObject({ ticket: "SS3-184", project: undefined });
    expect(detectSuggestionContext("https://d3rjira.atlassian.net/browse/SS-6804?focusedCommentId=1")).toMatchObject({ ticket: "SS-6804", url: undefined });
    const suggestions = rankPromptSuggestions(promptSuggestions, "branch https://d3rjira.atlassian.net/browse/SS-6804");
    expect(suggestions[0]).toMatchObject({ label: "Create a branch", prompt: "Create a branch name for SS-6804", detail: "SS-6804" });
  });

  it("canonicalises GitHub pull requests and carries them into resolved prompts", () => {
    const input = "https://github.com/D3R/soho-home/pull/3433/files#diff-one";
    expect(detectSuggestionContext(input)).toMatchObject({ pullRequest: "https://github.com/D3R/soho-home/pull/3433" });
    const suggestions = rankPromptSuggestions(promptSuggestions, input);
    expect(suggestions[0]).toMatchObject({ label: "Review a PR", prompt: "Do a full code review of https://github.com/D3R/soho-home/pull/3433" });
    expect(suggestions.every(({ prompt }) => !prompt.includes("{{"))).toBe(true);
  });

  it("detects project handles and ordinary public URLs", () => {
    expect(rankPromptSuggestions(promptSuggestions, "stoker atlas-demo")[0]).toMatchObject({ label: "Use Stoker", prompt: "Can you check what staging sites exist for atlas-demo using stoker?" });
    expect(rankPromptSuggestions(promptSuggestions, "https://example.com/docs/start")[0]).toMatchObject({ label: "Read a webpage", prompt: "Use the webpage reader to read and summarise https://example.com/docs/start" });
  });
});
