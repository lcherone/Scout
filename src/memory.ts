import { createHash, randomUUID } from "node:crypto";
import type Database from "better-sqlite3";
import type { KnownAlias } from "./symbols.js";

export interface MemoryEntity {
  id: string;
  kind: string;
  canonicalKey: string;
  name: string;
  title?: string;
  data: unknown;
  mcpExposed?: boolean;
}

export interface SearchHit {
  kind: string;
  refId: string;
  title: string;
  body: string;
}

export interface KnowledgeHit {
  id: string;
  kind: string;
  title: string;
  summary: string;
}

export interface InteractionHit {
  id: string;
  sessionId: string;
  question: string;
  summary: string;
  createdAt: string;
}

export interface EntityDetail extends MemoryEntity {
  aliases: Array<{ id: string; alias: string; mcpExposed: boolean }>;
  facts: Array<{ id: string; category: string; text: string; origin: string; mcpExposed: boolean }>;
  relationships: Array<{ id: string; relation: string; direction: "incoming" | "outgoing"; entityId: string; entityName: string; entityKind: string; mcpExposed: boolean; entityMcpExposed: boolean }>;
  sources: Array<{ provider: string; kind: string; externalKey: string; fetchedAt: string }>;
  interactions: Array<{ id: string; question: string; createdAt: string }>;
}

export interface KnowledgeProposal {
  id: string;
  kind: string;
  summary: string;
  payload: Record<string, unknown>;
  status: "pending" | "accepted" | "rejected";
  createdAt: string;
}

export interface EntityListItem { id: string; kind: string; name: string; title?: string; canonicalKey: string; updatedAt: string; factCount: number; relationshipCount: number; mcpExposed: boolean; }

export interface KnowledgeSearchResult extends EntityListItem { matchSummary: string; score: number; }

export interface McpKnowledgeRecord {
  id: string;
  kind: string;
  canonicalKey: string;
  name: string;
  title?: string;
  aliases: string[];
  facts: Array<{ category: string; text: string; origin: string }>;
  relationships: Array<{ relation: string; direction: "incoming" | "outgoing"; entityId: string; entityName: string; entityKind: string }>;
}

export interface StoredInteraction {
  id: string;
  sessionId: string;
  parentInteractionId?: string;
  question: string;
  plan: unknown;
  context: unknown;
  result: unknown;
  providerUsed?: string;
  createdAt: string;
}

export interface StoredFact {
  id: string;
  entityId: string;
  category: string;
  text: string;
  origin: string;
  data: Record<string, unknown>;
  mcpExposed: boolean;
}

export interface StoredSession {
  id: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  interactionCount: number;
  rootQuestion: string;
  latestQuestion: string;
}

export interface KnowledgeChange {
  id: string;
  action: string;
  subjectType: string;
  subjectId?: string;
  actor: string;
  createdAt: string;
}

const now = () => new Date().toISOString();

export class MemoryStore {
  constructor(private readonly database: Database.Database) {}

  upsertEntity(input: Omit<MemoryEntity, "id">): MemoryEntity {
    const existing = this.database.prepare("SELECT id, created_at, first_seen_at FROM entities WHERE canonical_key = ?").get(input.canonicalKey) as { id: string; created_at: string; first_seen_at: string } | undefined;
    const timestamp = now();
    const id = existing?.id ?? randomUUID();
    this.database.prepare(`
      INSERT INTO entities (id, kind, canonical_key, name, title, data_json, created_at, updated_at, first_seen_at, last_seen_at, mcp_exposed)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(canonical_key) DO UPDATE SET
        kind = excluded.kind, name = excluded.name, title = excluded.title,
        data_json = excluded.data_json, updated_at = excluded.updated_at,
        last_seen_at = excluded.last_seen_at
    `).run(id, input.kind, input.canonicalKey, input.name, input.title ?? null, JSON.stringify(input.data), existing?.created_at ?? timestamp, timestamp, existing?.first_seen_at ?? timestamp, timestamp, input.mcpExposed ? 1 : 0);
    this.index("entity", id, input.title ?? input.name, `${input.canonicalKey} ${input.name} ${JSON.stringify(input.data)}`);
    return { id, ...input };
  }

