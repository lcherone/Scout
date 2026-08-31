function canonicalUrl(value) {
  try {
    const url = new URL(value);
    return `${url.protocol}//${url.host}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return value;
  }
}

export function detectSuggestionContext(value) {
  const text = value.trim();
  const ticketMatch = /(?:\/browse\/)?([a-z][a-z0-9]+-\d+)\b/i.exec(text);
  const pullMatch = /https?:\/\/github\.com\/([^/\s]+)\/([^/\s]+)\/pull\/(\d+)/i.exec(text);
  const repositoryMatch = !pullMatch && /https?:\/\/github\.com\/([^/\s]+)\/([^/\s#?]+)/i.exec(text);
  const urlMatch = /https?:\/\/[^\s]+/i.exec(text);
  const projectMatch = /\b([a-z][a-z0-9-]{2,})\s+(?:using|with)\s+stoker\b/i.exec(text)
    ?? /\bstoker\s+(?:for\s+)?([a-z][a-z0-9-]{2,})\b/i.exec(text);
  const rawProject = !ticketMatch && !urlMatch && /^[a-z][a-z0-9-]{2,}$/i.test(text) ? text.toLowerCase() : undefined;
  const subject = !ticketMatch && !urlMatch && /^[\w][\w .&'-]{1,79}$/u.test(text) && text.split(/\s+/).length <= 6 ? text : undefined;
  return {
    ticket: ticketMatch?.[1]?.toUpperCase(),
    pullRequest: pullMatch ? `https://github.com/${pullMatch[1]}/${pullMatch[2]}/pull/${pullMatch[3]}` : undefined,
    repository: repositoryMatch ? `${repositoryMatch[1]}/${repositoryMatch[2]}` : undefined,
    project: projectMatch?.[1]?.toLowerCase() ?? rawProject,
    subject,
    url: !ticketMatch && !pullMatch && urlMatch ? canonicalUrl(urlMatch[0]) : undefined,
  };
}

function resolveTemplate(suggestion, context) {
  if (!suggestion.template) return suggestion.prompt;
  if (suggestion.contexts?.length && !suggestion.contexts.some((key) => context[key])) return suggestion.prompt;
  return suggestion.template.replace(/{{(ticket|pullRequest|repository|project|subject|url)}}/g, (placeholder, key) => context[key] ?? placeholder);
}

function detailFor(suggestion, context) {
  return suggestion.contexts?.map((key) => context[key]).find(Boolean);
}

export function rankPromptSuggestions(catalog, value, limit = 6) {
  const context = detectSuggestionContext(value);
  const terms = value.toLowerCase().match(/[a-z0-9-]+/g) ?? [];
  return catalog
    .map((suggestion, index) => {
      const detail = detailFor(suggestion, context);
      const contextScore = detail ? 100 : 0;
      const keywordScore = terms.reduce((score, term) => score + suggestion.keywords.filter((keyword) => keyword.includes(term) || term.includes(keyword)).length, 0);
      return { label: suggestion.label, prompt: resolveTemplate(suggestion, context), detail, score: contextScore + keywordScore, index };
    })
    .filter(({ score }) => score > 0)
    .sort((left, right) => right.score - left.score || left.index - right.index)
    .slice(0, limit);
}
