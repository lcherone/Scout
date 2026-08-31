import { describe, expect, it } from "vitest";
import { planIntents } from "../../src/planner.js";
import { extractSymbols } from "../../src/symbols.js";

describe("multi-intent planner", () => {
  it("plans the canonical request and deduplicates shared context", () => {
    const text = "Before I start DEMO-1042, show me the ticket details, create a branch name and use stoker to list atlas-demo.";
    const plan = planIntents(text, extractSymbols(text));
    expect(plan.operations.map(({ id }) => id)).toEqual(["ticket_details", "start_ticket", "branch_name", "tool_action"]);
    expect(plan.requirements.filter((requirement) => requirement === "jira.issue:DEMO-1042")).toHaveLength(1);
    expect(new Set(plan.requirements).size).toBe(plan.requirements.length);
    expect(plan.operations.find(({ id }) => id === "branch_name")?.dependsOn).toEqual(["ticket_details"]);
  });

  it("uses the general placeholder only when no core intent matches", () => {
    expect(planIntents("Explain dependency injection", []).operations.map(({ id }) => id)).toEqual(["general_query"]);
  });
});
