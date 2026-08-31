# Scout Codex execution order

Always give Codex `CODEX_MASTER_PROMPT.md` first or instruct it to read that file before a phase.

Recommended order:

1. `01_FOUNDATION_UI_AND_TEST_HARNESS.md`
2. `02_ROUTER_MEMORY_AND_CORE_INTENTS.md`
3. `03_JIRA_GITHUB_AND_KNOWLEDGE_UI.md`
4. `04_INTENTS_RULES_AND_CONFIG_ASSISTANT.md`
5. `05_LOCAL_TOOLS.md`
6. `06_MCP_AND_CODEX_WRITEBACK.md`
7. `07_OPTIONAL_AI_AND_FINAL_POLISH.md`
8. `08_FINAL_ACCEPTANCE_AUDIT.md`

Each phase must leave the application runnable and tested.

If Codex is asked to implement everything in one session, it should still execute these as internal checkpoints and must not continue past a failing phase.
