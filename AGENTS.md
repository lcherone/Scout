Use Scout MCP for task/project context.

At the start of substantial work, call `context.build` with the user's task and current working directory.

If relevant context appears missing, search/resolve it through Scout rather than silently assuming it does not exist.

Write back durable project knowledge and useful relationships when they are discovered.

When the user states a lasting coding constraint or asks you not to repeat a behaviour, call `rules.suggest`. Leave the saved suggestion disabled until the user reviews and approves it.
