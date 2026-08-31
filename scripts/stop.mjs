#!/usr/bin/env node
import { spawnSync } from "node:child_process";

const defaultPort = 3721;

function requestedPort(args) {
  const optionIndex = args.indexOf("--port");
  const value = optionIndex >= 0 ? args[optionIndex + 1] : args.find((argument) => /^\d+$/.test(argument));
  const port = value === undefined ? defaultPort : Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    throw new Error("Port must be an integer between 1 and 65535.");
  }
  return port;
}

function listeningPids(port) {
  const result = spawnSync("lsof", ["-nP", "-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  if (result.error?.code === "ENOENT") throw new Error("The stop command requires lsof to locate the listening server process.");
  if (result.status !== 0 && result.status !== 1) throw new Error(result.stderr.trim() || `lsof failed with exit code ${result.status}.`);
  return [...new Set(result.stdout.split(/\s+/).filter(Boolean).map(Number).filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid))];
}

function processDetails(pid) {
  const result = spawnSync("ps", ["-o", "ppid=,command=", "-p", String(pid)], { encoding: "utf8" });
  const match = /^\s*(\d+)\s+(.+)$/s.exec(result.stdout.trim());
  return match ? { parentPid: Number(match[1]), command: match[2] } : undefined;
}

function watcherAncestors(pids) {
  const matches = [];
  for (const pid of pids) {
    let current = processDetails(pid)?.parentPid;
    for (let depth = 0; current && depth < 4; depth += 1) {
      const details = processDetails(current);
      if (!details) break;
      const isTsxWatcher = /node\s+\S*tsx\s+watch\s+src\/main\.ts(?:\s|$)/.test(details.command);
      const isNpmDev = /^npm run dev(?::live)?(?:\s|$)/.test(details.command);
      if (!isTsxWatcher && !isNpmDev) break;
      matches.push(current);
      current = details.parentPid;
    }
  }
  return [...new Set(matches)];
}

function signal(pids, name) {
  for (const pid of pids) {
    try { process.kill(pid, name); }
    catch (error) { if (error?.code !== "ESRCH") throw error; }
  }
}

const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

async function waitForPortRelease(port, pids, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!listeningPids(port).some((pid) => pids.includes(pid))) return true;
    await delay(100);
  }
  return !listeningPids(port).some((pid) => pids.includes(pid));
}

function isRunning(pid) {
  try { process.kill(pid, 0); return true; }
  catch (error) { if (error?.code === "ESRCH") return false; throw error; }
}

async function stopWatchers(pids) {
  if (!pids.length) return;
  signal(pids, "SIGTERM");
  const deadline = Date.now() + 2_000;
  while (Date.now() < deadline && pids.some(isRunning)) await delay(100);
  const remaining = pids.filter(isRunning);
  if (remaining.length) signal(remaining, "SIGKILL");
}

async function main() {
  const port = requestedPort(process.argv.slice(2));
  const pids = listeningPids(port);
  const watchers = watcherAncestors(pids);
  if (!pids.length) {
    process.stdout.write(`No server is listening on port ${port}.\n`);
    return;
  }

  process.stdout.write(`Stopping server on port ${port} with SIGTERM (PID ${pids.join(", ")})…\n`);
  signal(pids, "SIGTERM");
  if (await waitForPortRelease(port, pids, 5_000)) {
    await stopWatchers(watchers);
    process.stdout.write(`Server on port ${port} stopped gracefully.\n`);
    return;
  }

  process.stderr.write(`Server on port ${port} did not stop within 5 seconds; sending SIGKILL.\n`);
  signal(pids, "SIGKILL");
  if (!await waitForPortRelease(port, pids, 1_000)) throw new Error(`Could not release port ${port}.`);
  await stopWatchers(watchers);
  process.stdout.write(`Server on port ${port} stopped.\n`);
}

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
});
