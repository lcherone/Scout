import { rankPromptSuggestions } from "./suggestion-engine.js";

const prompt = document.querySelector("#prompt");
const examples = document.querySelector(".examples");
const catalogNode = document.querySelector("#suggestion-catalog");
const promptMemoryKey = "scout.lastSubmittedPrompt";
let catalog = [];
const initialExampleButtons = examples ? [...examples.children].map((button) => button.cloneNode(true)) : [];

const integrationStatus = document.querySelector(".integration-status");
if (integrationStatus) {
  fetch("/status/integrations", { headers: { Accept: "application/json" } })
    .then((response) => response.ok ? response.json() : Promise.reject(new Error("Integration status request failed.")))
    .then((statuses) => {
      for (const name of ["jira", "github", "openai", "mcp"]) {
        const dot = integrationStatus.querySelector(`[data-integration="${name}"] .status-dot`);
        if (!dot || typeof statuses[name] !== "boolean") continue;
        dot.classList.toggle("status-ok", statuses[name]);
        dot.classList.toggle("status-off", !statuses[name]);
      }
    })
    .catch(() => { /* Keep the last cached status when a background refresh fails. */ });
}

try {
  catalog = catalogNode ? JSON.parse(catalogNode.textContent ?? "[]") : [];
} catch {
  catalog = [];
}

if (prompt instanceof HTMLTextAreaElement && !prompt.value) {
  const navigation = performance.getEntriesByType("navigation")[0];
  const returningToPrompt = new URLSearchParams(window.location.search).get("restore") === "1"
    || (navigation instanceof PerformanceNavigationTiming && navigation.type === "back_forward");
  if (returningToPrompt) prompt.value = sessionStorage.getItem(promptMemoryKey) ?? "";
}

function fillPrompt(value) {
  if (!(prompt instanceof HTMLTextAreaElement)) return;
  prompt.value = value;
  prompt.focus();
  prompt.dispatchEvent(new Event("input", { bubbles: true }));
}

examples?.addEventListener("click", (event) => {
  const button = event.target instanceof Element ? event.target.closest("[data-example]") : null;
  if (!(button instanceof HTMLButtonElement)) return;
  event.preventDefault();
  fillPrompt(button.dataset.example ?? "");
});

function renderSuggestions(value) {
  if (!examples || !catalog.length) return;
  const restoreInitialSuggestions = () => {
    examples.replaceChildren(...initialExampleButtons.map((button) => button.cloneNode(true)));
  };
  if (!value.trim()) {
    restoreInitialSuggestions();
    return;
  }
  const ranked = rankPromptSuggestions(catalog, value);
  if (!ranked.length) {
    restoreInitialSuggestions();
    return;
  }
  examples.replaceChildren(...ranked.map((suggestion) => {
    const button = document.createElement("button");
    button.type = "button";
    button.dataset.example = suggestion.prompt;
    button.setAttribute("aria-label", `${suggestion.label}: ${suggestion.prompt}`);
    const label = document.createElement("span");
    label.textContent = suggestion.label;
    button.append(label);
    if (suggestion.detail) {
      const detail = document.createElement("small");
      detail.textContent = suggestion.detail;
      button.append(detail);
    }
    return button;
  }));
}

if (prompt instanceof HTMLTextAreaElement) {
  if (prompt.value) renderSuggestions(prompt.value);
  prompt.addEventListener("input", () => renderSuggestions(prompt.value));
}

document.querySelectorAll('textarea[name="prompt"]').forEach((textarea) => {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  textarea.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    textarea.form?.requestSubmit();
  });
  textarea.form?.addEventListener("submit", () => {
    sessionStorage.setItem(promptMemoryKey, textarea.value);
  });
});

document.querySelectorAll("textarea[data-submit-on-enter]").forEach((textarea) => {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  textarea.addEventListener("keydown", (event) => {
    if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
    event.preventDefault();
    textarea.form?.requestSubmit();
  });
});

