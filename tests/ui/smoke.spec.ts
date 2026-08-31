import { expect, test } from "@playwright/test";

test("landing context counts link to their collection and history pages", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".landing-footer")).toHaveCount(1);
  await expect(page.getByLabel("Scout sections").getByRole("link", { name: "Settings" })).toHaveAttribute("href", "/settings");
  const context = page.getByLabel("Known local context");
  const expectedCollections = [
    ["Projects", "/knowledge/projects"],
    ["Tickets", "/knowledge/tickets"],
    ["People", "/knowledge/people"],
    ["Pull requests", "/knowledge/pull-requests"],
    ["Repositories", "/knowledge/repositories"],
    ["Sites & environments", "/knowledge/sites"],
    ["Tools", "/knowledge/tools"],
  ] as const;
  await expect(context.getByRole("link")).toHaveCount(expectedCollections.length + 1);
  for (const [label, href] of expectedCollections) await expect(context.getByRole("link", { name: new RegExp(label) })).toHaveAttribute("href", href);
  await expect(context.getByRole("link", { name: /Recent/ })).toHaveAttribute("href", "/history");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(context.getByRole("link")).toHaveCount(8);
  await page.setViewportSize({ width: 1280, height: 720 });
  await context.getByRole("link", { name: /Projects/ }).click();
  await expect(page).toHaveURL(/\/knowledge\/projects$/);
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  await expect(page.locator(".landing-footer")).toHaveCount(1);
  const integrationStatus = page.getByLabel("Integration status");
  await expect(integrationStatus).toContainText("Jira");
  await expect(integrationStatus).toContainText("GitHub");
  await expect(integrationStatus).toContainText("OpenAI");
  await expect(integrationStatus).toContainText("MCP");
});

