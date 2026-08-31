export interface PromptSuggestion {
  label: string;
  prompt: string;
  keywords: string[];
}

export const promptSuggestions: PromptSuggestion[] = [
  { label: "Review a PR", prompt: "Do a full code review of https://github.com/example-org/sample-storefront/pull/42", keywords: ["review", "pr", "pull", "github"] },
  { label: "Start a ticket", prompt: "I am about to start working on DEMO-1042", keywords: ["start", "ticket", "jira", "ss-"] },
  { label: "Ticket details", prompt: "Show details about DEMO-1042", keywords: ["details", "ticket", "jira", "ss-"] },
  { label: "Create a branch", prompt: "Create a branch name for DEMO-1042", keywords: ["branch", "ticket", "jira", "ss-"] },
  { label: "Multi-step request", prompt: "Before I start DEMO-1042, show me the ticket details, create a branch name and use stoker to list atlas-demo", keywords: ["multi", "start", "details", "branch", "stoker"] },
  { label: "Use Stoker", prompt: "Can you check what staging sites exist for atlas-demo using stoker?", keywords: ["stoker", "staging", "site", "atlas"] },
  { label: "Search knowledge", prompt: "What do we know about Atlas Demo Store?", keywords: ["knowledge", "know", "remembered", "atlas"] },
];

export function pickPromptSuggestions(random: () => number = Math.random, count = 4): PromptSuggestion[] {
  return promptSuggestions
    .map((suggestion) => ({ suggestion, order: random() }))
    .sort((left, right) => left.order - right.order)
    .slice(0, count)
    .map(({ suggestion }) => suggestion);
}
