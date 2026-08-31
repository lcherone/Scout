import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { createScout } from "./app.js";

const [provider, reference, output] = process.argv.slice(2);
if (!provider || !reference || !output) {
  throw new Error("Usage: npm run capture:jira -- KEY output.json OR npm run capture:github -- PR_URL output.json");
}

const scout = createScout({ mode: "live" });
try {
  let captured: unknown;
  if (provider === "jira") {
    captured = await scout.jira.getIssue(reference);
  } else if (provider === "github") {
    const match = reference.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)$/i);
    if (!match) throw new Error("GitHub reference must be a full pull-request URL.");
    captured = await scout.github.getPullRequest(match[1]!, match[2]!, Number(match[3]));
  } else throw new Error(`Unsupported capture provider: ${provider}`);

  if (!captured) throw new Error(`${provider} source was not found.`);
  const filename = resolve(output);
  await mkdir(dirname(filename), { recursive: true });
  await writeFile(filename, `${JSON.stringify(captured, null, 2)}\n`, { mode: 0o600 });
  console.log(`Sanitized ${provider} fixture written to ${filename}`);
} finally {
  scout.close();
}
