<p align="center">
  <img src="assets/scout-readme-banner.png" alt="Scout — local context for real development work" width="100%">
</p>

<p align="center">
  <strong>Ask one question. Scout finds the work, gathers the evidence, and remembers the useful bits.</strong>
</p>

<p align="center">
  Local-first · deterministic by default · Jira + GitHub aware · MCP ready
</p>

---

Scout is a private, local development-work assistant. Give it a ticket, pull request, project, tool, or multi-step request and it will turn that request into an ordered plan, collect the relevant context, and compile a useful answer.

It is designed to answer questions such as:

```text
Before I start DEMO-1042, show me the ticket details and create a branch name.
```

Scout recognises both intents, reads the ticket, resolves the connected project and people, applies local rules, and produces one traceable result.

![Scout resolving a synthetic multi-intent request](docs/images/scout-result.jpg)

## ✨ What Scout brings to the desk

| Capability | What it means |
| --- | --- |
| 🧭 Multi-intent planning | One prompt can request ticket details, a branch name, a review, and a tool action in the correct order. |
| 🔎 Rich source gathering | Jira tickets, comments, development links, pull requests, reviews, files, commits, and discussion can become evidence. |
| 🧠 Durable knowledge | Projects, tickets, people, repositories, sites, tools, aliases, facts, and relationships live in a local SQLite graph. |
| 🔍 Full-record search | Search the whole graph—or one collection—across names, IDs, descriptions, details, facts, aliases, source references, and connections. |
| 🕰️ Relevant history | “What do we know?” requests can recover matching earlier prompts and stored results before falling back to the optional AI assistant. |
| 🌳 Context-aware follow-ups | Continue a request without losing the full chain of earlier questions and resolved context. |
| ✨ Adaptive suggestions | Prompt suggestions recognise ticket IDs, Jira and GitHub URLs, repository names, project handles, subjects, and public webpages as you type. |
| 🧰 Extensible tools | Safe, validated tool definitions make local capabilities discoverable to prompts and MCP. |
| 🔌 MCP for Codex | Expose only the specific reviewed knowledge you choose—unrelated context stays private. |
| 🛡️ Local-first safety | Credentials stay in `.env`; knowledge is private by default; fixture mode never calls live services or OpenAI. |

## 🚀 Try Scout in two minutes

You need Node.js 22 or newer.

```bash
git clone https://github.com/lcherone/Scout
cd Scout
npm install
npm run dev
```

