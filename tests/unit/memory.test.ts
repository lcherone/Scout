import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/database.js";
import { MemoryStore } from "../../src/memory.js";

describe("memory store", () => {
  it("searches complete Knowledge records with collection scoping and weighted match reasons", () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const project = memory.upsertEntity({ kind: "project", canonicalKey: "project:soho-home", name: "Soho Home", data: { branchAlias: "sh" } });
    const ticket = memory.upsertEntity({ kind: "jira_ticket", canonicalKey: "jira:SS-6803", name: "SS-6803", title: "SS-6803 — Address line limit", data: { description: "Seko warehouse carrier addresses have a 35 character limit.", reporter: "Rebecca Hone", commit: "12c596e0f02310ed870505b03728ae740d3ba777" } });
    const other = memory.upsertEntity({ kind: "jira_ticket", canonicalKey: "jira:SS-7000", name: "SS-7000", title: "Unrelated task", data: { description: "A separate concern in release 12." } });
    memory.attachAlias(ticket.id, "carrier-cutoff");
    memory.addFact({ entityId: ticket.id, category: "requester", text: "Megan Hetherington", origin: "source" });
    memory.linkEntities(ticket.id, "belongs_to", project.id);

    expect(memory.searchKnowledgeEntities("address line limit", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id, matchSummary: expect.stringContaining("title or ID") })]);
    expect(memory.searchKnowledgeEntities("Seko warehouses", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id, matchSummary: expect.stringContaining("record details") })]);
    expect(memory.searchKnowledgeEntities("Megan Hetherington", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id, matchSummary: expect.stringContaining("known facts") })]);
    expect(memory.searchKnowledgeEntities("carrier cutoff", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id, matchSummary: expect.stringContaining("aliases") })]);
    expect(memory.searchKnowledgeEntities("Soho Home", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id, matchSummary: expect.stringContaining("connections") })]);
    expect(memory.searchKnowledgeEntities("Megan Hetherington", "project")).toEqual([]);
    expect(memory.searchKnowledgeEntities("separate concern", "jira_ticket")).toEqual([expect.objectContaining({ id: other.id })]);
    expect(memory.searchKnowledgeEntities("12c596e0f02310ed870505b03728ae740d3ba777", "jira_ticket")).toEqual([expect.objectContaining({ id: ticket.id })]);
    database.close();
  });

  it("keeps repeated entity, relationship, fact and snapshot ingestion idempotent", () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const project = memory.upsertEntity({ kind: "project", canonicalKey: "project:atlas-demo", name: "Atlas Demo Store", data: {} });
    const repeatedProject = memory.upsertEntity({ kind: "project", canonicalKey: "project:atlas-demo", name: "Atlas Demo Store", data: {} });
    const ticket = memory.upsertEntity({ kind: "jira_ticket", canonicalKey: "jira:DEMO-1042", name: "DEMO-1042", data: {} });
    const snapshot = memory.storeSourceSnapshot("jira", "issue", "DEMO-1042", { status: "In Progress" });
    const repeatedSnapshot = memory.storeSourceSnapshot("jira", "issue", "DEMO-1042", { status: "In Progress" });
    memory.linkEntities(ticket.id, "belongs_to", project.id, snapshot);
    memory.linkEntities(ticket.id, "belongs_to", project.id, snapshot);
    expect(memory.addFact({ entityId: ticket.id, category: "status", text: "In Progress", origin: "source", sourceSnapshotId: snapshot })).toBe(true);
    expect(memory.addFact({ entityId: ticket.id, category: "status", text: "In Progress", origin: "source", sourceSnapshotId: snapshot })).toBe(false);

    expect(repeatedProject.id).toBe(project.id);
    expect(repeatedSnapshot).toBe(snapshot);
    expect(database.prepare("SELECT COUNT(*) AS count FROM entities").get()).toEqual({ count: 2 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM relationships").get()).toEqual({ count: 1 });
    expect(database.prepare("SELECT COUNT(*) AS count FROM facts").get()).toEqual({ count: 1 });
    database.close();
  });

  it("resolves aliases, reads details, searches FTS and continues sessions", () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const entity = memory.upsertEntity({ kind: "project", canonicalKey: "project:atlas-demo", name: "Atlas Demo Store", data: { branchAlias: "atlas" } });
    memory.attachAlias(entity.id, "atlas");
    expect(memory.resolveAlias("atlas")?.id).toBe(entity.id);
    expect(memory.getEntity(entity.id)?.data).toEqual({ branchAlias: "atlas" });
    expect(memory.search("Atlas Demo Store")).toContainEqual(expect.objectContaining({ refId: entity.id, title: "Atlas Demo Store" }));
    const unrelated = memory.upsertEntity({ kind: "github_pull_request", canonicalKey: "github:example/noisy#1", name: "What we know about another store", data: { description: "Generic knowledge about a demo." } });
    expect(memory.searchKnowledge("What do we know about Atlas Demo Store?")).toEqual([expect.objectContaining({ id: entity.id })]);
    expect(memory.searchKnowledge("What do we know about Atlas Demo Store?")).not.toContainEqual(expect.objectContaining({ id: unrelated.id }));
    const session = memory.ensureSession(undefined, "First question");
    expect(memory.ensureSession(session, "Follow-up")).toBe(session);
    memory.recordInteraction({ sessionId: session, question: "Make Rules enable/disable look like Intents", plan: [], context: {}, result: { summary: "No Status/date plus green/red enabled/disabled toggling." } });
    const interactionHit = memory.search("Atlas Demo Store").find(({ kind }) => kind === "interaction");
    expect(interactionHit).toBeUndefined();
    expect(memory.searchInteractions("what do you know about Make Rules enable/disable?"))
      .toEqual([expect.objectContaining({ id: expect.any(String), sessionId: session, question: "Make Rules enable/disable look like Intents" })]);
    expect(memory.searchInteractions("what do you know status/date plus green/red toggle"))
      .toEqual([expect.objectContaining({ summary: "No Status/date plus green/red enabled/disabled toggling." })]);
    expect(memory.searchInteractions("what do you know about Atlas Demo Store?"))
      .toEqual([]);

    const homepageSession = memory.ensureSession(undefined, "Expand homepage suggestions");
    const homepageInteraction = memory.recordInteraction({ sessionId: homepageSession, question: "Expand homepage suggestions with more actions", plan: [], context: {}, result: { summary: "Added contextual detection and identifier parsing." } });
    const prSession = memory.ensureSession(undefined, "Inspect a pull request");
    memory.recordInteraction({ sessionId: prSession, question: "Inspect PR 3433", plan: [], context: {}, result: { output: "GitHub PR evidence", entities: [{ name: "Mobile expanded icon" }, { name: "Homepage spacing" }, { name: "Quick Search & Suggestions" }] } });
    expect(memory.searchInteractions("what do you know about Expand homepage suggestions"))
      .toEqual([expect.objectContaining({ id: homepageInteraction, sessionId: homepageSession })]);
    database.close();
  });

  it("returns Markdown-safe history summaries and excludes previous history lookup wrappers", () => {
    const database = openDatabase(":memory:");
    const memory = new MemoryStore(database);
    const sourceSession = memory.ensureSession(undefined, "Prepare SS-6777 performance work");
    const sourceId = memory.recordInteraction({
      sessionId: sourceSession,
      question: "Prepare SS-6777 performance work",
      plan: [],
      context: {},
      result: { output: "### Task\n\n**Status:** In Progress\n\n- Review performance\n- Verify larger PLPs\n\n[Ticket](https://jira.example.test/SS-6777)" },
    });
    const lookupSession = memory.ensureSession(undefined, "Who is working on SS-6777?");
    memory.recordInteraction({
      sessionId: lookupSession,
      question: "Who is working on SS-6777?",
      plan: [],
      context: {},
      result: { outputTitle: "Relevant history", output: "### Prepare SS-6777 performance work\n\n**Status:** In Progress" },
    });

    const hits = memory.searchInteractions("what do we know about SS-6777 performance work");
    expect(hits).toEqual([expect.objectContaining({
      id: sourceId,
      summary: "Task · Status: In Progress · Review performance · Verify larger PLPs · Ticket (https://jira.example.test/SS-6777)",
    })]);
    expect(hits[0]?.summary).not.toMatch(/#{1,6}|\*\*/);
    database.close();
  });
});
