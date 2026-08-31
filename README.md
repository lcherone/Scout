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
| 🌳 Context-aware follow-ups | Continue a request without losing the full chain of earlier questions and resolved context. |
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

Press <kbd>Enter</kbd> to run a prompt and <kbd>Shift</kbd> + <kbd>Enter</kbd> for a new line. Returning from a result restores the prompt you entered.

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

OpenAI is optional. Deterministic Jira, GitHub, knowledge, rule, and tool workflows continue to work without it. When configured, it helps with general questions, unresolved intent fragments, reviewed knowledge triage, and oversized-context summaries.

## 🧠 Knowledge that stays understandable

Scout stores its application data under `~/.scout` and makes the graph browsable in the UI. You can:

- browse and search projects, tickets, people, repositories, pull requests, sites, and tools;
- edit aliases, facts, relationships, and linked Jira/GitHub identities;
- connect one real person across different provider identities;
- inspect source provenance without editing captured evidence;
- export records as JSON or download a consistent SQLite backup;
- review AI or prompt-generated proposals before accepting them.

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

- **Tools** describe capabilities and their safe execution contracts. Built-ins include Stoker, read-only Git inspection, and a bounded public webpage reader.
- **Intents** teach Scout how to recognise and order types of work.
- **Rules** add scoped instructions for projects, repositories, people, intents, or tools.

All three have browser-based editors with validation and previews. New or changed tools remain disabled until their saved mock contract passes. CLI tools use an executable plus a fixed argument array with `shell: false`; arbitrary shell command strings are not accepted.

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
