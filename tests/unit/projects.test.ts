import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createScout } from "../../src/app.js";

describe("project mappings", () => {
  it("stores validated mappings outside source and uses them for project-aware branches", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-projects-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false, env: {} });
    scout.projects.save({ id: "alternate", name: "Alternate project", aliases: ["alternate"], jiraProjects: ["DEMO"], githubRepositories: [], branchAlias: "alt" });
    const result = await scout.query.run("Create a branch name for DEMO-1042");
    expect(result.output).toContain("DEMO-1042-alt-cache-catalog-lookups");
    expect(await readFile(scout.projects.filename, "utf8")).toContain('"branchAlias": "alt"');
    scout.close(); await rm(root, { recursive: true, force: true });
  });
});