  attachAlias(entityId: string, alias: string): void {
    this.database.prepare(`
      INSERT OR IGNORE INTO aliases (id, entity_id, alias, normalized_alias, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(randomUUID(), entityId, alias, alias.trim().toLowerCase(), now());
  }

  listAliases(): KnownAlias[] {
    return this.database.prepare(`
      SELECT a.entity_id AS entityId, a.alias, e.kind, e.canonical_key AS canonicalKey, e.name
      FROM aliases a JOIN entities e ON e.id = a.entity_id
    `).all() as KnownAlias[];
  }

  listMcpAliases(): KnownAlias[] {
    return this.database.prepare(`
      SELECT a.entity_id AS entityId, a.alias, e.kind, e.canonical_key AS canonicalKey, e.name
      FROM aliases a JOIN entities e ON e.id = a.entity_id
      WHERE a.mcp_exposed = 1 AND e.mcp_exposed = 1
    `).all() as KnownAlias[];
  }

  resolveAlias(alias: string): MemoryEntity | undefined {
    const row = this.database.prepare(`
      SELECT e.id, e.kind, e.canonical_key AS canonicalKey, e.name, e.title, e.data_json AS dataJson, e.mcp_exposed AS mcpExposed
      FROM aliases a JOIN entities e ON e.id = a.entity_id
      WHERE a.normalized_alias = ? ORDER BY e.updated_at DESC LIMIT 1
    `).get(alias.trim().toLowerCase()) as { id: string; kind: string; canonicalKey: string; name: string; title?: string; dataJson: string; mcpExposed: number } | undefined;
    return row ? { id: row.id, kind: row.kind, canonicalKey: row.canonicalKey, name: row.name, title: row.title, data: JSON.parse(row.dataJson) as unknown, mcpExposed: Boolean(row.mcpExposed) } : undefined;
  }

  findEntityReference(reference: string): MemoryEntity | undefined {
    const normalized = reference.trim().toLowerCase();
    const row = this.database.prepare(`
      SELECT DISTINCT e.id, e.kind, e.canonical_key AS canonicalKey, e.name, e.title,
        e.data_json AS dataJson, e.mcp_exposed AS mcpExposed
      FROM entities e LEFT JOIN aliases a ON a.entity_id = e.id
      WHERE lower(e.id) = ? OR lower(e.canonical_key) = ? OR a.normalized_alias = ?
      LIMIT 1
    `).get(normalized, normalized, normalized) as { id: string; kind: string; canonicalKey: string; name: string; title?: string; dataJson: string; mcpExposed: number } | undefined;
    return row ? { id: row.id, kind: row.kind, canonicalKey: row.canonicalKey, name: row.name, title: row.title, data: JSON.parse(row.dataJson), mcpExposed: Boolean(row.mcpExposed) } : undefined;
  }

  getEntity(id: string): MemoryEntity | undefined {
    const row = this.database.prepare("SELECT id, kind, canonical_key AS canonicalKey, name, title, data_json AS dataJson, mcp_exposed AS mcpExposed FROM entities WHERE id = ?").get(id) as { id: string; kind: string; canonicalKey: string; name: string; title?: string; dataJson: string; mcpExposed: number } | undefined;
    return row ? { id: row.id, kind: row.kind, canonicalKey: row.canonicalKey, name: row.name, title: row.title, data: JSON.parse(row.dataJson) as unknown, mcpExposed: Boolean(row.mcpExposed) } : undefined;
  }

  getEntityDetail(id: string): EntityDetail | undefined {
    const entity = this.getEntity(id);
    if (!entity) return undefined;
    const aliases = (this.database.prepare("SELECT id, alias, mcp_exposed AS mcpExposed FROM aliases WHERE entity_id = ? ORDER BY alias").all(id) as Array<{ id: string; alias: string; mcpExposed: number }>).map((item) => ({ ...item, mcpExposed: Boolean(item.mcpExposed) }));
    const facts = (this.database.prepare("SELECT id, category, text, origin, mcp_exposed AS mcpExposed FROM facts WHERE entity_id = ? ORDER BY category, created_at").all(id) as Array<{ id: string; category: string; text: string; origin: string; mcpExposed: number }>).map((item) => ({ ...item, mcpExposed: Boolean(item.mcpExposed) }));
    const relationships = this.database.prepare(`
      SELECT r.id, r.relation, 'outgoing' AS direction, e.id AS entityId, e.name AS entityName, e.kind AS entityKind, r.mcp_exposed AS mcpExposed, e.mcp_exposed AS entityMcpExposed
      FROM relationships r JOIN entities e ON e.id = r.to_entity_id WHERE r.from_entity_id = ?
      UNION ALL
      SELECT r.id, r.relation, 'incoming' AS direction, e.id AS entityId, e.name AS entityName, e.kind AS entityKind, r.mcp_exposed AS mcpExposed, e.mcp_exposed AS entityMcpExposed
      FROM relationships r JOIN entities e ON e.id = r.from_entity_id WHERE r.to_entity_id = ?
      ORDER BY relation, entityName
    `).all(id, id) as Array<Omit<EntityDetail["relationships"][number], "mcpExposed" | "entityMcpExposed"> & { mcpExposed: number; entityMcpExposed: number }>;
    const normalizedRelationships = relationships.map((item) => ({ ...item, mcpExposed: Boolean(item.mcpExposed), entityMcpExposed: Boolean(item.entityMcpExposed) }));
    const sources = this.database.prepare(`
      SELECT s.provider, s.kind, s.external_key AS externalKey, s.fetched_at AS fetchedAt
      FROM entity_sources es JOIN source_snapshots s ON s.id = es.source_snapshot_id
      WHERE es.entity_id = ? ORDER BY s.fetched_at DESC
    `).all(id) as EntityDetail["sources"];
    const interactions = this.database.prepare(`
      SELECT id, question, created_at AS createdAt FROM interactions
      WHERE context_json LIKE ? ORDER BY created_at DESC LIMIT 10
    `).all(`%${entity.canonicalKey}%`) as EntityDetail["interactions"];
    return { ...entity, aliases, facts, relationships: normalizedRelationships, sources, interactions };
  }

  listEntities(kind?: string): EntityListItem[] {
    const rows = this.database.prepare(`
      SELECT e.id, e.kind, e.name, e.title, e.canonical_key AS canonicalKey, e.updated_at AS updatedAt, e.mcp_exposed AS mcpExposed,
        (SELECT COUNT(*) FROM facts f WHERE f.entity_id = e.id) AS factCount,
        (SELECT COUNT(*) FROM relationships r WHERE r.from_entity_id = e.id OR r.to_entity_id = e.id) AS relationshipCount
      FROM entities e WHERE (? IS NULL OR e.kind = ?) ORDER BY COALESCE(e.title, e.name)
    `).all(kind ?? null, kind ?? null) as Array<Omit<EntityListItem, "mcpExposed"> & { mcpExposed: number }>;
    return rows.map((item) => ({ ...item, mcpExposed: Boolean(item.mcpExposed) }));
  }

  entityKindCounts(): Record<string, number> {
    const rows = this.database.prepare("SELECT kind, COUNT(*) AS count FROM entities GROUP BY kind").all() as Array<{ kind: string; count: number }>;
    return Object.fromEntries(rows.map(({ kind, count }) => [kind, count]));
  }

  getMcpKnowledge(reference: string): McpKnowledgeRecord | undefined {
    const normalized = reference.trim().toLowerCase();
    const row = this.database.prepare(`
      SELECT DISTINCT e.id, e.kind, e.canonical_key AS canonicalKey, e.name, e.title
      FROM entities e LEFT JOIN aliases a ON a.entity_id = e.id
      WHERE e.mcp_exposed = 1 AND (lower(e.id) = ? OR lower(e.canonical_key) = ? OR (a.mcp_exposed = 1 AND a.normalized_alias = ?))
      LIMIT 1
    `).get(normalized, normalized, normalized) as { id: string; kind: string; canonicalKey: string; name: string; title?: string } | undefined;
    if (!row) return undefined;
    const aliases = (this.database.prepare("SELECT alias FROM aliases WHERE entity_id = ? AND mcp_exposed = 1 ORDER BY alias").all(row.id) as Array<{ alias: string }>).map(({ alias }) => alias);
    const facts = this.database.prepare("SELECT category, text, origin FROM facts WHERE entity_id = ? AND mcp_exposed = 1 ORDER BY category, created_at").all(row.id) as McpKnowledgeRecord["facts"];
    const relationships = this.database.prepare(`
      SELECT r.relation, 'outgoing' AS direction, e.id AS entityId, e.name AS entityName, e.kind AS entityKind
      FROM relationships r JOIN entities e ON e.id = r.to_entity_id
      WHERE r.from_entity_id = ? AND r.mcp_exposed = 1 AND e.mcp_exposed = 1
      UNION ALL
      SELECT r.relation, 'incoming' AS direction, e.id AS entityId, e.name AS entityName, e.kind AS entityKind
      FROM relationships r JOIN entities e ON e.id = r.from_entity_id
      WHERE r.to_entity_id = ? AND r.mcp_exposed = 1 AND e.mcp_exposed = 1
      ORDER BY relation, entityName
    `).all(row.id, row.id) as McpKnowledgeRecord["relationships"];
    return { ...row, aliases, facts, relationships };
  }

  storeSourceSnapshot(provider: string, kind: string, externalKey: string, payload: unknown): string {
    const payloadJson = JSON.stringify(payload);
    const contentHash = createHash("sha256").update(payloadJson).digest("hex");
    const existing = this.database.prepare("SELECT id FROM source_snapshots WHERE provider = ? AND kind = ? AND external_key = ?").get(provider, kind, externalKey) as { id: string } | undefined;
    const id = existing?.id ?? randomUUID();
    this.database.prepare(`
      INSERT INTO source_snapshots (id, provider, kind, external_key, fetched_at, content_hash, payload_json)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, kind, external_key) DO UPDATE SET
        fetched_at = excluded.fetched_at, content_hash = excluded.content_hash, payload_json = excluded.payload_json
    `).run(id, provider, kind, externalKey, now(), contentHash, payloadJson);
    return id;
  }

  getFreshSource<T>(provider: string, kind: string, externalKey: string, maxAgeMinutes: number): { payload: T; fetchedAt: string } | undefined {
    if (maxAgeMinutes <= 0) return undefined;
    const row = this.database.prepare(`SELECT fetched_at AS fetchedAt, payload_json AS payloadJson FROM source_snapshots
      WHERE provider = ? AND kind = ? AND lower(external_key) = lower(?)`).get(provider, kind, externalKey) as { fetchedAt: string; payloadJson: string } | undefined;
    if (!row || Date.now() - Date.parse(row.fetchedAt) > maxAgeMinutes * 60_000) return undefined;
    return { payload: JSON.parse(row.payloadJson) as T, fetchedAt: row.fetchedAt };
  }

  linkEntitySource(entityId: string, sourceSnapshotId: string): void {
    this.database.prepare("INSERT OR IGNORE INTO entity_sources (entity_id, source_snapshot_id) VALUES (?, ?)").run(entityId, sourceSnapshotId);
  }

  linkEntities(fromEntityId: string, relation: string, toEntityId: string, sourceSnapshotId?: string): void {
    const timestamp = now();
    this.database.prepare(`
      INSERT INTO relationships (id, from_entity_id, relation, to_entity_id, source_snapshot_id, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(from_entity_id, relation, to_entity_id) DO UPDATE SET
        source_snapshot_id = excluded.source_snapshot_id, updated_at = excluded.updated_at
    `).run(randomUUID(), fromEntityId, relation, toEntityId, sourceSnapshotId ?? null, timestamp, timestamp);
  }

  addFact(input: { entityId: string; category: string; text: string; origin: "source" | "manual" | "deterministic" | "ai" | "agent"; confidence?: number; sourceSnapshotId?: string }): boolean {
    const existing = this.database.prepare("SELECT id FROM facts WHERE entity_id = ? AND category = ? AND text = ?").get(input.entityId, input.category, input.text) as { id: string } | undefined;
    const timestamp = now();
    const id = existing?.id ?? randomUUID();
    if (existing) {
      this.database.prepare("UPDATE facts SET origin = ?, confidence = ?, source_snapshot_id = ?, updated_at = ? WHERE id = ?").run(input.origin, input.confidence ?? null, input.sourceSnapshotId ?? null, timestamp, id);
    } else {
      this.database.prepare(`INSERT INTO facts (id, entity_id, category, text, origin, confidence, source_snapshot_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(id, input.entityId, input.category, input.text, input.origin, input.confidence ?? null, input.sourceSnapshotId ?? null, timestamp, timestamp);
    }
    this.index("fact", id, input.category, input.text);
    return !existing;
  }

  updateEntity(id: string, input: Omit<MemoryEntity, "id">, actor: "user" | "ai" | "agent" = "user"): MemoryEntity {
    const before = this.getEntity(id);
    if (!before) throw new Error("Knowledge record not found.");
    const conflict = this.database.prepare("SELECT id FROM entities WHERE canonical_key = ? AND id <> ?").get(input.canonicalKey, id);
    if (conflict) throw new Error("Canonical key is already used by another record.");
    const timestamp = now();
    this.database.prepare(`UPDATE entities SET kind = ?, canonical_key = ?, name = ?, title = ?, data_json = ?, mcp_exposed = ?, updated_at = ?, last_seen_at = ? WHERE id = ?`)
      .run(input.kind, input.canonicalKey, input.name, input.title ?? null, JSON.stringify(input.data), input.mcpExposed ? 1 : 0, timestamp, timestamp, id);
    const after = { id, ...input };
    this.index("entity", id, input.title ?? input.name, `${input.canonicalKey} ${input.name} ${JSON.stringify(input.data)}`);
    this.recordChange("update", "entity", id, before, after, actor);
    return after;
  }

  createEntity(input: Omit<MemoryEntity, "id">, actor: "user" | "ai" | "agent" = "user"): MemoryEntity {
    if (this.database.prepare("SELECT id FROM entities WHERE canonical_key = ?").get(input.canonicalKey)) throw new Error("Canonical key is already used by another record.");
    const entity = this.upsertEntity(input);
    this.recordChange("create", "entity", entity.id, undefined, entity, actor);
    return entity;
  }

  deleteEntity(id: string, actor: "user" | "ai" | "agent" = "user"): void {
    const before = this.getEntityDetail(id);
    if (!before) throw new Error("Knowledge record not found.");
    this.database.prepare("DELETE FROM search_index WHERE kind = 'entity' AND ref_id = ?").run(id);
    this.database.prepare("DELETE FROM entities WHERE id = ?").run(id);
    this.recordChange("delete", "entity", id, before, undefined, actor);
  }

  saveAlias(entityId: string, alias: string, aliasId?: string, mcpExposed = false): string {
    if (!this.getEntity(entityId)) throw new Error("Knowledge record not found.");
    const normalized = alias.trim().toLowerCase();
    if (!normalized) throw new Error("Alias is required.");
    const duplicate = this.database.prepare("SELECT id, entity_id AS entityId FROM aliases WHERE normalized_alias = ?").get(normalized) as { id: string; entityId: string } | undefined;
    if (duplicate && duplicate.id !== aliasId) {
      if (duplicate.entityId === entityId) return duplicate.id;
      throw new Error("Alias is already attached to another record.");
    }
    if (aliasId) {
      const before = this.database.prepare("SELECT id, alias FROM aliases WHERE id = ? AND entity_id = ?").get(aliasId, entityId);
      if (!before) throw new Error("Alias not found.");
      this.database.prepare("UPDATE aliases SET alias = ?, normalized_alias = ?, mcp_exposed = ? WHERE id = ?").run(alias.trim(), normalized, mcpExposed ? 1 : 0, aliasId);
      this.recordChange("update", "alias", aliasId, before, { id: aliasId, entityId, alias: alias.trim(), mcpExposed }, "user");
      return aliasId;
    }
    const id = randomUUID();
    this.database.prepare("INSERT INTO aliases (id, entity_id, alias, normalized_alias, created_at, mcp_exposed) VALUES (?, ?, ?, ?, ?, ?)").run(id, entityId, alias.trim(), normalized, now(), mcpExposed ? 1 : 0);
    this.recordChange("create", "alias", id, undefined, { id, entityId, alias: alias.trim(), mcpExposed }, "user");
    return id;
  }

  deleteAlias(entityId: string, aliasId: string): void {
    const before = this.database.prepare("SELECT id, entity_id AS entityId, alias FROM aliases WHERE id = ? AND entity_id = ?").get(aliasId, entityId);
    if (!before) throw new Error("Alias not found.");
    this.database.prepare("DELETE FROM aliases WHERE id = ?").run(aliasId);
    this.recordChange("delete", "alias", aliasId, before, undefined, "user");
  }

  saveFact(entityId: string, input: { category: string; text: string; data?: Record<string, unknown>; mcpExposed?: boolean }, factId?: string, actor: "user" | "ai" | "agent" = "user"): string {
    if (!this.getEntity(entityId)) throw new Error("Knowledge record not found.");
    const timestamp = now();
    if (factId) {
      const before = this.database.prepare("SELECT id, entity_id AS entityId, category, text, origin, data_json AS dataJson, confidence, source_snapshot_id AS sourceSnapshotId FROM facts WHERE id = ? AND entity_id = ?").get(factId, entityId) as { id: string; entityId: string; category: string; text: string; origin: string; dataJson: string; confidence?: number; sourceSnapshotId?: string } | undefined;
      if (!before) throw new Error("Fact not found.");
      const contentChanged = before.category !== input.category || before.text !== input.text;
      const nextOrigin = actor === "user" ? (contentChanged ? "manual" : before.origin) : actor;
      const nextData = input.data ?? JSON.parse(before.dataJson);
      this.database.prepare("UPDATE facts SET category = ?, text = ?, data_json = ?, origin = ?, confidence = ?, source_snapshot_id = ?, mcp_exposed = ?, updated_at = ? WHERE id = ?")
        .run(input.category, input.text, JSON.stringify(nextData), nextOrigin, contentChanged ? 1 : before.confidence ?? null, contentChanged ? null : before.sourceSnapshotId ?? null, input.mcpExposed ? 1 : 0, timestamp, factId);
      this.index("fact", factId, input.category, input.text);
      this.recordChange("update", "fact", factId, before, { id: factId, entityId, ...input, data: nextData, origin: nextOrigin }, actor);
      return factId;
    }
    const id = randomUUID();
    const origin = actor === "user" ? "manual" : actor;
    this.database.prepare("INSERT INTO facts (id, entity_id, category, text, data_json, origin, confidence, created_at, updated_at, mcp_exposed) VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?, ?)")
      .run(id, entityId, input.category, input.text, JSON.stringify(input.data ?? {}), origin, timestamp, timestamp, input.mcpExposed ? 1 : 0);
    this.index("fact", id, input.category, input.text);
    this.recordChange("create", "fact", id, undefined, { id, entityId, ...input, origin }, actor);
    return id;
  }

  getFact(factId: string): StoredFact | undefined {
    const row = this.database.prepare("SELECT id, entity_id AS entityId, category, text, data_json AS dataJson, origin, mcp_exposed AS mcpExposed FROM facts WHERE id = ?").get(factId) as Omit<StoredFact, "data" | "mcpExposed"> & { dataJson: string; mcpExposed: number } | undefined;
    return row ? { id: row.id, entityId: row.entityId, category: row.category, text: row.text, origin: row.origin, data: JSON.parse(row.dataJson), mcpExposed: Boolean(row.mcpExposed) } : undefined;
  }

  deleteFact(entityId: string, factId: string, actor: "user" | "ai" | "agent" = "user"): void {
    const before = this.database.prepare("SELECT id, entity_id AS entityId, category, text, origin FROM facts WHERE id = ? AND entity_id = ?").get(factId, entityId);
    if (!before) throw new Error("Fact not found.");
    this.database.prepare("DELETE FROM search_index WHERE kind = 'fact' AND ref_id = ?").run(factId);
    this.database.prepare("DELETE FROM facts WHERE id = ?").run(factId);
    this.recordChange("delete", "fact", factId, before, undefined, actor);
  }

  saveRelationship(fromEntityId: string, input: { relation: string; toEntityId: string; mcpExposed?: boolean }, relationshipId?: string, actor: "user" | "ai" | "agent" = "user"): string {
    if (!this.getEntity(fromEntityId) || !this.getEntity(input.toEntityId)) throw new Error("Both connected records must exist.");
    const timestamp = now();
    const duplicate = this.database.prepare("SELECT id FROM relationships WHERE from_entity_id = ? AND relation = ? AND to_entity_id = ?").get(fromEntityId, input.relation, input.toEntityId) as { id: string } | undefined;
    if (duplicate && duplicate.id !== relationshipId) return duplicate.id;
    if (relationshipId) {
      const before = this.database.prepare("SELECT id, from_entity_id AS fromEntityId, relation, to_entity_id AS toEntityId FROM relationships WHERE id = ?").get(relationshipId);
      if (!before) throw new Error("Connection not found.");
      this.database.prepare("UPDATE relationships SET from_entity_id = ?, relation = ?, to_entity_id = ?, source_snapshot_id = NULL, mcp_exposed = ?, updated_at = ? WHERE id = ?")
        .run(fromEntityId, input.relation, input.toEntityId, input.mcpExposed ? 1 : 0, timestamp, relationshipId);
      this.recordChange("update", "relationship", relationshipId, before, { id: relationshipId, fromEntityId, ...input }, actor);
      return relationshipId;
    }
    const id = randomUUID();
    this.database.prepare("INSERT INTO relationships (id, from_entity_id, relation, to_entity_id, created_at, updated_at, mcp_exposed) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(id, fromEntityId, input.relation, input.toEntityId, timestamp, timestamp, input.mcpExposed ? 1 : 0);
    this.recordChange("create", "relationship", id, undefined, { id, fromEntityId, ...input }, actor);
    return id;
  }

  getRelationship(relationshipId: string): { id: string; fromEntityId: string; relation: string; toEntityId: string; mcpExposed: boolean } | undefined {
    const row = this.database.prepare("SELECT id, from_entity_id AS fromEntityId, relation, to_entity_id AS toEntityId, mcp_exposed AS mcpExposed FROM relationships WHERE id = ?").get(relationshipId) as { id: string; fromEntityId: string; relation: string; toEntityId: string; mcpExposed: number } | undefined;
    return row ? { ...row, mcpExposed: Boolean(row.mcpExposed) } : undefined;
  }

  deleteRelationship(relationshipId: string, actor: "user" | "ai" | "agent" = "user"): void {
    const before = this.database.prepare("SELECT id, from_entity_id AS fromEntityId, relation, to_entity_id AS toEntityId FROM relationships WHERE id = ?").get(relationshipId);
    if (!before) throw new Error("Connection not found.");
    this.database.prepare("DELETE FROM relationships WHERE id = ?").run(relationshipId);
    this.recordChange("delete", "relationship", relationshipId, before, undefined, actor);
  }

  createProposal(kind: string, summary: string, payload: Record<string, unknown>): KnowledgeProposal {
    const id = randomUUID();
    const createdAt = now();
    this.database.prepare("INSERT INTO knowledge_proposals (id, kind, summary, payload_json, status, created_at) VALUES (?, ?, ?, ?, 'pending', ?)")
      .run(id, kind, summary, JSON.stringify(payload), createdAt);
    return { id, kind, summary, payload, status: "pending", createdAt };
  }

  listProposals(status?: KnowledgeProposal["status"], limit = 50): KnowledgeProposal[] {
    const rows = this.database.prepare(`
      SELECT id, kind, summary, payload_json AS payloadJson, status, created_at AS createdAt
      FROM knowledge_proposals WHERE (? IS NULL OR status = ?) ORDER BY created_at DESC LIMIT ?
    `).all(status ?? null, status ?? null, limit) as Array<{ id: string; kind: string; summary: string; payloadJson: string; status: KnowledgeProposal["status"]; createdAt: string }>;
    return rows.map((row) => ({ id: row.id, kind: row.kind, summary: row.summary, payload: JSON.parse(row.payloadJson), status: row.status, createdAt: row.createdAt }));
  }

  listKnowledgeChanges(limit = 50): KnowledgeChange[] {
    return this.database.prepare(`
      SELECT id, action, subject_type AS subjectType, subject_id AS subjectId, actor, created_at AS createdAt
      FROM knowledge_changes ORDER BY created_at DESC LIMIT ?
    `).all(limit) as KnowledgeChange[];
  }

  getProposal(id: string): KnowledgeProposal | undefined {
    const row = this.database.prepare("SELECT id, kind, summary, payload_json AS payloadJson, status, created_at AS createdAt FROM knowledge_proposals WHERE id = ?").get(id) as { id: string; kind: string; summary: string; payloadJson: string; status: KnowledgeProposal["status"]; createdAt: string } | undefined;
    return row ? { id: row.id, kind: row.kind, summary: row.summary, payload: JSON.parse(row.payloadJson), status: row.status, createdAt: row.createdAt } : undefined;
  }

  decideProposal(id: string, status: "accepted" | "rejected"): void {
    const proposal = this.getProposal(id);
    if (!proposal || proposal.status !== "pending") throw new Error("Knowledge proposal is no longer pending.");
    this.database.prepare("UPDATE knowledge_proposals SET status = ?, decided_at = ? WHERE id = ?").run(status, now(), id);
    this.recordChange(status, "proposal", id, proposal, { ...proposal, status }, "user");
  }

  private recordChange(action: string, subjectType: string, subjectId: string | undefined, before: unknown, after: unknown, actor: "user" | "source" | "ai" | "agent"): void {
    this.database.prepare("INSERT INTO knowledge_changes (id, action, subject_type, subject_id, before_json, after_json, actor, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
      .run(randomUUID(), action, subjectType, subjectId ?? null, before === undefined ? null : JSON.stringify(before), after === undefined ? null : JSON.stringify(after), actor, now());
  }

  ensureSession(sessionId: string | undefined, title: string): string {
    const existing = sessionId ? this.database.prepare("SELECT id FROM sessions WHERE id = ?").get(sessionId) : undefined;
    const id = existing ? sessionId! : randomUUID();
    const timestamp = now();
    if (existing) this.database.prepare("UPDATE sessions SET updated_at = ? WHERE id = ?").run(timestamp, id);
    else this.database.prepare("INSERT INTO sessions (id, title, created_at, updated_at) VALUES (?, ?, ?, ?)").run(id, title.slice(0, 120), timestamp, timestamp);
    return id;
  }

  recordInteraction(input: { id?: string; sessionId: string; parentInteractionId?: string; question: string; plan: unknown; context: unknown; result: unknown; providerUsed?: string }): string {
    const id = input.id ?? randomUUID();
    this.database.prepare(`INSERT INTO interactions (id, session_id, parent_interaction_id, question, plan_json, context_json, result_json, provider_used, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(id, input.sessionId, input.parentInteractionId ?? null, input.question, JSON.stringify(input.plan), JSON.stringify(input.context), JSON.stringify(input.result), input.providerUsed ?? null, now());
    this.index("interaction", id, input.question, `${input.question}\n${this.interactionSearchText(input.result)}`);
    return id;
  }

  getInteraction(id: string): StoredInteraction | undefined {
    const row = this.database.prepare(`
      SELECT id, session_id AS sessionId, parent_interaction_id AS parentInteractionId, question,
        plan_json AS planJson, context_json AS contextJson, result_json AS resultJson,
        provider_used AS providerUsed, created_at AS createdAt
      FROM interactions WHERE id = ?
    `).get(id) as { id: string; sessionId: string; parentInteractionId?: string; question: string; planJson: string; contextJson: string; resultJson: string; providerUsed?: string; createdAt: string } | undefined;
    return row ? { id: row.id, sessionId: row.sessionId, parentInteractionId: row.parentInteractionId, question: row.question, plan: JSON.parse(row.planJson), context: JSON.parse(row.contextJson), result: JSON.parse(row.resultJson), providerUsed: row.providerUsed, createdAt: row.createdAt } : undefined;
  }

  getInteractionBranch(leafId: string): StoredInteraction[] {
    const branch: StoredInteraction[] = [];
    const seen = new Set<string>();
    let current = this.getInteraction(leafId);
    while (current) {
      if (seen.has(current.id)) throw new Error("Interaction branch contains a cycle.");
      seen.add(current.id);
      branch.unshift(current);
      if (!current.parentInteractionId) break;
      current = this.getInteraction(current.parentInteractionId);
      if (branch.length >= 100) throw new Error("Interaction branch is too deep.");
    }
    return branch;
  }

  listSessions(limit = 100): StoredSession[] {
    return this.database.prepare(`
      SELECT s.id, COALESCE(s.title, '') AS title, s.created_at AS createdAt, s.updated_at AS updatedAt,
        COUNT(i.id) AS interactionCount,
        COALESCE((SELECT question FROM interactions root WHERE root.session_id = s.id ORDER BY root.created_at ASC LIMIT 1), '') AS rootQuestion,
        COALESCE((SELECT question FROM interactions latest WHERE latest.session_id = s.id ORDER BY latest.created_at DESC LIMIT 1), '') AS latestQuestion
      FROM sessions s LEFT JOIN interactions i ON i.session_id = s.id
      GROUP BY s.id ORDER BY s.updated_at DESC LIMIT ?
    `).all(limit) as StoredSession[];
  }

  getSessionInteractions(sessionId: string): StoredInteraction[] {
    const rows = this.database.prepare(`
      SELECT id, session_id AS sessionId, parent_interaction_id AS parentInteractionId, question,
        plan_json AS planJson, context_json AS contextJson, result_json AS resultJson,
        provider_used AS providerUsed, created_at AS createdAt
      FROM interactions WHERE session_id = ? ORDER BY created_at ASC
    `).all(sessionId) as Array<{ id: string; sessionId: string; parentInteractionId?: string; question: string; planJson: string; contextJson: string; resultJson: string; providerUsed?: string; createdAt: string }>;
    return rows.map((row) => ({ id: row.id, sessionId: row.sessionId, parentInteractionId: row.parentInteractionId, question: row.question, plan: JSON.parse(row.planJson), context: JSON.parse(row.contextJson), result: JSON.parse(row.resultJson), providerUsed: row.providerUsed, createdAt: row.createdAt }));
  }

  mergeEntities(sourceEntityId: string, targetEntityId: string, actor: "user" | "ai" | "agent" = "user"): MemoryEntity {
    if (sourceEntityId === targetEntityId) throw new Error("Choose two different Knowledge records to merge.");
    const source = this.getEntityDetail(sourceEntityId);
    const target = this.getEntityDetail(targetEntityId);
    if (!source || !target) throw new Error("Both Knowledge records must exist.");
    if (source.kind !== target.kind) throw new Error("Only Knowledge records of the same kind can be merged.");
    this.database.transaction(() => {
      this.database.prepare(`INSERT OR IGNORE INTO aliases (id, entity_id, alias, normalized_alias, created_at, mcp_exposed)
        SELECT id, ?, alias, normalized_alias, created_at, mcp_exposed FROM aliases WHERE entity_id = ?`).run(targetEntityId, sourceEntityId);
      this.database.prepare("UPDATE facts SET entity_id = ?, updated_at = ? WHERE entity_id = ?").run(targetEntityId, now(), sourceEntityId);
      this.database.prepare(`INSERT OR IGNORE INTO entity_sources (entity_id, source_snapshot_id)
        SELECT ?, source_snapshot_id FROM entity_sources WHERE entity_id = ?`).run(targetEntityId, sourceEntityId);
      this.database.prepare(`INSERT OR IGNORE INTO relationships (id, from_entity_id, relation, to_entity_id, data_json, source_snapshot_id, created_at, updated_at, mcp_exposed)
        SELECT id, ?, relation, to_entity_id, data_json, source_snapshot_id, created_at, updated_at, mcp_exposed FROM relationships WHERE from_entity_id = ? AND to_entity_id <> ?`).run(targetEntityId, sourceEntityId, targetEntityId);
      this.database.prepare(`INSERT OR IGNORE INTO relationships (id, from_entity_id, relation, to_entity_id, data_json, source_snapshot_id, created_at, updated_at, mcp_exposed)
        SELECT id, from_entity_id, relation, ?, data_json, source_snapshot_id, created_at, updated_at, mcp_exposed FROM relationships WHERE to_entity_id = ? AND from_entity_id <> ?`).run(targetEntityId, sourceEntityId, targetEntityId);
      this.database.prepare("DELETE FROM relationships WHERE from_entity_id = ? OR to_entity_id = ?").run(sourceEntityId, sourceEntityId);
      this.database.prepare("DELETE FROM search_index WHERE kind = 'entity' AND ref_id = ?").run(sourceEntityId);
      this.database.prepare("DELETE FROM entities WHERE id = ?").run(sourceEntityId);
    })();
    this.recordChange("merge", "entity", targetEntityId, source, { target, mergedSourceId: sourceEntityId }, actor);
    return this.getEntity(targetEntityId)!;
  }

  exportData(): Record<string, unknown[]> {
    const tables = ["entities", "aliases", "relationships", "facts", "source_snapshots", "entity_sources", "sessions", "interactions", "usage_stats", "knowledge_proposals", "knowledge_changes"];
    return Object.fromEntries(tables.map((table) => [table, this.database.prepare(`SELECT * FROM ${table}`).all() as unknown[]]));
  }

  search(query: string, limit = 8): SearchHit[] {
    const terms = query.toLowerCase().match(/[a-z0-9]+/g)?.filter((term) => term.length > 1).slice(0, 8) ?? [];
    if (!terms.length) return [];
    const match = terms.map((term) => `"${term}"*`).join(" OR ");
    return this.database.prepare("SELECT kind, ref_id AS refId, title, body FROM search_index WHERE search_index MATCH ? ORDER BY rank LIMIT ?").all(match, limit) as SearchHit[];
  }

  searchKnowledge(query: string, limit = 8): KnowledgeHit[] {
    const stopWords = new Set(["about", "do", "find", "in", "know", "knowledge", "local", "me", "please", "remembered", "scout", "show", "tell", "the", "we", "what"]);
    const words = query.toLowerCase().match(/[a-z0-9]+/g)?.filter((term) => term.length > 1) ?? [];
    const meaningful = words.filter((term) => !stopWords.has(term));
    const terms = (meaningful.length ? meaningful : words).slice(0, 8);
    if (!terms.length) return [];
    const match = terms.map((term) => `"${term}"*`).join(" AND ");
    const hits = this.database.prepare("SELECT kind, ref_id AS refId, title, body FROM search_index WHERE search_index MATCH ? AND kind = 'entity' ORDER BY rank LIMIT ?").all(match, limit) as SearchHit[];
    return hits
      .map(({ refId }) => this.knowledgeHit(refId))
      .filter((hit): hit is KnowledgeHit => Boolean(hit))
      .slice(0, limit)
  }

  searchKnowledgeEntities(query: string, kind?: string, limit = 50): KnowledgeSearchResult[] {
    const queryTerms = this.interactionTerms(query);
    if (!queryTerms.length) return [];
    const rows = this.database.prepare(`
      SELECT e.id, e.kind, e.name, e.title, e.canonical_key AS canonicalKey, e.data_json AS dataJson,
        e.updated_at AS updatedAt, e.mcp_exposed AS mcpExposed,
        (SELECT COUNT(*) FROM facts f WHERE f.entity_id = e.id) AS factCount,
        (SELECT COUNT(*) FROM relationships r WHERE r.from_entity_id = e.id OR r.to_entity_id = e.id) AS relationshipCount,
        COALESCE((SELECT group_concat(a.alias, ' ') FROM aliases a WHERE a.entity_id = e.id), '') AS aliases,
        COALESCE((SELECT group_concat(f.category || ' ' || f.text, ' ') FROM facts f WHERE f.entity_id = e.id), '') AS facts,
        COALESCE((SELECT group_concat(value, ' ') FROM (
          SELECT r.relation || ' ' || linked.name || ' ' || COALESCE(linked.title, '') || ' ' || linked.canonical_key AS value
          FROM relationships r JOIN entities linked ON linked.id = r.to_entity_id WHERE r.from_entity_id = e.id
          UNION ALL
          SELECT r.relation || ' ' || linked.name || ' ' || COALESCE(linked.title, '') || ' ' || linked.canonical_key AS value
          FROM relationships r JOIN entities linked ON linked.id = r.from_entity_id WHERE r.to_entity_id = e.id
        )), '') AS relationships,
        COALESCE((SELECT group_concat(s.provider || ' ' || s.kind || ' ' || s.external_key, ' ')
          FROM entity_sources es JOIN source_snapshots s ON s.id = es.source_snapshot_id WHERE es.entity_id = e.id), '') AS sources
      FROM entities e WHERE (? IS NULL OR e.kind = ?)
    `).all(kind ?? null, kind ?? null) as Array<Omit<EntityListItem, "mcpExposed"> & { dataJson: string; aliases: string; facts: string; relationships: string; sources: string; mcpExposed: number }>;
    const requiredMatches = queryTerms.length <= 3 ? queryTerms.length : Math.max(3, Math.ceil(queryTerms.length * 0.65));
    const normalizedQuery = query.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    const fieldDefinitions = [
      { key: "identity", label: "title or ID", weight: 12 },
      { key: "aliases", label: "aliases", weight: 10 },
      { key: "facts", label: "known facts", weight: 8 },
      { key: "details", label: "record details", weight: 7 },
      { key: "relationships", label: "connections", weight: 5 },
      { key: "sources", label: "source references", weight: 4 },
    ] as const;
    return rows.flatMap((row) => {
      const fields = {
        identity: `${row.id} ${row.canonicalKey} ${row.name} ${row.title ?? ""}`,
        aliases: row.aliases,
        facts: row.facts,
        details: row.dataJson,
        relationships: row.relationships,
        sources: row.sources,
      };
      const termSets = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, new Set(this.interactionTerms(value, false))])) as Record<keyof typeof fields, Set<string>>;
      const matchesTerm = (terms: Set<string>, queryTerm: string) => [...terms].some((term) => term === queryTerm || (queryTerm.length >= 4 && term.length >= 4 && (term.startsWith(queryTerm) || queryTerm.startsWith(term))));
      const matchedTerms = new Set<string>();
      const sourceMatches = fieldDefinitions.map((field) => {
        const matches = queryTerms.filter((term) => matchesTerm(termSets[field.key], term));
        matches.forEach((term) => matchedTerms.add(term));
        return { ...field, matches: matches.length };
      }).filter(({ matches }) => matches > 0);
      if (matchedTerms.size < requiredMatches) return [];
      const phraseBonus = normalizedQuery && Object.entries(fields).some(([, value]) => value.toLowerCase().replace(/[^a-z0-9]+/g, " ").includes(normalizedQuery)) ? 20 : 0;
      const score = phraseBonus + queryTerms.reduce((total, term) => total + Math.max(...fieldDefinitions.map((field) => matchesTerm(termSets[field.key], term) ? field.weight : 0)), 0);
      const matchSummary = `Matched ${sourceMatches.sort((left, right) => right.matches * right.weight - left.matches * left.weight).slice(0, 2).map(({ label }) => label).join(" and ")}`;
      return [{ id: row.id, kind: row.kind, name: row.name, title: row.title, canonicalKey: row.canonicalKey, updatedAt: row.updatedAt, factCount: row.factCount, relationshipCount: row.relationshipCount, mcpExposed: Boolean(row.mcpExposed), matchSummary, score }];
    }).sort((left, right) => right.score - left.score || (left.title ?? left.name).localeCompare(right.title ?? right.name)).slice(0, limit);
  }

  searchInteractions(query: string, limit = 5): InteractionHit[] {
    const queryTerms = this.interactionTerms(query);
    if (!queryTerms.length) return [];
    const match = queryTerms.map((term) => `"${term}"*`).join(" OR ");
    const candidates = this.database.prepare(`
      SELECT i.id, i.session_id AS sessionId, i.question, i.result_json AS resultJson, i.created_at AS createdAt
      FROM search_index s JOIN interactions i ON i.id = s.ref_id
      WHERE s.search_index MATCH ? AND s.kind = 'interaction'
      ORDER BY s.rank LIMIT ?
    `).all(match, Math.max(limit * 12, 48)) as Array<{ id: string; sessionId: string; question: string; resultJson: string; createdAt: string }>;
    const requiredMatches = queryTerms.length <= 4 ? queryTerms.length : Math.max(4, Math.ceil(queryTerms.length * 0.7));
    const eligible = candidates
      .filter(({ question }) => !this.isKnowledgeLookup(question))
      .map((candidate) => {
        const result = JSON.parse(candidate.resultJson) as unknown;
        const questionTerms = new Set(this.interactionTerms(candidate.question, false));
        const resultText = this.interactionSearchText(result);
        const resultTerms = new Set(this.interactionTerms(resultText, false));
        const questionMatches = queryTerms.filter((term) => questionTerms.has(term)).length;
        const resultMatches = queryTerms.filter((term) => resultTerms.has(term)).length;
        const matches = new Set(queryTerms.filter((term) => questionTerms.has(term) || resultTerms.has(term))).size;
        return { candidate, result, matches, questionMatches, score: matches * 10 + questionMatches * 3 + resultMatches };
      })
      .filter(({ result }) => !this.isHistoryResult(result))
      .filter(({ matches }) => matches >= requiredMatches)
      .sort((left, right) => right.score - left.score || right.candidate.createdAt.localeCompare(left.candidate.createdAt));
    const directPromptMatches = eligible.filter(({ questionMatches }) => questionMatches >= requiredMatches);
    return (directPromptMatches.length ? directPromptMatches : eligible)
      .slice(0, limit)
      .map(({ candidate, result }) => ({
        id: candidate.id,
        sessionId: candidate.sessionId,
        question: candidate.question,
        summary: this.interactionSummary(result),
        createdAt: candidate.createdAt,
      }));
  }

  knowledgeHit(entityId: string): KnowledgeHit | undefined {
    const entity = this.getEntity(entityId);
    return entity ? { id: entity.id, kind: entity.kind, title: entity.title ?? entity.name, summary: this.entitySummary(entity) } : undefined;
  }

  counts(): { projects: number; tickets: number; people: number; recent: number; total: number } {
    const count = (kind?: string) => {
      const row = kind
        ? this.database.prepare("SELECT COUNT(*) AS count FROM entities WHERE kind = ?").get(kind)
        : this.database.prepare("SELECT COUNT(*) AS count FROM entities").get();
      return Number((row as { count: number }).count);
    };
    return {
      projects: count("project"), tickets: count("jira_ticket"), people: count("person"),
      recent: Number((this.database.prepare("SELECT COUNT(*) AS count FROM interactions").get() as { count: number }).count), total: count(),
    };
  }

  private index(kind: string, refId: string, title: string, body: string): void {
    this.database.prepare("DELETE FROM search_index WHERE kind = ? AND ref_id = ?").run(kind, refId);
    this.database.prepare("INSERT INTO search_index (kind, ref_id, title, body) VALUES (?, ?, ?, ?)").run(kind, refId, title, body);
  }

  private interactionTerms(value: string, removeStopWords = true): string[] {
    const stopWords = new Set(["about", "and", "can", "could", "do", "for", "from", "in", "know", "knowledge", "local", "me", "of", "please", "plus", "remember", "remembered", "scout", "show", "tell", "the", "this", "to", "we", "what", "you"]);
    const words = value.toLowerCase().match(/[a-z0-9]+/g) ?? [];
    return [...new Set(words
      .filter((word) => word.length > 1 && (!removeStopWords || !stopWords.has(word)))
      .map((word) => {
        let stem = word;
        if (stem.length > 5 && stem.endsWith("ing")) stem = stem.slice(0, -3);
        else if (stem.length > 4 && stem.endsWith("ed")) stem = stem.slice(0, -2);
        else if (stem.length > 4 && stem.endsWith("es")) stem = stem.slice(0, -2);
        else if (stem.length > 3 && stem.endsWith("s")) stem = stem.slice(0, -1);
        if (stem.length > 4 && stem.endsWith("e")) stem = stem.slice(0, -1);
        return stem;
      }))];
  }

  private interactionResultText(value: unknown, depth = 0): string {
    if (depth > 6 || value === null || value === undefined) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    if (Array.isArray(value)) return value.map((item) => this.interactionResultText(item, depth + 1)).filter(Boolean).join("\n");
    if (typeof value === "object") return Object.values(value as Record<string, unknown>).map((item) => this.interactionResultText(item, depth + 1)).filter(Boolean).join("\n");
    return "";
  }

  private interactionSearchText(result: unknown): string {
    if (result && typeof result === "object") {
      const record = result as Record<string, unknown>;
      const preferred = [record.summary, record.output].filter((value): value is string => typeof value === "string" && Boolean(value.trim()));
      if (preferred.length) return preferred.join("\n");
    }
    return this.interactionResultText(result);
  }

  private interactionSummary(result: unknown): string {
    if (result && typeof result === "object") {
      const record = result as Record<string, unknown>;
      const preferred = [record.summary, record.output].find((value): value is string => typeof value === "string" && Boolean(value.trim()));
      if (preferred) return this.plainTextSummary(preferred).slice(0, 1_200);
    }
    return this.plainTextSummary(this.interactionResultText(result)).slice(0, 1_200) || "Stored interaction";
  }

  private plainTextSummary(value: string): string {
    return value
      .replace(/\r\n?/g, "\n")
      .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/\[([^\]]+)\]\(([^)]+)\)/g, "$1 ($2)")
      .replace(/<[^>]+>/g, " ")
      .split("\n")
      .map((line) => line.trim()
        .replace(/^#{1,6}\s+/, "")
        .replace(/^>\s?/, "")
        .replace(/^(?:[-+*]|\d+[.)])\s+/, "")
        .replace(/^(?:[-*_]\s*){3,}$/, "")
        .replace(/\*\*|__|~~|`/g, ""))
      .filter(Boolean)
      .join(" · ")
      .replace(/\s+/g, " ")
      .trim();
  }

  private isHistoryResult(result: unknown): boolean {
    return Boolean(result && typeof result === "object" && (result as Record<string, unknown>).outputTitle === "Relevant history");
  }

  private isKnowledgeLookup(question: string): boolean {
    return /\b(?:what|anything)\s+(?:do\s+)?(?:we|you)\s+(?:know|remember)|\bsearch\s+(?:local\s+)?knowledge\b/i.test(question);
  }

  private entitySummary(entity: MemoryEntity): string {
    const data = entity.data as Record<string, unknown> | null;
    if (entity.kind === "jira_ticket") {
      return ["Jira ticket", data?.status, data?.description].filter(Boolean).join(" · ");
    }
    if (entity.kind === "project") {
      const jira = Array.isArray(data?.jiraProjects) ? data.jiraProjects.join(", ") : undefined;
      return ["Project", jira ? `Jira ${jira}` : undefined].filter(Boolean).join(" · ");
    }
    if (entity.kind === "github_pull_request") return `GitHub pull request · ${String(data?.state ?? "stored")}`;
    if (entity.kind === "github_repository") return "GitHub repository";
    if (entity.kind === "person") return "Person";
    if (entity.kind === "tool") return "Local tool";
    return entity.kind.replaceAll("_", " ");
  }
}
