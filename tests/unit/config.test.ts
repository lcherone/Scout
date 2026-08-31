import { existsSync, readFileSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { createScout } from "../../src/app.js";
import { readScoutConfig } from "../../src/config.js";

const temporaryRoots: string[] = [];

afterEach(async () => {
  await Promise.all(temporaryRoots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

describe("Scout configuration", () => {
  it("derives integration booleans without exposing values", () => {
    const config = readScoutConfig({
      loadEnvFile: false,
      env: {
        JIRA_BASE_URL: "https://jira.example.test",
        JIRA_EMAIL: "dev@example.test",
        JIRA_API_TOKEN: "jira-secret",
        GITHUB_TOKEN: "github-secret",
        OPENAI_API_KEY: "openai-secret",
      },
    });

    expect(config.integrations).toEqual({ jira: true, github: true, openai: true, mcp: true });
    expect(JSON.stringify(config)).not.toContain("secret");
  });

  it("keeps the env template limited to integration credentials", () => {
    const keys = readFileSync(".env.example", "utf8")
      .split("\n")
      .filter((line) => /^[A-Z][A-Z0-9_]*=/.test(line))
      .map((line) => line.split("=", 1)[0]);

    expect(keys).toEqual(["JIRA_BASE_URL", "JIRA_EMAIL", "JIRA_API_TOKEN", "GITHUB_TOKEN", "OPENAI_API_KEY"]);
  });

  it("keeps start live and development fixture-first", () => {
    const packageJson = JSON.parse(readFileSync("package.json", "utf8")) as { scripts: Record<string, string> };
    expect(packageJson.scripts.start).toContain("--live");
    expect(packageJson.scripts.dev).not.toContain("--live");
    expect(packageJson.scripts["start:fixture"]).not.toContain("--live");
  });

  it("uses code-owned defaults instead of environment settings", () => {
    const config = readScoutConfig({
      loadEnvFile: false,
      env: { PORT: "9999", SCOUT_DATA_ROOT: "/tmp/not-scout", OPENAI_MODEL: "unused" },
    });

    expect(config.port).toBe(3721);
    expect(config.paths.root).toMatch(/\.scout$/);
  });

  it("creates the local layout when shared services are constructed", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-config-"));
    temporaryRoots.push(root);
    const services = createScout({ dataRoot: root, loadEnvFile: false, env: {} });

    expect(existsSync(join(root, "data", "scout.sqlite"))).toBe(true);
    expect(existsSync(join(root, "config"))).toBe(true);
    expect(existsSync(join(root, "rules", "repositories"))).toBe(true);
    expect(services.jira.mode).toBe("fixture");
    expect((await services.jira.health()).available).toBe(true);
    services.close();
  });
});
