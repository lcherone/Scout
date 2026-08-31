<p align="center">
  <img src="assets/scout-readme-banner.png" alt="Scout — Local AI context router for developers">
</p>

# Scout

Scout is a local-only AI context router for development work.

Ask one question and Scout resolves the relevant Jira tickets, GitHub pull requests, project knowledge, people, prompt rules and configured local tools before producing a useful prompt, result or action.

```text
question
→ intent plan
→ context
→ memory
→ result
```

Scout also exposes MCP so Codex can retrieve and update the same local knowledge even when Scout's web UI is bypassed.

## Principles

- Local only
- Jira + GitHub context
- Optional OpenAI
- Local CLI tools such as Git and Stoker
- Multi-intent routing
- Durable project memory
- MCP read/write context
- Mock-first development
- No cloud backend

> This README is a starter template. Installation and usage commands should be updated once the implementation exists.