document.querySelectorAll("[data-auto-submit]").forEach((control) => {
  control.addEventListener("change", () => control.form?.requestSubmit());
});

document.querySelectorAll("textarea[data-auto-grow]").forEach((textarea) => {
  if (!(textarea instanceof HTMLTextAreaElement)) return;
  const resize = () => {
    textarea.style.height = "auto";
    const height = Math.min(textarea.scrollHeight, 320);
    textarea.style.height = `${height}px`;
    textarea.classList.toggle("is-scrollable", textarea.scrollHeight > 320);
  };
  textarea.addEventListener("input", resize);
  resize();
});

document.querySelectorAll("[data-data-table]").forEach((tableRoot) => {
  const tableBody = tableRoot.querySelector("tbody");
  const filterInput = tableRoot.querySelector("[data-table-filter]");
  const pageSizeSelect = tableRoot.querySelector("[data-table-page-size]");
  const previousButton = tableRoot.querySelector("[data-table-previous]");
  const nextButton = tableRoot.querySelector("[data-table-next]");
  const summary = tableRoot.querySelector("[data-table-summary]");
  const pageLabel = tableRoot.querySelector("[data-table-page]");
  const emptyState = tableRoot.querySelector("[data-table-empty]");
  const scrollArea = tableRoot.querySelector("[data-table-scroll]");
  if (!(tableBody instanceof HTMLTableSectionElement) || !(filterInput instanceof HTMLInputElement) || !(pageSizeSelect instanceof HTMLSelectElement)) return;

  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
  const rows = [...tableBody.querySelectorAll("[data-table-row]")].map((row, index) => ({ row, index }));
  let page = 1;
  let pageSize = Number.parseInt(tableRoot.getAttribute("data-page-size") ?? pageSizeSelect.value, 10) || 5;
  let sortKey = tableRoot.getAttribute("data-initial-sort") ?? "";
  let sortDirection = tableRoot.getAttribute("data-initial-direction") === "descending" ? "descending" : "ascending";
  pageSizeSelect.value = String(pageSize);

  const sortValue = (row, key) => row.getAttribute(`data-sort-${key}`) ?? "";
  const render = () => {
    const query = filterInput.value.trim().toLocaleLowerCase();
    const filtered = rows.filter(({ row }) => !query || (row.textContent ?? "").toLocaleLowerCase().includes(query));
    const sortButton = sortKey ? tableRoot.querySelector(`[data-sort-key="${CSS.escape(sortKey)}"]`) : null;
    const sortType = sortButton?.getAttribute("data-sort-type") ?? "text";
    const ordered = [...filtered].sort((left, right) => {
      if (!sortKey) return left.index - right.index;
      const leftValue = sortValue(left.row, sortKey);
      const rightValue = sortValue(right.row, sortKey);
      let result;
      if (sortType === "number") result = (Number(leftValue) || 0) - (Number(rightValue) || 0);
      else if (sortType === "date") result = (Date.parse(leftValue) || 0) - (Date.parse(rightValue) || 0);
      else result = collator.compare(leftValue, rightValue);
      return sortDirection === "descending" ? -result : result;
    });

    const pageCount = Math.max(1, Math.ceil(ordered.length / pageSize));
    page = Math.min(page, pageCount);
    const start = (page - 1) * pageSize;
    const end = Math.min(start + pageSize, ordered.length);
    for (const { row } of rows) row.hidden = true;
    for (const { row } of ordered) tableBody.append(row);
    ordered.slice(start, end).forEach(({ row }) => { row.hidden = false; });

    tableRoot.querySelectorAll("[data-sort-key]").forEach((button) => {
      const active = button.getAttribute("data-sort-key") === sortKey;
      button.setAttribute("aria-pressed", String(active));
      button.toggleAttribute("data-sort-direction", active);
      if (active) button.setAttribute("data-sort-direction", sortDirection);
      const heading = button.closest("th");
      if (heading) heading.setAttribute("aria-sort", active ? sortDirection : "none");
    });
    if (summary) summary.textContent = ordered.length ? `${start + 1}–${end} of ${ordered.length}${ordered.length !== rows.length ? ` (filtered from ${rows.length})` : ""}` : `0 of ${rows.length}`;
    if (pageLabel) pageLabel.textContent = `Page ${page} of ${pageCount}`;
    if (previousButton instanceof HTMLButtonElement) previousButton.disabled = page <= 1;
    if (nextButton instanceof HTMLButtonElement) nextButton.disabled = page >= pageCount;
    if (emptyState instanceof HTMLElement) emptyState.hidden = ordered.length > 0;
    if (scrollArea instanceof HTMLElement) scrollArea.hidden = ordered.length === 0;
  };

  tableRoot.querySelectorAll("[data-sort-key]").forEach((button) => {
    button.addEventListener("click", () => {
      const nextKey = button.getAttribute("data-sort-key") ?? "";
      sortDirection = sortKey === nextKey && sortDirection === "ascending" ? "descending" : "ascending";
      sortKey = nextKey;
      page = 1;
      render();
    });
  });
  filterInput.addEventListener("input", () => { page = 1; render(); });
  pageSizeSelect.addEventListener("change", () => { pageSize = Number.parseInt(pageSizeSelect.value, 10) || 5; page = 1; render(); });
  previousButton?.addEventListener("click", () => { page = Math.max(1, page - 1); render(); });
  nextButton?.addEventListener("click", () => { page += 1; render(); });
  render();
});

