import { describe, expect, it } from "vitest";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { createScout } from "../../src/app.js";
import { parseStokerTable } from "../../src/tool-registry.js";

describe("safe tool registry", () => {
  it("ships extensible built-ins and gates a new CLI on its saved mock contract", async () => {
    const root = await mkdtemp(join(tmpdir(), "scout-tools-"));
    const scout = createScout({ dataRoot: root, loadEnvFile: false });
    expect(scout.toolRegistry.list().map(({ id }) => id)).toEqual(["stoker", "git", "webpage"]);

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
    expect(scout.toolRegistry.testSaved("stoker", "list", "atlas-demo;whoami")).toMatchObject({ passed: false });
    scout.close(); await rm(root, { recursive: true, force: true });
  });

  it("parses complete Stoker tables and fails closed on truncated evidence", () => {
    const output = `+--------+---------+\n| Handle | Alias   |\n+--------+---------+\n| atlas   | staging |\n+--------+---------+\nTotal 1 record`;
    expect(parseStokerTable(output, ["Handle", "Alias"])).toEqual([{ Handle: "atlas", Alias: "staging" }]);
    expect(() => parseStokerTable(output.replace("Total 1", "Total 2"), ["Handle", "Alias"])).toThrow(/incomplete/);
  });
});
