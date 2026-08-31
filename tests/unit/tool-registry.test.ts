import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createScout } from "../../src/app.js";
import { formatGitHubPackageChain, formatGitHubPrInspection, formatGitHubReviewThreads, parseStokerTable } from "../../src/tool-registry.js";

describe("safe tool registry", () => {
  it("ships extensible built-ins and gates a new CLI on its saved mock contract", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-tools-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    expect(scout.toolRegistry.list().map(({ id }) => id)).toEqual(["stoker", "git", "webpage", "github_pr"]);

    const saved = scout.toolRegistry.save({
      id: "node_version", name: "Node version", description: "Read the installed Node version.", enabled: true,
      aliases: ["version checker"], triggers: ["check node version"], type: "cli", command: "node",
      actions: { inspect: { mode: "read", args: ["--version"], targetPattern: "^[a-z]+$" } },
    });
    expect(saved).toMatchObject({ enabled: false, supported: true, tested: false });
    expect(() => scout.toolRegistry.setEnabled(saved.id, true)).toThrow(/mock test/);
    expect(scout.toolRegistry.testSaved(saved.id, "inspect", "site")).toMatchObject({ passed: true, action: { command: "node", args: ["--version"], shell: false } });
    expect(scout.toolRegistry.setEnabled(saved.id, true)).toMatchObject({ enabled: true, tested: true });
    const result = await scout.toolRegistry.run(saved.id, "inspect", "site");
    expect(result).toMatchObject({ tool: "node_version", action: "inspect", target: "site", exitCode: 0, shell: false, command: "node", args: ["--version"] });
    expect(result.stdout).toMatch(/^v\d+/);
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("rejects shell syntax and blocks private webpage targets", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-tools-safe-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    expect(() => scout.toolRegistry.save({ id: "unsafe", name: "Unsafe", description: "Unsafe command example.", enabled: false, type: "cli", command: "atlas", actions: { inspect: { mode: "read", args: ["-c", "echo {target}; whoami"], targetPattern: ".+" } } })).toThrow(/shell syntax/);
    await expect(scout.toolRegistry.run("webpage", "read", "http://127.0.0.1/private")).rejects.toThrow(/Private, loopback and link-local/);
    await expect(scout.toolRegistry.run("webpage", "read", "file:///etc/passwd")).rejects.toThrow(/validation/);
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("runs the built-in Git read contract with exact arguments", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-git-tool-"));
    expect(spawnSync("git", ["init", root], { stdio: "ignore" }).status).toBe(0);
    const scout = createScout({ dataRoot: join(root, "scout-data"), loadEnvFile: false });
    const result = await scout.toolRegistry.run("git", "status", root);
    expect(result).toMatchObject({ tool: "git", action: "status", exitCode: 0, command: "git", args: ["-C", root, "status", "--short", "--branch"], shell: false });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("populates Stoker's typed read catalog and previews the fixed Vagrant transport", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-stoker-tool-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const stoker = scout.toolRegistry.get("stoker")!;
    expect(Object.keys(stoker.actions)).toEqual(["list", "local", "sites", "domains", "servers", "users", "jobs", "records", "associations", "deployment_groups", "commands", "version"]);
    expect(stoker.actions.list).toMatchObject({ mode: "read", description: expect.stringContaining("staging deployments"), exampleTarget: "atlas-demo" });
    const preview = scout.toolRegistry.testSaved("stoker", "list", "atlas-demo");
    expect(preview).toMatchObject({ passed: true, action: {
      command: "vagrant", cwd: join(process.env.HOME!, "vagrant-stack"), shell: false, mode: "read",
      args: ["ssh", "stack", "--no-tty", "-c", "exec env HOME='/home/vagrant' '/usr/local/bin/stoker' '--disable-update-check' '--no-ansi' '--no-interaction' 'deployment:list' '-e' 'staging' 'atlas-demo'"],
    } });
    expect(scout.toolRegistry.resolveRequest("stoker", "Use stoker to list jobs on demo-machine", "atlas-demo")).toEqual({ action: "jobs", target: "demo-machine" });
    expect(scout.toolRegistry.resolveRequest("stoker", "Show Stoker DNS records for example.com", "atlas-demo")).toEqual({ action: "records", target: "example.com" });
    expect(scout.toolRegistry.resolveRequest("stoker", "What Stoker servers exist?", "atlas-demo")).toEqual({ action: "servers", target: "all" });
    expect(scout.toolRegistry.resolveRequest("stoker", "Can you check what staging sites exist for atlas-demo using stoker?", "soho-home")).toEqual({ action: "list", target: "atlas-demo" });
    expect(scout.toolRegistry.testSaved("stoker", "list", "atlas-demo;whoami")).toMatchObject({ passed: false });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("ships a read-only GitHub PR evidence adapter with exact fixture contracts", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-github-pr-tool-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    const tool = scout.toolRegistry.get("github_pr")!;
    const target = "https://github.com/example-org/sample-storefront/pull/42";
    expect(tool).toMatchObject({ enabled: true, supported: true, tested: true, type: "adapter", adapter: "github_pr" });
    expect(Object.keys(tool.actions)).toEqual(["inspect", "diff", "checks", "threads", "package_chain"]);
    expect(scout.toolRegistry.testSaved("github_pr", "inspect", target)).toMatchObject({ passed: true, action: { command: "gh", args: ["pr", "view", target, "--json", expect.stringContaining("headRefOid")], shell: false, mode: "read" } });
    expect(scout.toolRegistry.testSaved("github_pr", "inspect", "https://example.com/not-a-pr")).toMatchObject({ passed: false });
    await expect(scout.toolRegistry.run("github_pr", "inspect", target)).resolves.toMatchObject({ stdout: expect.stringContaining("Head: DEMO-1042-atlas-cache-catalog-lookups @ 42abc000fixture") });
    await expect(scout.toolRegistry.run("github_pr", "checks", target)).resolves.toMatchObject({ records: [expect.objectContaining({ name: "fixture-tests", state: "SUCCESS" })] });
    await expect(scout.toolRegistry.run("github_pr", "threads", target)).resolves.toMatchObject({ stdout: expect.stringContaining("unresolved: 1") });
    await expect(scout.toolRegistry.run("github_pr", "package_chain", target)).resolves.toMatchObject({ stdout: expect.stringContaining("Dependency files (0)") });
    expect(scout.toolRegistry.resolveRequest("github_pr", `Use PR Evidence to show review threads for ${target}`, "unused")).toEqual({ action: "threads", target });
    expect(scout.toolRegistry.resolveRequest("github_pr", "Use PR Evidence for the package chain of PR #42", "unused")).toEqual({ action: "package_chain", target: "42" });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("normalizes exact GitHub head, unresolved thread and dependency-chain evidence", () => {
    const url = "https://github.com/example-org/app/pull/7";
    const view = { number: 7, url, title: "Update package", state: "OPEN", headRefName: "feature", headRefOid: "abc123", baseRefName: "main", author: { login: "dev" }, files: [{ path: "composer.lock", additions: 2, deletions: 2 }], changedFiles: 1, commits: [], reviews: [], statusCheckRollup: [], body: `See https://github.com/example-org/package/pull/8` };
    expect(formatGitHubPrInspection(view)).toContain("Head: feature @ abc123");
    const threads = formatGitHubReviewThreads({ data: { repository: { pullRequest: { reviewThreads: { nodes: [{ isResolved: false, isOutdated: false, path: "src/app.ts", line: 12, comments: { nodes: [{ author: { login: "reviewer" }, body: "Cover the fallback", url: `${url}#discussion`, createdAt: "2026-01-01" }] } }, { isResolved: true, path: "src/old.ts", comments: { nodes: [] } }] } } } } });
    expect(threads).toMatchObject({ text: expect.stringContaining("unresolved: 1"), records: [expect.objectContaining({ path: "src/app.ts", author: "reviewer" })] });
    const chain = formatGitHubPackageChain(view, `diff --git a/composer.lock b/composer.lock\n--- a/composer.lock\n+++ b/composer.lock\n-\"reference\": \"old\"\n+\"reference\": \"new\"`);
    expect(chain.text).toContain("composer.lock");
    expect(chain.text).toContain("https://github.com/example-org/package/pull/8");
    expect(chain.text).toContain('+"reference": "new"');
    expect(formatGitHubPackageChain(view, "", []).text).toContain("Linked pull requests (0)");
  });

  it("parses complete Stoker tables and fails closed on truncated evidence", () => {
    const output = `+--------+---------+\n| Handle | Alias   |\n+--------+---------+\n| atlas   | staging |\n+--------+---------+\nTotal 1 record`;
    expect(parseStokerTable(output, ["Handle", "Alias"])).toEqual([{ Handle: "atlas", Alias: "staging" }]);
    expect(parseStokerTable("No results found", ["Handle", "Alias"])).toEqual([]);
    expect(() => parseStokerTable(output.replace("Total 1", "Total 2"), ["Handle", "Alias"])).toThrow(/incomplete/);
  });
});
