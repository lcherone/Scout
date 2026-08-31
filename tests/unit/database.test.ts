import { describe, expect, it } from "vitest";
import { openDatabase } from "../../src/database.js";

describe("database migrations", () => {
  it("creates the Phase 03 memory, search, and provenance schema", () => {
    const database = openDatabase(":memory:");
    const tableRows = database
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
      .all() as Array<{ name: string }>;

    expect(tableRows.map(({ name }) => name)).toEqual(
      expect.arrayContaining([
        "aliases",
        "entities",
        "entity_sources",
        "facts",
        "interactions",
        "knowledge_changes",
        "knowledge_proposals",
        "relationships",
        "schema_migrations",
        "sessions",
        "source_snapshots",
        "usage_stats",
        "search_index",
      ]),
    );

    expect(database.pragma("foreign_keys", { simple: true })).toBe(1);
    expect(database.prepare("SELECT count(*) AS count FROM schema_migrations").get()).toEqual({ count: 10 });
    expect(database.prepare("SELECT mcp_exposed FROM entities LIMIT 1").columns()[0]?.name).toBe("mcp_exposed");
    expect(database.prepare("SELECT name FROM pragma_table_info('interactions') WHERE name = 'parent_interaction_id'").get()).toEqual({ name: "parent_interaction_id" });
    database.close();
  });
});
