import type Database from "better-sqlite3";

export interface UsageStat { runCount: number; lastUsedAt?: string }

export class UsageStore {
  constructor(private readonly database: Database.Database) {}

  record(subjectType: "intent" | "rule" | "tool", subjectId: string): void {
    const timestamp = new Date().toISOString();
    this.database.prepare(`
      INSERT INTO usage_stats (subject_type, subject_id, run_count, last_used_at)
      VALUES (?, ?, 1, ?)
      ON CONFLICT(subject_type, subject_id) DO UPDATE SET
        run_count = run_count + 1, last_used_at = excluded.last_used_at
    `).run(subjectType, subjectId, timestamp);
  }

  get(subjectType: "intent" | "rule" | "tool", subjectId: string): UsageStat {
    const row = this.database.prepare(
      "SELECT run_count AS runCount, last_used_at AS lastUsedAt FROM usage_stats WHERE subject_type = ? AND subject_id = ?",
    ).get(subjectType, subjectId) as UsageStat | undefined;
    return row ?? { runCount: 0 };
  }
}