test("optional fixture assistant handles general queries without injecting work context", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Explain dependency injection");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByRole("heading", { name: "Assistant response" })).toBeVisible();
  await expect(page.locator("[data-copy-source]")).toContainText("Fixture assistant response");
  await expect(page.locator("[data-copy-source]")).not.toContainText("DEMO-1042");
  await page.getByText("Inspect compilation order", { exact: true }).click();
  await expect(page.getByText(/fixture · answered a general question/)).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("knowledge-style questions resolve matching prior prompts and stored results as linked history", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Make Rules enable/disable look like Intents and remove the Usage date.");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByRole("heading", { name: "Assistant response" })).toBeVisible();

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("what do you know about Make Rules enable/disable?");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByRole("heading", { name: "Relevant history", exact: true }).first()).toBeVisible();
  const formattedOutput = page.locator(".output-markdown");
  await expect(formattedOutput.getByRole("heading", { name: "Make Rules enable/disable look like Intents and remove the Usage date." })).toBeVisible();
  await expect(formattedOutput.getByRole("link", { name: "Open full history item" })).toHaveAttribute("href", /^http:\/\/127\.0\.0\.1:4173\/history\//);
  const historyLink = page.locator(".history-match-list a").filter({ hasText: "Make Rules enable/disable look like Intents" });
  await expect(historyLink).toHaveCount(1);
  await expect(historyLink).toHaveAttribute("href", /^http:\/\/127\.0\.0\.1:4173\/history\/[a-f0-9-]+\/[a-f0-9-]+/);
  await historyLink.click();
  await expect(page.locator('[data-page="history-interaction"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Make Rules enable/disable look like Intents and remove the Usage date." })).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("History drills into a conversation tree and Settings manages only local preferences", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  await page.getByRole("textbox", { name: "Follow-up request" }).fill("Create a branch name");
  await page.getByRole("button", { name: "Continue", exact: true }).click();
  await page.goto("/history");
  await expect(page.locator('[data-page="history"]')).toBeVisible();
  await expect(page.getByText("Show details about DEMO-1042", { exact: true }).first()).toBeVisible();
  const sessionTime = page.locator(".history-row time").first();
  await expect(sessionTime).toHaveText(/Today at \d{2}:\d{2}/);
  await expect(sessionTime).toHaveAttribute("datetime", /^\d{4}-\d{2}-\d{2}T/);
  await expect(sessionTime).toHaveAttribute("title", /\d{1,2} \w+ \d{4} at \d{2}:\d{2}/);
  await page.locator(".history-row").filter({ hasText: "Show details about DEMO-1042" }).first().click();
  await expect(page.locator('[data-page="history-session"]')).toBeVisible();
  await expect(page.locator(".history-branch-row")).toContainText(["Show details about DEMO-1042", "Create a branch name"]);
  await expect(page.locator(".history-branch-row time")).toHaveText([/Today at \d{2}:\d{2}/, /Today at \d{2}:\d{2}/]);
  await page.locator(".history-branch-row").filter({ hasText: "Create a branch name" }).click();
  await expect(page.locator('[data-page="history-interaction"]')).toBeVisible();
  await expect(page.locator(".page-title time")).toHaveText(/Today at \d{2}:\d{2}/);
  await expect(page.locator(".history-output")).toContainText("DEMO-1042-atlas-cache-catalog-lookups");

  const storedResultBox = await page.locator(".history-output").boundingBox();
  const recordedContextBox = await page.locator(".history-context").boundingBox();
  expect(storedResultBox).not.toBeNull();
  expect(recordedContextBox).not.toBeNull();
  expect(recordedContextBox!.y - (storedResultBox!.y + storedResultBox!.height)).toBeGreaterThanOrEqual(14);

  await page.goto("/settings");
  await expect(page.locator('[data-page="settings"]')).toBeVisible();
  await expect(page.getByText(/credentials remain private in/)).toBeVisible();
  await page.getByLabel("Result density").selectOption("compact");
  await page.getByRole("button", { name: "Save settings" }).click();
  await expect(page.getByText("Settings saved.")).toBeVisible();
  await expect(page.locator("body")).toHaveClass(/density-compact/);
  const exportResponse = await page.request.get("/settings/export");
  expect(exportResponse.ok()).toBe(true);
  expect((await exportResponse.json()).version).toBe(1);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("AI Knowledge triage creates an evidence-backed proposal that still requires confirmation", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  const auditSeed = await page.request.post("/knowledge/entities/save", { maxRedirects: 0, form: { kind: "project", canonicalKey: "", name: "Audit table fixture", title: "", data: "{}" } });
  expect(auditSeed.status()).toBe(302);
  const auditSeedId = auditSeed.headers().location.split("/").at(-1)!;
  const auditFact = await page.request.post(`/knowledge/entities/${auditSeedId}/facts/save`, { maxRedirects: 0, form: { category: "audit evidence", text: "Table filter fixture" } });
  expect(auditFact.status()).toBe(302);
  await page.goto("/knowledge");
  const auditTable = page.locator('[data-data-table][data-table-label="recent Knowledge audit"]');
  await expect(auditTable.getByRole("columnheader")).toHaveText(["Action", "Subject", "Actor", "Date"]);
  await expect(auditTable.locator('th[aria-sort="descending"]')).toContainText("Date");
  await auditTable.getByPlaceholder("Filter recent Knowledge audit").fill("fact");
  await expect(auditTable.locator("tbody tr:not([hidden])").first()).toContainText("fact");
  await expect(auditTable.locator("[data-table-summary]")).toContainText("filtered from");
  await auditTable.getByPlaceholder("Filter recent Knowledge audit").fill("");
  await auditTable.getByRole("button", { name: "Action", exact: true }).click();
  await expect(auditTable.locator('th[aria-sort="ascending"]')).toContainText("Action");
  await page.getByLabel("Review request").fill("Review the current project naming for consistency");
  await page.getByRole("button", { name: "Propose changes" }).click();
  await expect(page).toHaveURL(/\/knowledge\?triaged=1$/);
  const queue = page.locator(".proposal-queue");
  await expect(queue).toContainText("User triage request");
  await expect(queue).toContainText("Review the current project naming for consistency");
  await expect(queue.locator("time").first()).toHaveText(/Today at \d{2}:\d{2}/);
  await expect(queue).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:/);
  await queue.getByRole("button", { name: "Confirm" }).first().click();
  await expect(page.locator('[data-page="knowledge-detail"]')).toBeVisible();
  await expect(page.getByText("ai observation", { exact: true })).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("MCP page shows ready setup, lifecycle and strict exposure guidance", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/mcp");
  await expect(page.locator('[data-page="mcp"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "MCP", exact: true })).toBeVisible();
  await expect(page.getByText("Ready", { exact: true })).toBeVisible();
  await expect(page.locator("#mcp-config")).toContainText("[mcp_servers.scout]");
  await expect(page.getByText("context.build", { exact: true })).toBeVisible();
  await expect(page.getByText("memory.add_fact / memory.link", { exact: true })).toBeVisible();
  await expect(page.getByText(/Every Knowledge item begins private/)).toBeVisible();
  const doctor = await page.request.get("/mcp/doctor");
  expect(await doctor.json()).toMatchObject({ ok: true });
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("intent status uses a compact count and accessible colour toggle", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/intents");
  const table = page.locator(".management-table-intent");
  await expect(table).toBeVisible();
  await expect(table.locator(".management-table-head")).not.toContainText("Status");
  await expect(table.locator(".management-usage small")).toHaveCount(0);
  await expect(table.getByText(/\d{4}-\d{2}-\d{2}T/)).toHaveCount(0);

  const row = table.locator(".management-row").filter({ hasText: "Code review" });
  const toggle = row.getByRole("checkbox", { name: "Code review enabled" });
  const track = row.locator(".management-switch-track");
  await expect(toggle).toBeChecked();
  await expect(track).toHaveCSS("background-color", "rgb(13, 51, 39)");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(track).toHaveCSS("background-color", "rgb(53, 19, 27)");
  await toggle.click();
  await expect(toggle).toBeChecked();

  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("stated knowledge requires confirmation and remains fully editable", async ({ page }) => {
  const expectFactEditorContained = async () => {
    const factsPanel = page.locator("#facts");
    await expect(factsPanel).toBeVisible();
    expect(await factsPanel.evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true);
    expect(await factsPanel.evaluate((panel) => {
      const panelBounds = panel.getBoundingClientRect();
      return [...panel.querySelectorAll("input:not([type=hidden]), textarea, label, button")]
        .filter((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.left < panelBounds.left || bounds.right > panelBounds.right;
        })
        .map((element) => element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.tagName);
    })).toEqual([]);
  };
  const expectConnectionsContained = async () => {
    const connectionsPanel = page.locator("#connections");
    await expect(connectionsPanel).toBeVisible();
    expect(await connectionsPanel.evaluate((panel) => panel.scrollWidth <= panel.clientWidth)).toBe(true);
    expect(await connectionsPanel.evaluate((panel) => {
      const panelBounds = panel.getBoundingClientRect();
      return [...panel.querySelectorAll("input:not([type=hidden]), select, label, button")]
        .filter((element) => {
          const bounds = element.getBoundingClientRect();
          return bounds.left < panelBounds.left || bounds.right > panelBounds.right;
        })
        .map((element) => element.getAttribute("aria-label") ?? element.textContent?.trim() ?? element.tagName);
    })).toEqual([]);
    expect(await connectionsPanel.locator(".knowledge-connection-form").evaluateAll((forms) => forms.every((form) => {
      const fields = form.querySelector(".knowledge-connection-fields")?.getBoundingClientRect();
      const actions = form.querySelector(".knowledge-connection-actions")?.getBoundingClientRect();
      return Boolean(fields && actions && fields.bottom <= actions.top + 1);
    }))).toBe(true);
  };

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("The main repo for Atlas Demo Store is https://github.com/example-org/atlas-demo-store");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByText("knowledge update", { exact: true })).toBeVisible();
  await expect(page.locator(".fact-list")).toContainText("Atlas Demo Store");
  await expect(page.locator(".fact-list")).toContainText("example-org/atlas-demo-store");
  const confirmation = page.locator(".knowledge-confirmation");
  await expect(confirmation).toContainText("Remember example-org/atlas-demo-store as Atlas Demo Store's main repository?");
  await expect(confirmation).toContainText("Nothing has been added yet");
  await confirmation.getByRole("button", { name: "Confirm and remember" }).click();

  await expect(page).toHaveURL(/\/knowledge\/projects\/[0-9a-f-]+$/);
  await expect(page.getByRole("heading", { name: "Atlas Demo Store" })).toBeVisible();
  await expect(page.getByText("example-org/atlas-demo-store", { exact: true }).first()).toBeVisible();
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  await expect(page.locator('[data-page="knowledge-editor"]')).toBeVisible();
  await expectFactEditorContained();
  await expectConnectionsContained();
  const headerActions = page.locator(".knowledge-editor-header-actions");
  await expect(headerActions.getByRole("link", { name: "View", exact: true })).toBeVisible();
  await expect(headerActions.getByRole("link", { name: "Cancel", exact: true })).toBeHidden();
  await expect(headerActions.getByRole("button", { name: "Save", exact: true })).toBeHidden();
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expectConnectionsContained();

  const entityExposure = page.getByLabel("Expose this record identity to MCP");
  await expect(page.getByLabel("Canonical key")).toHaveValue("project:atlas-demo");
  await expect(page.getByLabel("Canonical key")).toHaveAttribute("readonly", "");
  await expect(entityExposure).not.toBeChecked();
  await entityExposure.check();
  await expect(headerActions.getByRole("link", { name: "View", exact: true })).toBeHidden();
  await expect(headerActions.getByRole("link", { name: "Cancel", exact: true })).toBeVisible();
  await headerActions.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByText("MCP exposed", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  await page.getByLabel("Display title").fill("Unsaved project title");
  await page.getByRole("link", { name: "Cancel", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Atlas Demo Store" })).toBeVisible();
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  await expect(page.getByLabel("Display title")).toHaveValue("");

  await page.getByLabel("New fact category").fill("delivery owner");
  await page.getByLabel("New fact value").fill("Platform team");
  await page.locator(".knowledge-add-fact .mcp-inline input").check();
  await page.locator(".knowledge-add-fact").getByRole("button", { name: "Add" }).click();
  await expect(page.getByRole("textbox", { name: "Fact value" }).filter({ hasText: "Platform team" })).toBeVisible();
  await expect(page.locator("#facts").getByRole("button", { name: "Remove" }).first()).toBeVisible();
  const factCard = page.locator(".knowledge-edit-fact").first();
  const factValue = factCard.getByRole("textbox", { name: "Fact value" });
  await factValue.fill("Long fact content that must remain inside its card.\n".repeat(80));
  const factValueSize = await factValue.evaluate((textarea) => ({ height: textarea.clientHeight, scrollHeight: textarea.scrollHeight }));
  expect(factValueSize.height).toBeGreaterThanOrEqual(300);
  expect(factValueSize.height).toBeLessThanOrEqual(320);
  expect(await factValue.evaluate((textarea) => textarea.scrollHeight > textarea.clientHeight)).toBe(true);
  expect(await factCard.locator(".knowledge-fact-actions").evaluate((actions) => [...actions.querySelectorAll("button, .mcp-inline")].map((control) => Math.round(control.getBoundingClientRect().height)))).toEqual([38, 38, 38]);
  expect(await factCard.evaluate((card) => {
    const cardBounds = card.getBoundingClientRect();
    return [...card.querySelectorAll("button")].every((button) => {
      const bounds = button.getBoundingClientRect();
      return bounds.left >= cardBounds.left && bounds.right <= cardBounds.right && bounds.bottom <= cardBounds.bottom;
    });
  })).toBe(true);
  await expectFactEditorContained();
  await page.locator(".back-link").click();
  const platformFact = page.locator("#known-facts tbody tr").filter({ hasText: "Platform team" });
  await expect(platformFact).toBeVisible();
  await expect(platformFact.getByText("MCP", { exact: true })).toBeVisible();

});

test("empty collection panels keep a consistent content inset", async ({ page }) => {
  await page.goto("/knowledge/sites");
  const emptyState = page.locator(".entity-table > .empty-state");
  await expect(emptyState).toBeVisible();
  await expect(emptyState).toHaveCSS("padding-left", "16px");
  await expect(emptyState).toHaveCSS("padding-right", "16px");
  await expect(emptyState).toHaveCSS("padding-top", "18px");
  await expect(emptyState).toHaveCSS("padding-bottom", "18px");
  await expect(emptyState).toHaveCSS("margin", "0px");

  await page.setViewportSize({ width: 390, height: 844 });
  await expect(emptyState).toHaveCSS("padding-left", "16px");
  await expect(emptyState).toHaveCSS("padding-right", "16px");
});

test("Knowledge collections search complete records with the prompt-style composer", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();

  await page.goto("/knowledge/tickets");
  const collectionSearch = page.getByRole("textbox", { name: "Search knowledge" });
  await expect(collectionSearch).toHaveAttribute("placeholder", /Search tickets by title, details, facts or connections/);
  await collectionSearch.fill("preserving rendered demo results");
  await collectionSearch.press("Enter");
  await expect(page).toHaveURL(/\/knowledge\/tickets\?q=preserving\+rendered\+demo\+results$/);
  await expect(page.locator(".entity-table [role=listitem]")).toHaveCount(1);
  await expect(page.locator(".entity-table")).toContainText("DEMO-1042");
  await expect(page.locator(".entity-table")).toContainText(/Matched (known facts|record details)/);
  await expect(page.getByRole("link", { name: "Clear" })).toHaveAttribute("href", "/knowledge/tickets");

  await page.goto("/knowledge/people");
  await page.getByRole("textbox", { name: "Search knowledge" }).fill("DEMO-1042");
  await page.getByRole("button", { name: /Search/ }).click();
  await expect(page.locator(".entity-table")).toContainText("Reporter One");
  await expect(page.locator(".entity-table")).toContainText("Matched connections");

  await page.goto("/knowledge");
  await page.getByRole("textbox", { name: "Search knowledge" }).fill("preserving rendered demo results");
  await page.getByRole("button", { name: /Search/ }).click();
  await expect(page.locator(".knowledge-results")).toContainText("DEMO-1042");
  await expect(page.locator(".knowledge-results")).toContainText(/Matched (known facts|record details)/);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("canonical multi-intent result and compact drill-down knowledge", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") browserErrors.push(message.text());
  });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await page.goto("/");
  await expect(page.locator('[data-page="landing"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "What would you like to do?" })).toBeVisible();
  await expect(page.locator("header")).toHaveCount(0);

  const canonical = "Before I start DEMO-1042, show me the ticket details, create a branch name and use stoker to list atlas-demo.";
  await page.getByRole("textbox", { name: "Request", exact: true }).fill(canonical);
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.locator('[data-page="result"]')).toBeVisible();
  await expect(page.getByText(canonical, { exact: true })).toBeVisible();
  await expect(page.getByText("ticket details", { exact: true })).toBeVisible();
  await expect(page.getByText("start ticket", { exact: true })).toBeVisible();
  await expect(page.getByText("branch name", { exact: true })).toBeVisible();
  await expect(page.getByText("tool action", { exact: true })).toBeVisible();
  await expect(page.locator("[data-copy-source]")).toContainText("DEMO-1042-atlas-cache-catalog-lookups");
  await expect(page.locator("[data-copy-source]")).toContainText("atlas-demo-staging-2");
  await expect(page.locator('[data-page="landing"]')).toHaveCount(0);
  const memoryPanel = page.locator(".memory-panel");
  await expect(memoryPanel).toContainText("SQLite");
  await expect(memoryPanel).toContainText("Durable entities");
  await expect(memoryPanel).toContainText("7 resolved · 7 updated for this request.");
  await expect(memoryPanel).not.toContainText("durable entities available;");
  const followUpPanel = page.locator(".result-main > .panel").last();
  await expect(followUpPanel).toContainText("Continue this request");
  await expect(followUpPanel.getByRole("textbox", { name: "Follow-up request" })).toBeVisible();
  await expect(followUpPanel.getByRole("button", { name: "Continue", exact: true })).toBeVisible();
  await expect(page.locator(".follow-up-section")).toHaveCount(0);

  await page.getByRole("link", { name: "New prompt", exact: true }).click();
  await expect(page.locator('[data-page="landing"]')).toBeVisible();

  await page.getByRole("textbox", { name: "Request", exact: true }).fill("What do we know about Atlas Demo Store?");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.locator("[data-copy-source]")).toContainText("Found 1 local knowledge record.");
  await expect(page.locator("[data-copy-source]")).not.toContainText('"symbols"');
  const resolvedContext = page.locator(".result-main .panel").filter({ has: page.getByRole("heading", { name: "Resolved context" }) });
  await expect(resolvedContext).toContainText("1 entities");
  await expect(resolvedContext.locator(".fact-list li")).toHaveCount(1);
  const projectLink = page.getByRole("link", { name: /Atlas Demo Store/ });
  await expect(projectLink).toContainText("Project · Jira DEMO");
  await projectLink.click();
  await expect(page).toHaveURL(/\/knowledge\/projects\/[0-9a-f-]+$/);
  await expect(page.locator('[data-page="knowledge-detail"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Atlas Demo Store" })).toBeVisible();
  await expect(page.locator("#known-facts")).toContainText("example-org/sample-storefront");
  await expect(page.locator("header.topbar")).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("Stoker uses the explicit site handle and presents a compact deployment list", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Can you check what staging sites exist for atlas-demo using stoker?");
  await page.getByRole("button", { name: /Run/ }).click();
  const output = page.locator("[data-copy-source]");
  await expect(output).toContainText("Stoker · staging deployments");
  await expect(output).toContainText("Target: atlas-demo");
  await expect(output).toContainText("- atlas-demo-staging-2");
  await expect(output).not.toContainText("Target: soho-home");
  await expect(output).not.toContainText("Action:");
  await expect(output).not.toContainText("Exit code:");
  const resultPanel = page.locator(".result-main .panel").filter({ has: page.getByRole("heading", { name: "Result", exact: true }) });
  await expect(resultPanel).toBeVisible();
  await expect(resultPanel.locator(".panel-header > span")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("composer suggestions fill and adapt without navigation or submission", async ({ page }) => {
  await page.goto("/");
  const request = page.getByRole("textbox", { name: "Request", exact: true });
  const runButton = page.getByRole("button", { name: /Run/ });
  await expect(runButton).toHaveCSS("background-color", "rgb(76, 157, 255)");
  await expect(runButton).toHaveCSS("color", "rgb(6, 20, 37)");
  const runButtonBeforeHover = await runButton.boundingBox();
  await runButton.hover();
  await expect(runButton).toHaveCSS("background-color", "rgb(105, 173, 255)");
  expect(await runButton.boundingBox()).toEqual(runButtonBeforeHover);
  await request.focus();
  await page.keyboard.press("Tab");
  await expect(runButton).toBeFocused();
  await expect(runButton).toHaveCSS("outline-color", "rgb(76, 157, 255)");
  const initialUrl = page.url();
  const firstSuggestion = page.locator(".examples button").first();
  await expect(firstSuggestion).toBeVisible();
  await firstSuggestion.hover();
  await expect(firstSuggestion).toHaveCSS("border-color", "rgb(49, 93, 145)");
  await expect(firstSuggestion).toHaveCSS("background-color", "rgb(21, 34, 56)");
  await firstSuggestion.click();
  await expect(request).not.toHaveValue("");
  await expect(page).toHaveURL(initialUrl);
  await expect(page.locator('[data-page="result"]')).toHaveCount(0);

  await request.fill("branch https://d3rjira.atlassian.net/browse/SS3-184");
  const branchSuggestion = page.getByRole("button", { name: /Create a branch:/ });
  await expect(branchSuggestion).toBeVisible();
  await expect(branchSuggestion.locator("small")).toHaveText("SS3-184");
  await branchSuggestion.click();
  await expect(request).toHaveValue("Create a branch name for SS3-184");

  await request.fill("https://github.com/D3R/soho-home/pull/3433/files");
  await page.getByRole("button", { name: /Review a PR:/ }).click();
  await expect(request).toHaveValue("Do a full code review of https://github.com/D3R/soho-home/pull/3433");

  await request.fill("quartz velvet zephyr amber cobalt indigo silver");
  await expect(page.locator(".examples button small")).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Review a PR:/ })).toHaveCount(0);
  await expect(page.locator(".examples button")).toHaveCount(6);

  await request.fill("atlas-demo");
  const stokerSuggestion = page.getByRole("button", { name: /Use Stoker:/ });
  await expect(stokerSuggestion.locator("small")).toHaveText("atlas-demo");
  await stokerSuggestion.click();
  await expect(request).toHaveValue("Can you check what staging sites exist for atlas-demo using stoker?");
  await expect(page).toHaveURL(initialUrl);
  await expect(page.locator('[data-page="result"]')).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
});

test("Enter submits, Shift+Enter adds a line, and back restores the submitted prompt", async ({ page }) => {
  await page.goto("/");
  const request = page.getByRole("textbox", { name: "Request", exact: true });
  await request.fill("Show details about DEMO-1042");
  await request.press("Shift+Enter");
  await request.type("and create a branch name");
  const submittedPrompt = "Show details about DEMO-1042\nand create a branch name";
  await expect(request).toHaveValue(submittedPrompt);
  await expect(page).toHaveURL(/\/$/);

  await request.press("Enter");
  await expect(page.locator('[data-page="result"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: submittedPrompt })).toBeVisible();

  await page.getByRole("link", { name: /Back to prompt/ }).click();
  await expect(page.locator('[data-page="landing"]')).toBeVisible();
  await expect(page.getByRole("textbox", { name: "Request", exact: true })).toHaveValue(submittedPrompt);
});

test("follow-ups inherit the complete parent branch and display it compactly", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  const parentInteractionId = await page.locator('input[name="parentInteractionId"]').inputValue();
  expect(parentInteractionId).toMatch(/^[0-9a-f-]{36}$/);

  await page.getByRole("textbox", { name: "Follow-up request" }).fill("Create a branch name");
  await page.getByRole("textbox", { name: "Follow-up request" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Create a branch name" })).toBeVisible();
  const branch = page.locator(".conversation-panel");
  await expect(branch).toContainText("2 steps");
  await expect(branch).toContainText("Show details about DEMO-1042");
  await expect(branch).toContainText("Create a branch name");
  await expect(page.locator("[data-copy-source]")).toContainText("Conversation branch");
  await expect(page.locator("[data-copy-source]")).toContainText("DEMO-1042-atlas-cache-catalog-lookups");
  await expect(page.getByText("DEMO-1042 — Cache catalog lookups", { exact: true }).first()).toBeVisible();
});

test("Knowledge drills from project to ticket with breadcrumbs and exposes person evidence", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  await page.goto("/knowledge");
  await expect(page.locator('[data-page="knowledge"]')).toBeVisible();

  await page.getByRole("link", { name: /Projects/ }).click();
  await expect(page.getByRole("heading", { name: "Projects" })).toBeVisible();
  const projectRow = page.getByRole("listitem").filter({ hasText: "Atlas Demo Store" });
  await expect(projectRow.getByRole("link", { name: "Atlas Demo Store", exact: true })).toHaveAttribute("href", /\/knowledge\/projects\/[a-f0-9-]+$/);
  await expect(projectRow.getByRole("link", { name: "Edit", exact: true })).toHaveAttribute("href", /\/knowledge\/projects\/[a-f0-9-]+\/edit$/);
  await projectRow.getByRole("link", { name: "Edit", exact: true }).click();
  await expect(page.locator('[data-page="knowledge-editor"]')).toBeVisible();
  await page.goto("/knowledge/projects");
  await page.getByRole("listitem").filter({ hasText: "Atlas Demo Store" }).getByRole("link", { name: "Atlas Demo Store", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Atlas Demo Store" })).toBeVisible();
  await page.getByRole("link", { name: /DEMO-1042/ }).click();
  const breadcrumb = page.getByRole("navigation", { name: "Breadcrumb" });
  await expect(breadcrumb).toContainText("Knowledge");
  await expect(breadcrumb).toContainText("Projects");
  await expect(breadcrumb).toContainText("Atlas Demo Store");
  await expect(breadcrumb).toContainText("Tickets");
  await expect(page.getByRole("heading", { name: /DEMO-1042/ })).toBeVisible();
  const connectionsTable = page.locator('[data-data-table][data-table-label="connections"]');
  await expect(connectionsTable.getByRole("columnheader")).toHaveText(["Connection", "Knowledge item", "Type", "Direction"]);
  await expect(connectionsTable.locator("tbody tr:not([hidden])")).toHaveCount(4);
  await expect(connectionsTable.locator('th[aria-sort="ascending"]')).toContainText("Connection");
  await connectionsTable.getByPlaceholder("Filter connections").fill("reported by");
  await expect(connectionsTable.locator("tbody tr:not([hidden])")).toHaveCount(1);
  await expect(connectionsTable.locator("tbody tr:not([hidden])")).toContainText("reported by");
  await expect(connectionsTable.locator("[data-table-summary]")).toHaveText("1–1 of 1 (filtered from 4)");
  await connectionsTable.getByPlaceholder("Filter connections").fill("");
  await connectionsTable.getByRole("button", { name: "Connection" }).click();
  await expect(connectionsTable.locator('th[aria-sort="descending"]')).toContainText("Connection");
  await expect(connectionsTable.locator("tbody tr:not([hidden])").first()).toContainText("reported by");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expect(connectionsTable.getByPlaceholder("Filter connections")).toBeVisible();
  expect(await connectionsTable.locator("[data-table-scroll]").evaluate((node) => node.scrollWidth > node.clientWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await breadcrumb.getByRole("link", { name: "Atlas Demo Store" }).click();
  await expect(page.getByRole("heading", { name: "Atlas Demo Store" })).toBeVisible();

  await page.goto("/knowledge/people");
  const requesterRow = page.getByRole("listitem").filter({ hasText: "Reporter One" });
  await requesterRow.getByRole("link", { name: "Reporter One", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Reporter One" })).toBeVisible();
  await expect(page.getByText(/reported by/)).toBeVisible();
  await expect(page.getByRole("heading", { name: "Sources" })).toBeVisible();
  expect(browserErrors).toEqual([]);
});

test("known facts render safe Markdown structure instead of a plain text wall", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.route("https://images.example.test/broken.png", (route) => route.fulfill({ status: 200, contentType: "image/png", body: "not an image" }));

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  await page.goto("/knowledge/tickets");
  await page.getByRole("listitem").filter({ hasText: "DEMO-1042" }).getByRole("link", { name: /DEMO-1042/ }).click();
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  const addFact = page.locator(".knowledge-add-fact");
  await addFact.getByLabel("New fact category").fill("change summary");
  await addFact.getByLabel("New fact value").fill('# Change Summary\n\n[Jira ticket](https://jira.example.test/SS-184)\n\n- [x] Home page loads correctly\n\n`hero--mobile-text-below-image`\n\n<img src="/assets/scout-logo.png" alt="After">\n\n<img src="https://images.example.test/broken.png" alt="Unavailable before image">');
  await addFact.getByRole("button", { name: "Add" }).click();
  await page.getByRole("link", { name: /DEMO-1042/ }).first().click();

  const knownFacts = page.locator(".panel").filter({ has: page.getByRole("heading", { name: "Known facts" }) });
  await expect(knownFacts.getByRole("columnheader")).toHaveText(["Category", "Value", "Source", "Access"]);
  const markdown = knownFacts.locator(".markdown-body").filter({ hasText: "Change Summary" });
  await expect(markdown.getByRole("heading", { name: "Change Summary", level: 1 })).toBeVisible();
  await expect(markdown.getByRole("link", { name: "Jira ticket" })).toHaveAttribute("target", "_blank");
  await expect(markdown.locator('input[type="checkbox"]')).toBeChecked();
  await expect(markdown.locator("code")).toHaveText("hero--mobile-text-below-image");
  await expect(markdown.getByRole("img", { name: "After" })).toBeVisible();
  await expect(markdown.getByRole("link", { name: "Open image: Unavailable before image" })).toBeVisible();
  const ticketId = new URL(page.url()).pathname.split("/").at(-1)!;
  for (let index = 1; index <= 5; index += 1) {
    const response = await page.request.post(`/knowledge/entities/${ticketId}/facts/save`, { form: { category: `pagination ${index}`, text: `Fact ${index}` } });
    expect(response.ok()).toBe(true);
  }
  await page.reload();
  const factsTable = page.locator('[data-data-table][data-table-label="known facts"]');
  await expect(factsTable.locator("tbody tr:not([hidden])")).toHaveCount(5);
  await expect(factsTable.getByRole("button", { name: "Next page" })).toBeEnabled();
  await factsTable.getByRole("button", { name: "Next page" }).click();
  await expect(factsTable.locator("[data-table-page]")).toContainText("Page 2 of");
  await expect(factsTable.locator("tbody tr:not([hidden])")).not.toHaveCount(0);
  await factsTable.getByPlaceholder("Filter known facts").fill("Fact 4");
  await expect(factsTable.locator("tbody tr:not([hidden])")).toHaveCount(1);
  await expect(factsTable.locator("tbody tr:not([hidden])")).toContainText("Fact 4");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("person records can link Jira and GitHub identities and navigate in both directions", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  const suffix = Date.now().toString(36);
  const jiraKey = `person:demo-person-jira-${suffix}`;
  const githubKey = `person:demo-person-github-${suffix}`;

  const createPerson = async (canonicalKey: string, name: string, provider: string) => {
    await page.goto("/knowledge/new?kind=person");
    await page.getByLabel("Name", { exact: true }).fill(name);
    await expect(page.getByLabel("Canonical key")).toHaveValue(canonicalKey);
    await expect(page.getByLabel("Canonical key")).toHaveAttribute("readonly", "");
    if (provider === "jira") {
      await page.locator('select[name="kind"]').selectOption("project");
      await expect(page.getByLabel("Canonical key")).toHaveValue(canonicalKey.replace(/^person:/, "project:"));
      await page.locator('select[name="kind"]').selectOption("person");
      await expect(page.getByLabel("Canonical key")).toHaveValue(canonicalKey);
    }
    await page.getByLabel("Display title").fill("Demo Person");
    await page.getByLabel("Structured data (JSON)").fill(JSON.stringify({ provider }));
    await page.getByRole("button", { name: "Save record" }).click();
    await expect(page.getByRole("heading", { name: "Demo Person" })).toBeVisible();
    return page.url();
  };

  const jiraUrl = await createPerson(jiraKey, `Demo Person Jira ${suffix}`, "jira");
  await createPerson(githubKey, `Demo Person GitHub ${suffix}`, "github");
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  const identityPanel = page.locator("#identities");
  await expect(identityPanel.getByRole("option", { name: new RegExp(`Suggested .* jira .* ${jiraKey}`) })).toHaveCount(1);
  await identityPanel.getByLabel("Person identity").selectOption({ label: `Suggested · Demo Person · jira · ${jiraKey}` });
  await identityPanel.getByRole("button", { name: "Link identities" }).click();
  await expect(identityPanel).toContainText(jiraKey);

  await page.goto(page.url().replace(/\/edit#identities$/, ""));
  await expect(page.locator("#identities")).toContainText(jiraKey);
  await page.locator("#identities").getByRole("link").click();
  await expect(page).toHaveURL(new RegExp(`${new URL(jiraUrl).pathname.replaceAll("/", "\\/")}\\?via=`));
  await expect(page.locator("#identities")).toContainText(githubKey);
  await page.getByRole("link", { name: "Edit knowledge" }).click();
  await page.locator("#identities").getByRole("button", { name: "Unlink" }).click();
  await expect(page.locator("#identities .panel-header > span")).toHaveText("0");
  await expect(page.locator("#identities .identity-link-row")).toHaveCount(0);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("ticket enrichment shows Jira discussion and linked GitHub PR feedback as evidence", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1043");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.locator(".source-list")).toContainText("DEMO-1043");
  await expect(page.locator(".source-list").getByText("GitHub", { exact: true })).toHaveCount(4);
  await expect(page.locator(".source-list time").first()).toHaveText(/Today at \d{2}:\d{2}/);
  await expect(page.locator(".source-list")).not.toContainText(/\d{4}-\d{2}-\d{2}T\d{2}:/);
  const output = page.locator("[data-copy-source]");
  await expect(output).toContainText("Jira discussion (2)");
  await expect(output).toContainText("Linked pull requests (4)");
  await expect(output).toContainText("example-org/atlas-demo-store#203");
  await expect(output).toContainText("PR conversation (2)");

  await page.goto("/knowledge/tickets");
  await page.getByRole("listitem").filter({ hasText: "DEMO-1043" }).getByRole("link", { name: /DEMO-1043/ }).click();
  await expect(page.getByRole("heading", { name: "Discussion & feedback" })).toBeVisible();
  await expect(page.locator(".feedback-list")).toContainText("Please keep the sample package changes linked to this demo ticket.");
  await page.getByRole("link", { name: /example-org\/atlas-demo-store#203/ }).click();
  await expect(page.getByRole("heading", { name: "Discussion & feedback" })).toBeVisible();
  const updatedDetail = page.locator(".canonical-grid > div").filter({ hasText: "Updated" });
  await expect(updatedDetail.locator("dd")).toHaveText(/\d{1,2} \w+ \d{4} at \d{2}:\d{2}/);
  await expect(updatedDetail).not.toContainText(/\d{4}-\d{2}-\d{2}T/);
  await expect(page.locator(".feedback-list")).toContainText("The sample approach is clear; please cover the fallback path.");
  await expect(page.locator(".feedback-list")).toContainText("Can the demo include fallback coverage?");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});

test("guided intent flow validates, mock-tests, saves and routes without source edits", async ({ page }) => {
  await page.goto("/intents");
  await expect(page.locator('[data-page="intents"]')).toBeVisible();
  await expect(page.getByText("Code review", { exact: true })).toBeVisible();
  await page.getByRole("link", { name: "Add intent" }).click();
  await expect(page.getByLabel("Intent JSON")).toBeHidden();
  await page.getByRole("button", { name: "Advanced JSON" }).click();
  await expect(page.getByLabel("Intent JSON")).toBeVisible();
  await expect(page.locator('[name="description"]')).toBeHidden();
  await page.getByRole("button", { name: "Simple", exact: true }).click();
  const intentForm = page.locator('[data-configuration-form][data-kind="intent"]');
  await intentForm.locator('[name="id"]').fill("deployment_summary");
  await intentForm.locator('[name="name"]').fill("Deployment summary");
  await intentForm.locator('[name="description"]').fill("Compile a deterministic deployment summary.");
  await intentForm.locator('[name="phrases"]').fill("summarise deployments");
  await intentForm.locator('[name="outputType"]').selectOption("template");
  await intentForm.locator('[name="template"]').fill("Deployment summary\n{{request}}");
  await intentForm.locator('[name="examples"]').fill("Summarise deployments for Atlas Demo Store");
  await intentForm.locator('[name="enabled"]').check();
  await page.getByLabel("Example request").fill("Summarise deployments for Atlas Demo Store");
  await page.getByRole("button", { name: "Validate" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("Intent is valid");
  await page.getByRole("button", { name: "Test matcher" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("phrase");
  await page.getByRole("button", { name: "Save intent" }).click();
  await expect(page).toHaveURL(/\/intents\/deployment_summary\?saved=1$/);
  await expect(page.getByText("Intent saved.")).toBeVisible();
  await page.goto("/intents");
  await expect(page.getByRole("link", { name: "Deployment summary" })).toBeVisible();
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Summarise deployments for Atlas Demo Store");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByText("deployment summary", { exact: true })).toBeVisible();
  await expect(page.locator("[data-copy-source]")).toContainText("Deployment summary");
});

test("guided rule flow previews, saves and injects the rule into a real prompt", async ({ page }) => {
  await page.goto("/rules");
  await page.getByRole("link", { name: "Add rule" }).click();
  const ruleForm = page.locator('[data-configuration-form][data-kind="rule"]');
  await ruleForm.locator('[name="id"]').fill("concise-ticket-output");
  await ruleForm.locator('[name="name"]').fill("Concise ticket output");
  await ruleForm.locator('[name="scope"]').selectOption("intent");
  await ruleForm.locator('[name="targets"]').fill("ticket_details");
  await ruleForm.locator('[name="priority"]').fill("25");
  await ruleForm.locator('[name="body"]').fill("Keep ticket summaries concise and evidence-backed.");
  await ruleForm.locator('[name="enabled"]').check();
  await page.getByLabel("Intent IDs").fill("ticket_details");
  await page.getByRole("button", { name: "Validate" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("Rule is valid");
  await page.getByRole("button", { name: "Test rule" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("scope matched");
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page).toHaveURL(/\/rules\/concise-ticket-output\?saved=1$/);
  await page.locator('[name="body"]').fill("Keep ticket summaries concise, evidence-backed, and ordered by importance.");
  await page.getByRole("button", { name: "Save rule" }).click();
  await expect(page.getByText("Rule saved.")).toBeVisible();
  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Show details about DEMO-1042");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.getByRole("heading", { name: "Rules applied" })).toBeVisible();
  await expect(page.getByText("Concise ticket output", { exact: true })).toBeVisible();
  await expect(page.locator("[data-copy-source]")).toContainText("Keep ticket summaries concise, evidence-backed, and ordered by importance.");

  await page.goto("/rules");
  const table = page.locator(".management-table-rule");
  await expect(table.locator(".management-table-head")).not.toContainText("Status");
  await expect(table.locator(".management-usage small")).toHaveCount(0);
  await expect(table.getByText(/\d{4}-\d{2}-\d{2}T/)).toHaveCount(0);
  const row = table.locator(".management-row").filter({ hasText: "Concise ticket output" });
  const toggle = row.getByRole("checkbox", { name: "Concise ticket output enabled" });
  const track = row.locator(".management-switch-track");
  await expect(toggle).toBeChecked();
  await expect(track).toHaveCSS("background-color", "rgb(13, 51, 39)");
  await toggle.click();
  await expect(toggle).not.toBeChecked();
  await expect(track).toHaveCSS("background-color", "rgb(53, 19, 27)");
  await toggle.click();
  await expect(toggle).toBeChecked();
});

test("tool assistant drafts a mock-testable inline Codex CLI question tool", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/tools/new");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("add codex cli tool, it should be able to be used to ask questions");
  await page.getByRole("button", { name: "Create draft" }).click();
  await expect(page.getByRole("textbox", { name: "Tool JSON" })).toHaveValue(/"command": "codex"/);
  await expect(page.locator('.editor-aside select[name="testAction"]')).toHaveValue("ask");
  await expect(page.getByLabel("Example target")).toHaveValue("Explain this project in one paragraph");
  await page.getByRole("button", { name: "Mock test" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("codex exec --ephemeral --sandbox read-only Explain this project in one paragraph");
  await expect(page.locator("[data-config-result]")).toContainText("shell: false · read");
  expect(browserErrors).toEqual([]);
});

test("Tools supports adding, validating, mock-testing, enabling and using another safe CLI", async ({ page }) => {
  const browserErrors: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") browserErrors.push(message.text()); });
  page.on("pageerror", (error) => browserErrors.push(error.message));
  await page.goto("/tools");
  await expect(page.locator('[data-page="tools"]')).toBeVisible();
  await expect(page.getByRole("heading", { name: "Tools" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Stoker" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Git", exact: true })).toBeVisible();
  await expect(page.getByRole("link", { name: "Webpage reader" })).toBeVisible();
  await expect(page.getByRole("link", { name: "GitHub PR Evidence" })).toBeVisible();

  await page.getByRole("link", { name: "GitHub PR Evidence" }).click();
  await expect(page.getByRole("heading", { name: "Available actions" })).toBeVisible();
  await expect(page.locator(".tool-action-catalog > div")).toHaveCount(5);
  await page.locator('.editor-aside select[name="testAction"]').selectOption("inspect");
  await page.getByLabel("Example target").fill("https://github.com/example-org/sample-storefront/pull/42");
  await page.getByRole("button", { name: "Mock test" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("gh pr view https://github.com/example-org/sample-storefront/pull/42 --json");
  await expect(page.locator("[data-config-result]")).toContainText("shell: false · read");
  await page.getByRole("link", { name: "Tools", exact: true }).first().click();

  await page.getByRole("link", { name: "Stoker" }).click();
  await expect(page.getByRole("heading", { name: "Available actions" })).toBeVisible();
  await expect(page.locator(".tool-action-catalog > div")).toHaveCount(12);
  await expect(page.locator(".tool-action-catalog")).toContainText("List staging deployments for one project/site handle.");
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.locator('.editor-aside select[name="testAction"]').selectOption("servers");
  await page.getByLabel("Example target").fill("all");
  await page.getByRole("button", { name: "Mock test" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("vagrant ssh stack --no-tty -c");
  await expect(page.locator("[data-config-result]")).toContainText("server:list");
  await expect(page.locator("[data-config-result]")).toContainText("shell: false · read");
  await page.getByRole("link", { name: "Tools", exact: true }).first().click();

  await page.getByRole("link", { name: "Add tool" }).click();
  const form = page.locator('[data-configuration-form][data-kind="tool"]');
  await form.locator('[name="id"]').fill("node_version_ui");
  await form.locator('[name="name"]').fill("Version checker");
  await form.locator('[name="description"]').fill("Read the locally installed Node version safely.");
  await form.locator('[name="type"]').selectOption("cli");
  await form.locator('[name="adapter"]').fill("");
  await form.locator('[name="command"]').fill("node");
  await form.locator('[name="aliases"]').fill("version checker");
  await form.locator('[name="triggers"]').fill("check node version");
  await form.locator('[name="actionName"]').fill("inspect");
  await form.locator('[name="actionMode"]').selectOption("read");
  await form.locator('[name="actionArgs"]').fill("--version");
  await form.locator('[name="targetPattern"]').fill("^[a-z]+$");
  await page.getByRole("button", { name: "Validate" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("Tool definition is valid");
  await page.getByRole("button", { name: "Save tool" }).click();
  await expect(page).toHaveURL(/\/tools\/node_version_ui\?saved=1$/);
  await expect(page.getByText(/Tool saved disabled/)).toBeVisible();
  await page.getByLabel("Example target").fill("site");
  await page.getByRole("button", { name: "Mock test" }).click();
  await expect(page.locator("[data-config-result]")).toContainText("shell: false · read");
  await page.reload();
  await expect(page.getByText("ready", { exact: true })).toBeVisible();

  await page.goto("/tools");
  const card = page.locator(".tool-card").filter({ hasText: "Version checker" });
  await expect(card).toContainText("ready");
  await card.getByRole("button", { name: "Enable" }).click();
  await expect(page.locator(".tool-card").filter({ hasText: "Version checker" })).toContainText("enabled");

  await page.goto("/");
  await page.getByRole("textbox", { name: "Request", exact: true }).fill("Use version checker to inspect site");
  await page.getByRole("button", { name: /Run/ }).click();
  await expect(page.locator("[data-copy-source]")).toContainText("node_version_ui result");
  await expect(page.locator("[data-copy-source]")).toContainText(/v\d+\./);
  await page.setViewportSize({ width: 390, height: 844 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  expect(browserErrors).toEqual([]);
});