Open [http://127.0.0.1:3721](http://127.0.0.1:3721). Development mode uses synthetic fixtures, so you can explore the full flow without Jira, GitHub, or OpenAI credentials.

![Scout's local prompt screen](docs/images/scout-home.jpg)

Try one of these:

```text
Show me the details for DEMO-1042.
```

```text
Create a branch name for DEMO-1042.
```

```text
What do we know about Atlas Demo Store?
```

```text
Review https://github.com/example-org/sample-storefront/pull/42
```

```text
Before I start DEMO-1042, show me the ticket details and create a branch name.
```

```text
Use PR Evidence to inspect https://github.com/example-org/sample-storefront/pull/42
```

```text
What do you know about the Rules enable/disable work?
```

Press <kbd>Enter</kbd> to run a prompt and <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line. Returning from a result restores the prompt you entered.

The suggestion row adapts while you type. Paste a Jira ticket or GitHub pull-request URL, enter a repository or project handle, or start describing an action and Scout offers resolved prompts without navigating away or submitting anything.

## 💬 Prompts worth stealing

Scout is most useful when a request sounds like the real task in your head—not a carefully formatted command.

### Start work with the full picture

```text
Before I start DEMO-1042, show me the ticket details, collect its feedback,
and create a branch name.
```

### Review a pull request with linked context

```text
Review https://github.com/example-org/sample-storefront/pull/42 and include
the linked ticket, discussion, reviews, and unresolved feedback.
```

### Search remembered knowledge

```text
What do we know about Atlas Demo Store?
```

Scout first looks for an exact alias or matching Knowledge record. If Knowledge has no answer, it searches the questions and useful outputs in local History and links directly to the matching result. Only then does a general question fall through to the optional assistant.

### Inspect exact pull-request evidence

```text
Use PR Evidence to inspect https://github.com/example-org/sample-storefront/pull/42
```

The read-only GitHub adapter can inspect the exact head and file set, return the full diff, report CI checks, collect unresolved review threads, or trace dependency files and verified linked pull requests.

### Teach Scout a fact

```text
Atlas Demo Store's main repo is https://github.com/example-org/atlas-demo-store
```

Scout proposes the change first. Nothing is remembered until you confirm it.

### Branch a conversation

After opening a result, ask:

```text
Now create the branch name and list the risks before I begin.
```

The follow-up keeps the entire question branch and its resolved entities—not just the immediately previous sentence.

## 🔴 Use real integrations

Fixture mode is for development and demos. Live mode reads Jira and GitHub using credentials from your local `.env` file.

```bash
cp .env.example .env
```

Fill in only the integrations you want:

```dotenv
JIRA_BASE_URL=https://your-site.atlassian.net
JIRA_EMAIL=you@example.com
JIRA_API_TOKEN=your-token

GITHUB_TOKEN=your-token

OPENAI_API_KEY=your-key
```

The comments in [.env.example](.env.example) link directly to the official key-creation pages. Never commit your populated `.env` file.

Then build and start the live application:

```bash
npm run build
npm run start
```

| Command | Mode | External services |
| --- | --- | --- |
| `npm run dev` | Development fixtures | Never called |
| `npm run start:fixture` | Compiled fixtures | Never called |
| `npm run dev:live` | Development live mode | Uses configured integrations |
| `npm run start` | Normal live mode | Uses configured integrations |
| `npm run stop` | Local shutdown | No external services; stops port 3721 |

The stop command sends `SIGTERM` so Scout can close HTTP connections and SQLite cleanly. It also closes the development watcher and only uses `SIGKILL` if the port is still occupied after five seconds. For a custom port, pass the same value used to start Scout:

```bash
npm run stop -- --port 4173
```

OpenAI is optional. Deterministic Jira, GitHub, knowledge, rule, and tool workflows continue to work without it. When configured, it helps with general questions, unresolved intent fragments, reviewed knowledge triage, and oversized-context summaries.

## 🧠 Knowledge that stays understandable

Scout stores its application data under `~/.scout` and makes the graph browsable in the UI. You can:

- browse projects, tickets, people, repositories, pull requests, sites, and tools;
- search all Knowledge or stay within one collection, with ranked results explaining whether the match came from a title or ID, alias, fact, record detail, connection, or source reference;
- edit aliases, facts, relationships, and linked Jira/GitHub identities;
- connect one real person across different provider identities;
- inspect source provenance without editing captured evidence;
- export records as JSON or download a consistent SQLite backup;
- review AI or prompt-generated proposals before accepting them.

Known facts support Markdown—including headings, lists, links, code, checklists, and remote images—and use a multiline editor. Jira descriptions are reshaped into readable sections and lists when their source formatting permits it. Rendered HTML is sanitised, external links open safely, broken images fall back to a direct attachment link, and stored timestamps use readable UK dates.

Knowledge is MCP-private by default. Exposure is controlled separately for each record, alias, fact, and relationship. An exposed relationship is returned only when both connected records are also exposed.

That boundary is deliberate: asking for one project should not quietly inject an unrelated project, person, ticket, or interaction history into an AI context window.

## 🔌 Connect Scout to Codex with MCP

Build Scout, print the generated configuration, and run the diagnostics:

```bash
npm run build
npm run mcp:config
npm run mcp:doctor
```

The stdio entrypoint is:

```bash
scout mcp --stdio
```

From this checkout, you can also run:

```bash
npm run mcp
```

The [MCP setup guide](docs/MCP.md) covers installation, exact-read exposure, private write-back, diagnostics, and the minimal repository instruction.

## 🧰 Tools, intents, and rules

Scout is meant to grow with your workflow.

- **Tools** describe capabilities and their safe execution contracts. Built-ins include Stoker, read-only Git inspection, a bounded public webpage reader, and GitHub PR evidence for exact heads, diffs, checks, unresolved review threads, and package-chain changes. Stoker requests recognise an explicitly named site handle and render deployment rows as a compact readable list.
- **Intents** teach Scout how to recognise and order types of work.
- **Rules** add scoped instructions for projects, repositories, people, intents, or tools.

Scout MCP can turn a natural-language coding constraint into a durable disabled rule suggestion with `rules.suggest`. Repeated identical suggestions are deduplicated, and review plus explicit enablement are required before the rule can affect prompts.

All three have browser-based editors with validation and previews. Intents and rules share the same accessible enable/disable controls. New or changed tools remain disabled until their saved mock contract passes. CLI tools use an executable plus a fixed argument array with `shell: false`; arbitrary shell command strings are not accepted.

Readable configuration lives under `~/.scout`:

```text
~/.scout/
├── config/
│   ├── content.json
│   ├── intents.json
│   ├── projects.json
│   └── tools.json
└── rules/
    ├── global/
    ├── intents/
    ├── people/
    ├── projects/
    ├── repositories/
    └── tools/
```

Credentials are the only values kept in `.env`.

## 🏗️ How it fits together

```text
Your prompt
    ↓
symbols + intents → ordered plan → source reads + local knowledge
                                         ↓
                                compiled, traceable output
                                         ↓
                           history + reviewed memory updates
```

Scout is intentionally server-rendered and dependency-light:

- Express and Nunjucks serve the local UI;
- better-sqlite3 stores knowledge, evidence, and history;
- Zod validates requests, configuration, tools, and MCP inputs;
- dotenv reads integration credentials from `.env` only;
- the official MCP SDK provides the stdio interface;
- Node's native `fetch` and `child_process.spawn` handle external reads and validated local tools.

## 🧪 Develop with confidence

```bash
npm test
npm run test:ui
npm run build
```

The build removes stale compiler output before compiling. Automated tests stay in fixture mode and do not call Jira, GitHub, or OpenAI.

All bundled fixtures, screenshots, and documentation examples are synthetic. They use `DEMO-*`, `example-org`, role-based people, and `.example.test` identities; none are copied from a real project, ticket, repository, or person.

---

<p align="center">
  <strong>Scout keeps the context close, the evidence visible, and the decision yours.</strong>
</p>