const knowledgeRecordForm = document.querySelector("[data-knowledge-record-form]");
if (knowledgeRecordForm instanceof HTMLFormElement) {
  const cleanAction = document.querySelector("[data-knowledge-clean-action]");
  const dirtyActions = document.querySelector("[data-knowledge-dirty-actions]");
  const canonicalKey = knowledgeRecordForm.querySelector("[data-canonical-key]");
  const canonicalKind = knowledgeRecordForm.querySelector("[data-canonical-kind]");
  const canonicalName = knowledgeRecordForm.querySelector("[data-canonical-name]");
  const isNewRecord = !knowledgeRecordForm.querySelector('input[name="id"]');
  const updateCanonicalKey = () => {
    if (!isNewRecord || !(canonicalKey instanceof HTMLInputElement) || !(canonicalKind instanceof HTMLSelectElement) || !(canonicalName instanceof HTMLInputElement)) return;
    const normalizedName = canonicalName.value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
    canonicalKey.value = `${canonicalKind.value}:${normalizedName}`;
  };
  canonicalKind?.addEventListener("change", updateCanonicalKey);
  canonicalName?.addEventListener("input", updateCanonicalKey);
  updateCanonicalKey();
  const initialValues = new URLSearchParams(new FormData(knowledgeRecordForm)).toString();
  const updateKnowledgeActions = () => {
    const dirty = new URLSearchParams(new FormData(knowledgeRecordForm)).toString() !== initialValues;
    if (cleanAction instanceof HTMLElement) cleanAction.hidden = dirty;
    if (dirtyActions instanceof HTMLElement) dirtyActions.hidden = !dirty;
  };
  knowledgeRecordForm.addEventListener("input", updateKnowledgeActions);
  knowledgeRecordForm.addEventListener("change", updateKnowledgeActions);
}

document.querySelectorAll(".markdown-body img").forEach((image) => {
  if (!(image instanceof HTMLImageElement)) return;
  const showFallback = () => {
    if (!image.isConnected) return;
    const link = document.createElement("a");
    link.className = "markdown-image-fallback";
    link.href = image.src;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = `Open image: ${image.alt || "attachment"}`;
    image.replaceWith(link);
  };
  if (image.complete && image.naturalWidth === 0) showFallback();
  else image.addEventListener("error", showFallback, { once: true });
});

