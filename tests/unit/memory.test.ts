import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/database.js";
import { MemoryStore } from "../../src/memory.js";

describe("memory store", () => {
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
    const session = memory.ensureSession(undefined, "First question");
    expect(memory.ensureSession(session, "Follow-up")).toBe(session);
    memory.recordInteraction({ sessionId: session, question: "What do we know about Atlas Demo Store?", plan: [], context: {}, result: { raw: "must-not-enter-search-index" } });
    const interactionHit = memory.search("Atlas Demo Store").find(({ kind }) => kind === "interaction");
    expect(interactionHit?.body).toBe("What do we know about Atlas Demo Store?");
    expect(interactionHit?.body).not.toContain("must-not-enter-search-index");
    database.close();
  });
});
