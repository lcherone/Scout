import { describe, expect, it } from "vitest";
import { extractSymbols } from "../../src/symbols.js";

describe("symbol extraction", () => {
  it.each([
    "stoker should list atlas-demo",
    "please use stoker to list atlas-demo",
    "list atlas-demo using stoker",
  ])("finds registered tools regardless of sentence position: %s", (text) => {
    expect(extractSymbols(text)).toContainEqual({ type: "tool", key: "stoker", matchedBy: "registered_tool_alias" });
  });

  it("recognises enabled tools from registry aliases without hardcoding them", () => {
    expect(extractSymbols("Use version checker to inspect site", [], [{ id: "node_version", name: "Node version", aliases: ["version checker"], triggers: [], enabled: true }])).toContainEqual({ type: "tool", key: "node_version", matchedBy: "registered_tool:version checker" });
  });

  it("extracts Jira keys and browse URLs explicitly", () => {
    const symbols = extractSymbols("Compare DEMO-1042 with https://jira.example.test/browse/ABC-42");
    expect(symbols.filter(({ type }) => type === "jira_ticket")).toMatchObject([{ key: "DEMO-1042" }, { key: "ABC-42" }]);
  });

  it("distinguishes GitHub repositories and pull requests", () => {
    const symbols = extractSymbols("Review https://github.com/example-org/sample-storefront/pull/42 and see https://github.com/example-org/example-library");
    expect(symbols).toEqual(expect.arrayContaining([
      expect.objectContaining({ type: "github_pull_request", owner: "example-org", repository: "sample-storefront", number: 42 }),
      expect.objectContaining({ type: "github_repository", owner: "example-org", repository: "example-library" }),
    ]));
  });

  it("resolves known aliases without matching word fragments", () => {
    const aliases = [{ entityId: "project-1", alias: "atlas", kind: "project", canonicalKey: "project:atlas-demo", name: "Atlas Demo Store" }];
    expect(extractSymbols("Start work for atlas", aliases)).toContainEqual(expect.objectContaining({ type: "known_alias", entityId: "project-1" }));
    expect(extractSymbols("show details", aliases)).not.toContainEqual(expect.objectContaining({ type: "known_alias" }));
  });
});
