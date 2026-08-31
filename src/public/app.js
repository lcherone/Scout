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
