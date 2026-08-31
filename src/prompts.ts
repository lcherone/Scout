import type { JiraIssue, PullRequestFixture, ToolFixtureResult } from "./fixtures.js";
import type { PlannedIntent } from "./planner.js";
import type { IntentDefinition } from "./intents.js";
import type { RuleRecord } from "./rules.js";

const branchStopWords = new Set([
  "a", "about", "after", "all", "also", "am", "an", "and", "are", "as", "at", "be", "been", "before", "being", "but", "by", "can", "could", "did", "do", "does", "doing", "for", "from", "had", "has", "have", "having", "how", "i", "if", "in", "into", "is", "it", "its", "just", "more", "most", "no", "nor", "not", "of", "on", "once", "only", "or", "other", "our", "out", "over", "should", "so", "some", "such", "than", "that", "the", "their", "then", "there", "these", "they", "this", "those", "through", "to", "too", "under", "up", "very", "was", "we", "were", "what", "when", "where", "which", "while", "who", "will", "with", "would", "you", "your",
]);

export function branchNameFor(issue: JiraIssue): string {
  const projectWords = new Set(`${issue.project.name} ${issue.project.branchAlias}`
    .toLowerCase()
    .match(/[a-z0-9]+/g) ?? []);
  const projectAliasWords = issue.project.branchAlias.toLowerCase().match(/[a-z0-9]+/g) ?? [];
  const ticketKey = issue.key.toLowerCase();
  const compactTicketKey = ticketKey.replace(/[^a-z0-9]/g, "");
  const summaryWords = (issue.summary.toLowerCase().match(/[a-z0-9]+/g) ?? [])
    .filter((word, index, allWords) => {
      const isTicketKey = word === ticketKey || word === compactTicketKey || `${word}-${allWords[index + 1] ?? ""}` === ticketKey;
      const isTicketKeySuffix = index > 0 && `${allWords[index - 1]}-${word}` === ticketKey;
      return !isTicketKey && !isTicketKeySuffix && !projectWords.has(word) && !branchStopWords.has(word);
    })
    .slice(0, Math.max(0, 5 - projectAliasWords.length));
  const suffix = [...projectAliasWords, ...summaryWords].slice(0, 5);
  return `${issue.key}-${suffix.join("-") || "work"}`;
}

function clipped(value: string, limit = 1_200): string {
  const normalized = value.trim() || "No content provided.";
  return normalized.length > limit ? `${normalized.slice(0, limit)}…` : normalized;
}

function toolDuration(durationMs?: number): string | undefined {
  if (durationMs === undefined) return undefined;
  return durationMs >= 1_000 ? `${(durationMs / 1_000).toFixed(1)}s` : `${durationMs}ms`;
}

export function formatToolResult(result: ToolFixtureResult): string {
  if (result.tool !== "stoker") {
    return `${result.tool} result\nAction: ${result.action}\nTarget: ${result.target}${result.exitCode !== undefined ? `\nExit code: ${result.exitCode}` : ""}${result.durationMs !== undefined ? `\nDuration: ${result.durationMs}ms` : ""}\n${result.stdout || result.stderr || "No output returned."}`;
  }

  const labels: Record<string, string> = {
    list: "staging deployments", local: "local deployments", sites: "sites", domains: "domains", servers: "servers", users: "users", jobs: "jobs", records: "DNS records", associations: "site associations", deployment_groups: "deployment groups", commands: "command catalog", version: "version",
  };
  const records = result.records ?? [];
  const duration = toolDuration(result.durationMs);
  const outcome = result.records !== undefined ? `${records.length} found` : undefined;
  const summary = [`Target: ${result.target}`, outcome, duration].filter(Boolean).join(" · ");
  let lines: string[];
  if (records.length && ["list", "local"].includes(result.action)) {
    lines = records.map((row) => {
      const alias = row.Alias || row.Handle || "unnamed";
      const details = [row.Status, row.Branch, row.Machine].filter(Boolean).join(" · ");
      return `- ${alias}${details ? ` — ${details}` : ""}`;
    });
  } else if (records.length) {
    lines = records.map((row) => `- ${Object.values(row).filter(Boolean).slice(0, 4).join(" · ")}`);
  } else if (result.records !== undefined) {
    lines = ["No matching records."];
  } else {
    const output = result.stdout || result.stderr || "No matching records.";
    lines = output.split("\n").map((line) => line.trim()).filter(Boolean).map((line) => `- ${line}`);
  }
  return `Stoker · ${labels[result.action] ?? result.action.replaceAll("_", " ")}\n${summary}\n\n${lines.join("\n")}`;
}

function jiraEvidence(issue: JiraIssue): string {
  if (!issue.comments.length) return "";
  const shown = issue.comments.slice(0, 25);
  const comments = shown.map((comment) =>
    `- ${comment.author}${comment.createdAt ? ` · ${comment.createdAt}` : ""}\n  ${clipped(comment.body, 800).replaceAll("\n", "\n  ")}`,
  );
  if (issue.comments.length > shown.length) comments.push(`- … ${issue.comments.length - shown.length} additional Jira comments retained in Knowledge.`);
  return `Jira discussion (${issue.comments.length})\n${comments.join("\n") || "No Jira comments were returned."}`;
}

