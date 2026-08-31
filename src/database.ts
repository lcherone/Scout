import Database from "better-sqlite3";

const migrations = [
  `
    CREATE TABLE IF NOT EXISTS entities (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      canonical_key TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL,
      title TEXT,
      data_json TEXT NOT NULL DEFAULT '{}',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      first_seen_at TEXT NOT NULL,
      last_seen_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS aliases (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      alias TEXT NOT NULL,
      normalized_alias TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(entity_id, normalized_alias)
    );

    CREATE INDEX IF NOT EXISTS aliases_normalized_alias_idx ON aliases(normalized_alias);

    CREATE TABLE IF NOT EXISTS source_snapshots (
      id TEXT PRIMARY KEY,
      provider TEXT NOT NULL,
      kind TEXT NOT NULL,
      external_key TEXT NOT NULL,
      fetched_at TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      UNIQUE(provider, kind, external_key)
    );

    CREATE TABLE IF NOT EXISTS relationships (
      id TEXT PRIMARY KEY,
      from_entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      relation TEXT NOT NULL,
      to_entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      data_json TEXT NOT NULL DEFAULT '{}',
      source_snapshot_id TEXT REFERENCES source_snapshots(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(from_entity_id, relation, to_entity_id)
    );

    CREATE TABLE IF NOT EXISTS facts (
      id TEXT PRIMARY KEY,
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      category TEXT NOT NULL,
      text TEXT NOT NULL,
      data_json TEXT NOT NULL DEFAULT '{}',
      origin TEXT NOT NULL CHECK(origin IN ('source', 'manual', 'deterministic', 'ai', 'agent')),
      confidence REAL,
      source_snapshot_id TEXT REFERENCES source_snapshots(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      title TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS interactions (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
      question TEXT NOT NULL,
      plan_json TEXT NOT NULL DEFAULT '[]',
      context_json TEXT NOT NULL DEFAULT '{}',
      result_json TEXT NOT NULL DEFAULT '{}',
      provider_used TEXT,
      created_at TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS usage_stats (
      subject_type TEXT NOT NULL,
      subject_id TEXT NOT NULL,
      run_count INTEGER NOT NULL DEFAULT 0,
      last_used_at TEXT,
      PRIMARY KEY(subject_type, subject_id)
    );
  `,
  `
    CREATE VIRTUAL TABLE IF NOT EXISTS search_index USING fts5(
      kind,
      ref_id UNINDEXED,
      title,
      body
    );
  `,
  `
    DELETE FROM search_index WHERE kind = 'interaction';
    INSERT INTO search_index (kind, ref_id, title, body)
      SELECT 'interaction', id, question, question FROM interactions;
  `,
  `
    CREATE TABLE IF NOT EXISTS entity_sources (
      entity_id TEXT NOT NULL REFERENCES entities(id) ON DELETE CASCADE,
      source_snapshot_id TEXT NOT NULL REFERENCES source_snapshots(id) ON DELETE CASCADE,
      PRIMARY KEY(entity_id, source_snapshot_id)
    );
  `,
  `
    UPDATE entities SET canonical_key = 'person:jira:' || substr(canonical_key, 8)
    WHERE kind = 'person' AND canonical_key LIKE 'person:%' AND canonical_key NOT LIKE 'person:%:%'
      AND EXISTS (
        SELECT 1 FROM relationships r JOIN entities source ON source.id = r.from_entity_id
        WHERE r.to_entity_id = entities.id AND source.kind = 'jira_ticket'
      );
    UPDATE entities SET canonical_key = 'person:github:' || substr(canonical_key, 8)
    WHERE kind = 'person' AND canonical_key LIKE 'person:%' AND canonical_key NOT LIKE 'person:%:%'
      AND EXISTS (
        SELECT 1 FROM relationships r JOIN entities source ON source.id = r.from_entity_id
        WHERE r.to_entity_id = entities.id AND source.kind = 'github_pull_request'
      );
    UPDATE entities SET canonical_key = 'person:local:' || substr(canonical_key, 8)
    WHERE kind = 'person' AND canonical_key LIKE 'person:%' AND canonical_key NOT LIKE 'person:%:%';
  `,
  `
    ALTER TABLE interactions ADD COLUMN parent_interaction_id TEXT REFERENCES interactions(id) ON DELETE SET NULL;
    CREATE INDEX interactions_parent_idx ON interactions(parent_interaction_id);
  `,
  `
    CREATE TABLE IF NOT EXISTS knowledge_proposals (
      id TEXT PRIMARY KEY,
      kind TEXT NOT NULL,
      summary TEXT NOT NULL,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL CHECK(status IN ('pending', 'accepted', 'rejected')) DEFAULT 'pending',
      created_at TEXT NOT NULL,
      decided_at TEXT
    );

    CREATE TABLE IF NOT EXISTS knowledge_changes (
      id TEXT PRIMARY KEY,
      action TEXT NOT NULL,
      subject_type TEXT NOT NULL,
      subject_id TEXT,
      before_json TEXT,
      after_json TEXT,
      actor TEXT NOT NULL CHECK(actor IN ('user', 'source', 'ai', 'agent')),
      created_at TEXT NOT NULL
    );

    CREATE INDEX IF NOT EXISTS knowledge_proposals_status_idx ON knowledge_proposals(status, created_at);
    CREATE INDEX IF NOT EXISTS knowledge_changes_subject_idx ON knowledge_changes(subject_type, subject_id, created_at);
  `,
  `
    ALTER TABLE entities ADD COLUMN mcp_exposed INTEGER NOT NULL DEFAULT 0 CHECK(mcp_exposed IN (0, 1));
    ALTER TABLE aliases ADD COLUMN mcp_exposed INTEGER NOT NULL DEFAULT 0 CHECK(mcp_exposed IN (0, 1));
    ALTER TABLE facts ADD COLUMN mcp_exposed INTEGER NOT NULL DEFAULT 0 CHECK(mcp_exposed IN (0, 1));
    ALTER TABLE relationships ADD COLUMN mcp_exposed INTEGER NOT NULL DEFAULT 0 CHECK(mcp_exposed IN (0, 1));
  `,
  `
    DELETE FROM search_index WHERE kind = 'interaction';
    INSERT INTO search_index (kind, ref_id, title, body)
      SELECT 'interaction', id, question, question || char(10) || result_json FROM interactions;
  `,
  `
    DELETE FROM search_index WHERE kind = 'interaction';
    INSERT INTO search_index (kind, ref_id, title, body)
      SELECT 'interaction', id, question,
        question || char(10) || CASE
          WHEN json_extract(result_json, '$.summary') IS NOT NULL OR json_extract(result_json, '$.output') IS NOT NULL
            THEN COALESCE(json_extract(result_json, '$.summary'), '') || char(10) || COALESCE(json_extract(result_json, '$.output'), '')
          ELSE result_json
        END
      FROM interactions;
  `,
];

export function openDatabase(filename: string): Database.Database {
  const database = new Database(filename);
  database.pragma("foreign_keys = ON");
  database.pragma("journal_mode = WAL");
  migrate(database);
  return database;
}

export function migrate(database: Database.Database): void {
  database.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      applied_at TEXT NOT NULL
    );
  `);

  const applied = database.prepare("SELECT 1 FROM schema_migrations WHERE version = ?");
  const record = database.prepare(
    "INSERT INTO schema_migrations (version, applied_at) VALUES (?, ?)",
  );

  migrations.forEach((sql, index) => {
    const version = index + 1;
    if (applied.get(version)) return;

    database.transaction(() => {
      database.exec(sql);
      record.run(version, new Date().toISOString());
    })();
  });
}
