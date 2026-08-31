export type WorkSymbol =
  | { type: "jira_ticket"; key: string; matchedBy: string }
  | { type: "github_pull_request"; owner: string; repository: string; number: number; matchedBy: string }
  | { type: "github_repository"; owner: string; repository: string; matchedBy: string }
  | { type: "tool"; key: string; matchedBy: string }
  | { type: "known_alias"; key: string; entityId: string; kind: string; name: string; matchedBy: string };

export interface KnownAlias {
  entityId: string;
  alias: string;
  kind: string;
  canonicalKey: string;
  name: string;
}

export interface RegisteredToolSymbol {
  id: string;
  name: string;
  aliases?: string[];
  triggers?: string[];
  enabled: boolean;
}

function uniqueSymbols(symbols: WorkSymbol[]): WorkSymbol[] {
  const seen = new Set<string>();
  return symbols.filter((symbol) => {
    const identity = symbol.type === "github_pull_request"
      ? `${symbol.type}:${symbol.owner}/${symbol.repository}#${symbol.number}`
      : symbol.type === "github_repository"
        ? `${symbol.type}:${symbol.owner}/${symbol.repository}`
        : symbol.type === "known_alias"
          ? `${symbol.type}:${symbol.entityId}`
          : `${symbol.type}:${symbol.key}`;
    if (seen.has(identity)) return false;
    seen.add(identity);
    return true;
  });
}

export function extractSymbols(text: string, aliases: KnownAlias[] = [], registeredTools: RegisteredToolSymbol[] = []): WorkSymbol[] {
  const symbols: WorkSymbol[] = [];
  const jiraMatches = text.match(/\b[A-Z][A-Z0-9]+-\d+\b/g) ?? [];
  jiraMatches.forEach((key) => symbols.push({ type: "jira_ticket", key, matchedBy: "jira_key" }));

  const pullRequestPattern = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/gi;
  let pullRequestMatch: RegExpExecArray | null;
  while ((pullRequestMatch = pullRequestPattern.exec(text))) {
    symbols.push({
      type: "github_pull_request",
      owner: pullRequestMatch[1]!,
      repository: pullRequestMatch[2]!,
      number: Number(pullRequestMatch[3]),
      matchedBy: "github_pull_request_url",
    });
  }

  const repositoryPattern = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s?#]+)(?!\/pull\/)/gi;
  let repositoryMatch: RegExpExecArray | null;
  while ((repositoryMatch = repositoryPattern.exec(text))) {
    const owner = repositoryMatch[1]!;
    const repository = repositoryMatch[2]!.replace(/\.git$/i, "");
    const alreadyPartOfPullRequest = symbols.some(
      (symbol) => symbol.type === "github_pull_request"
        && symbol.owner.toLowerCase() === owner.toLowerCase()
        && symbol.repository.toLowerCase() === repository.toLowerCase(),
    );
    if (!alreadyPartOfPullRequest) {
      symbols.push({ type: "github_repository", owner, repository, matchedBy: "github_repository_url" });
    }
  }

  const tools = registeredTools.length ? registeredTools : [{ id: "stoker", name: "Stoker", aliases: ["stoker"], triggers: [], enabled: true }];
  tools.filter(({ enabled }) => enabled).forEach((tool) => {
    const candidates = [tool.id, tool.name, ...(tool.aliases ?? []), ...(tool.triggers ?? [])].sort((left, right) => right.length - left.length);
    const match = candidates.find((candidate) => {
      const escaped = candidate.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      return new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(text);
    });
    if (match) symbols.push({ type: "tool", key: tool.id, matchedBy: tool.id === "stoker" ? "registered_tool_alias" : `registered_tool:${match}` });
  });

  const lowerText = text.toLowerCase();
  aliases.forEach((alias) => {
    const escaped = alias.alias.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, "i").test(lowerText)) {
      symbols.push({
        type: "known_alias",
        key: alias.canonicalKey,
        entityId: alias.entityId,
        kind: alias.kind,
        name: alias.name,
        matchedBy: `alias:${alias.alias}`,
      });
    }
  });

  return uniqueSymbols(symbols);
}