function pullRequestEvidence(pullRequests: PullRequestFixture[]): string {
  if (!pullRequests.length) return "";
  return `Linked pull requests (${pullRequests.length})\n${pullRequests.map((pullRequest) => {
    const reference = `${pullRequest.owner}/${pullRequest.repository}#${pullRequest.number}`;
    const allReviews = pullRequest.reviews ?? [];
    const reviews = allReviews.slice(0, 25).map((review) =>
      `  - ${review.author} · ${review.state}${review.submittedAt ? ` · ${review.submittedAt}` : ""}: ${clipped(review.body, 600)}`,
    );
    if (allReviews.length > reviews.length) reviews.push(`  - … ${allReviews.length - reviews.length} additional reviews retained in Knowledge.`);
    const inlineComments = pullRequest.reviewComments.slice(0, 25).map((comment) =>
      `  - ${comment.author} · ${comment.path}:${comment.line}: ${clipped(comment.body, 600)}`,
    );
    if (pullRequest.reviewComments.length > inlineComments.length) inlineComments.push(`  - … ${pullRequest.reviewComments.length - inlineComments.length} additional inline comments retained in Knowledge.`);
    const allConversation = pullRequest.issueComments ?? [];
    const conversation = allConversation.slice(0, 25).map((comment) =>
      `  - ${comment.author}${comment.createdAt ? ` · ${comment.createdAt}` : ""}: ${clipped(comment.body, 600)}`,
    );
    if (allConversation.length > conversation.length) conversation.push(`  - … ${allConversation.length - conversation.length} additional conversation comments retained in Knowledge.`);
    const allCommits = pullRequest.commits ?? [];
    const commits = allCommits.slice(0, 50).map((commit) => `  - ${commit.sha.slice(0, 12)} · ${commit.author}: ${clipped(commit.message, 300)}`);
    if (allCommits.length > commits.length) commits.push(`  - … ${allCommits.length - commits.length} additional commits retained in Knowledge.`);
    const files = pullRequest.files.slice(0, 50).map((file) => `  - ${file.path} (${file.status})`);
    if (pullRequest.files.length > files.length) files.push(`  - … ${pullRequest.files.length - files.length} additional changed files retained in Knowledge.`);
    return [
      `${reference} — ${pullRequest.title}`,
      `State: ${pullRequest.state} · ${pullRequest.head} → ${pullRequest.base} · Author: ${pullRequest.author}`,
      `Description\n${clipped(pullRequest.body)}`,
      allReviews.length ? `Reviews (${allReviews.length})\n${reviews.join("\n")}` : "",
      pullRequest.reviewComments.length ? `Inline review comments (${pullRequest.reviewComments.length})\n${inlineComments.join("\n")}` : "",
      allConversation.length ? `PR conversation (${allConversation.length})\n${conversation.join("\n")}` : "",
      allCommits.length ? `Commits (${allCommits.length})\n${commits.join("\n")}` : "",
      pullRequest.files.length ? `Changed files (${pullRequest.files.length})\n${files.join("\n")}` : "",
    ].filter(Boolean).join("\n");
  }).join("\n\n")}`;
}

export function compileCodeReviewPrompt(pullRequest: PullRequestFixture, issue?: JiraIssue): string {
  const discussion = issue ? jiraEvidence(issue) : "";
  const ticketSection = issue
    ? `\nLinked ticket\n${issue.key} — ${issue.summary}\n${issue.description}${discussion ? `\n\n${discussion}` : ""}\n`
    : "";
  const selectedFiles = pullRequest.files.slice(0, 25);
  const files = [
    ...selectedFiles.map((file) => `- ${file.path} (${file.status}): ${file.patch.slice(0, 800)}${file.patch.length > 800 ? "…" : ""}`),
    ...(pullRequest.files.length > selectedFiles.length ? [`- … ${pullRequest.files.length - selectedFiles.length} additional changed files retained in source memory.`] : []),
  ].join("\n");
  const reviews = (pullRequest.reviews ?? []).map((review) => `- ${review.author} · ${review.state}: ${clipped(review.body, 700)}`);
  const inlineComments = pullRequest.reviewComments.map((comment) => `- ${comment.author}, ${comment.path}:${comment.line}: ${clipped(comment.body, 700)}`);
  const conversation = (pullRequest.issueComments ?? []).map((comment) => `- ${comment.author}: ${clipped(comment.body, 700)}`);

  const evidenceSections = [
    reviews.length ? `Submitted reviews\n${reviews.join("\n")}` : "",
    inlineComments.length ? `Inline review comments\n${inlineComments.join("\n")}` : "",
    conversation.length ? `PR conversation\n${conversation.join("\n")}` : "",
  ].filter(Boolean).join("\n\n");

  return `Task\nPerform a full code review of ${pullRequest.owner}/${pullRequest.repository}#${pullRequest.number}: ${pullRequest.title}.\n\nPull request\nState: ${pullRequest.state}\nBranches: ${pullRequest.head} → ${pullRequest.base}\nAuthor: ${pullRequest.author}\nReviewers: ${pullRequest.reviewers.join(", ") || "None returned"}\nDescription: ${clipped(pullRequest.body)}\n${ticketSection}\nChanged files\n${files}${evidenceSections ? `\n\n${evidenceSections}` : ""}\n\nExpected output\nLead with actionable findings ordered by severity, with file/line references and requirement impact. If there are no findings, say so explicitly. End with a compact handover covering review outcome, verification gaps, blockers and the next action; omit empty sections and do not repeat the source context. Do not change code unless explicitly asked.`;
}