document.querySelectorAll("[data-copy], [data-copy-target]").forEach((copyButton) => {
  copyButton.addEventListener("click", async () => {
    const selector = copyButton.getAttribute("data-copy-target");
    const source = selector ? document.querySelector(selector) : document.querySelector("[data-copy-source]");
    if (!source) return;
    await navigator.clipboard.writeText(source.getAttribute("data-copy-value") ?? source.textContent ?? "");
    copyButton.textContent = "Copied";
  });
});

document.querySelectorAll("[data-configuration-form]").forEach((form) => {
  if (!(form instanceof HTMLFormElement)) return;
  const modeInput = form.querySelector("[data-mode-input]");
  const setMode = (mode) => {
    if (modeInput instanceof HTMLInputElement) modeInput.value = mode;
    form.querySelectorAll("[data-mode-panel]").forEach((panel) => { panel.hidden = panel.getAttribute("data-mode-panel") !== mode; });
    form.querySelectorAll("[data-mode]").forEach((button) => button.classList.toggle("active", button.getAttribute("data-mode") === mode));
  };
  form.querySelectorAll("[data-mode]").forEach((button) => button.addEventListener("click", () => setMode(button.getAttribute("data-mode") ?? "simple")));
  setMode(form.dataset.initialMode ?? "simple");

  const result = document.querySelector("[data-config-result]");
  const request = async (path, extra = {}) => {
    const data = new URLSearchParams();
    for (const [key, value] of new FormData(form).entries()) data.append(key, String(value));
    Object.entries(extra).forEach(([key, value]) => data.set(key, String(value)));
    const response = await fetch(path, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: data });
    const payload = await response.json();
    if (result) {
      result.classList.toggle("preview-error", !payload.ok);
      result.textContent = payload.message ?? [payload.reason, payload.preview ?? payload.injection].filter(Boolean).join("\n\n");
    }
    return payload;
  };
  form.querySelector('[data-config-action="validate"]')?.addEventListener("click", () => request(`/${form.dataset.kind}s/validate`));
  form.querySelector('[data-config-action="test"]')?.addEventListener("click", () => {
    const extras = {};
    document.querySelectorAll(`[form="${form.dataset.kind}-test-helper"]`).forEach((field) => { if (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement || field instanceof HTMLSelectElement) extras[field.name] = field.value; });
    request(`/${form.dataset.kind}s/test`, extras);
  });

  const assistantButton = document.querySelector("[data-assistant-action]");
  assistantButton?.addEventListener("click", async () => {
    const assistantRequest = document.querySelector("[data-assistant-request]");
    if (!(assistantRequest instanceof HTMLTextAreaElement) || !assistantRequest.value.trim()) return;
    const payload = await request(assistantButton.getAttribute("data-assistant-action"), { request: assistantRequest.value });
    if (!payload.ok) return;
    const raw = form.querySelector('[name="raw"]');
    if (raw instanceof HTMLTextAreaElement) raw.value = payload.raw;
    const actions = payload.draft?.actions && typeof payload.draft.actions === "object" ? Object.entries(payload.draft.actions) : [];
    const testAction = document.querySelector(`[form="${form.dataset.kind}-test-helper"][name="testAction"]`);
    if (testAction instanceof HTMLSelectElement && actions.length) {
      testAction.replaceChildren(...actions.map(([name]) => new Option(name, name)));
    }
    const testTarget = document.querySelector(`[form="${form.dataset.kind}-test-helper"][name="testTarget"]`);
    const exampleTarget = actions[0]?.[1]?.exampleTarget;
    if (testTarget instanceof HTMLInputElement && typeof exampleTarget === "string") testTarget.value = exampleTarget;
    const source = form.querySelector("[data-source-input]");
    if (source instanceof HTMLInputElement) source.value = "assisted";
    setMode("advanced");
  });
});