export function compileStartTicketPrompt(issue: JiraIssue, pullRequests: PullRequestFixture[] = []): string {
  const evidence = [jiraEvidence(issue), pullRequestEvidence(pullRequests)].filter(Boolean).join("\n\n");
  return `Task\nPrepare implementation work for ${issue.key} — ${issue.summary}.\n\nFresh source context\nStatus: ${issue.status}\nType: ${issue.issueType}\nProject: ${issue.project.name}\nDescription: ${issue.description}${evidence ? `\n\n${evidence}` : ""}\n\nSuggested branch\n${branchNameFor(issue)}\n\nExpected output\nReturn a concise work handover covering the objective, focused implementation approach, likely affected areas, acceptance evidence from the ticket and reviews, verification needed, risks or blockers, and the next owner/action. Omit empty sections, distinguish confirmed facts from unknowns, and do not repeat the source context.`;
}

export function compileCombinedOutput(input: {
  operations: PlannedIntent[];
  issue?: JiraIssue;
  pullRequest?: PullRequestFixture;
  pullRequests?: PullRequestFixture[];
  toolResult?: ToolFixtureResult;
  toolResults?: ToolFixtureResult[];
  knowledgeAnswer?: string;
  request: string;
  intents?: IntentDefinition[];
  rules?: RuleRecord[];
  conversation?: string[];
}): { title: string; text: string } {
  const outputs: string[] = [];

  if (input.operations.some(({ id }) => id === "code_review") && input.pullRequest) {
    outputs.push(compileCodeReviewPrompt(input.pullRequest, input.issue));
  }
  if (input.operations.some(({ id }) => id === "start_ticket") && input.issue) {
    outputs.push(compileStartTicketPrompt(input.issue, input.pullRequests));
  }
  if (input.operations.some(({ id }) => id === "ticket_details") && input.issue) {
    const evidence = [jiraEvidence(input.issue), pullRequestEvidence(input.pullRequests ?? [])].filter(Boolean).join("\n\n");
    outputs.push(`Ticket details\n${input.issue.key} — ${input.issue.summary}\nStatus: ${input.issue.status}\nType: ${input.issue.issueType}\nProject: ${input.issue.project.name}\nReporter: ${input.issue.reporter}\nAssignee: ${input.issue.assignee}\nUpdated: ${input.issue.updatedAt}\n\nDescription\n${input.issue.description}${evidence ? `\n\n${evidence}` : ""}`);
  }
  if (input.operations.some(({ id }) => id === "branch_name") && input.issue) {
    outputs.push(`Branch suggestion\n${branchNameFor(input.issue)}`);
  }
  if (input.operations.some(({ id }) => id === "tool_action")) {
    for (const result of input.toolResults ?? (input.toolResult ? [input.toolResult] : [])) {
      outputs.push(formatToolResult(result));
    }
  }
  if (input.knowledgeAnswer) outputs.push(`Local knowledge\n${input.knowledgeAnswer}`);
  if (input.operations.some(({ id }) => id === "general_query") && !outputs.length) {
    outputs.push("No registered work intent matched. Configure a current-information assistant provider in a later phase to handle this request.");
  }
  const builtIns = new Set(["code_review", "start_ticket", "ticket_details", "branch_name", "knowledge_update", "knowledge_query", "general_query", "tool_action"]);
  for (const operation of input.operations.filter(({ id }) => !builtIns.has(id))) {
    const intent = input.intents?.find(({ id }) => id === operation.id);
    if (intent?.output.type === "template") outputs.push(intent.output.template!.replaceAll("{{request}}", input.request));
  }

  if (input.rules?.length) {
    outputs.unshift(`Rules / constraints\n${input.rules.map((rule) => `[${rule.priority}] ${rule.name}\n${rule.body}`).join("\n\n")}`);
  }
  if (input.conversation?.length) {
    outputs.unshift(`Conversation branch\n${input.conversation.map((question, index) => `${index + 1}. ${question}`).join("\n")}\n${input.conversation.length + 1}. ${input.request} (current)`);
  }

  return {
    title: "Result",
    text: outputs.join("\n\n---\n\n"),
  };
}
