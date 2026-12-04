import {
  containsRenameLiteral,
  isEditableRequirementPath,
  parseEditRequirements,
  suppliedEditRequirementContext,
  type EditRequirementContext,
  type EditRequirementName,
  type EditRequirements,
} from "./edit-requirements.js";

export interface EditContextFile {
  readonly path: string;
  readonly content: string;
}

export interface EditContextSelection {
  readonly selected: readonly EditContextFile[];
  readonly excluded: readonly string[];
  /** Why these files: useful in the context accounting log. */
  readonly reason: "matched" | "style" | "fallback";
  readonly styleIntent: boolean;
}

export interface EditRepairContextSelection {
  readonly files: readonly EditContextFile[];
  readonly text: string;
  readonly requirementContext: EditRequirementContext;
}

/** The Sites-owned baseline stylesheet: large, and only worth sending for style work. */
export const BASELINE_STYLESHEET = "src/styles.css";

/** Whole-app behavior requests cannot fit safely into a few exact-text patches. */
export function isBroadFunctionalEdit(instruction: string): boolean {
  // Preservation is a constraint, not permission to rewrite the application.
  // Keep functional intent and its scope in the same clause; otherwise a hero
  // edit plus "preserve all functionality" incorrectly selects a file bundle.
  const clauses = instruction.split(/[.;\n]+|\b(?:and|but|while)\s+(?=(?:please\s+)?(?:keep|preserve|retain|maintain|leave|make|implement|enable|fix|add|ensure|do not|don't)\b)/i);
  return clauses.some((clause) => {
    const requested = clause.replace(/\b(?:keep|preserve|retain|maintain|leave|without (?:changing|altering|breaking))\b.*$/i, "");
    return !/\b(?:do not|don't|must not|should not|never)\b/i.test(requested) &&
      /\b(functional(?:ity)?|working|interactive|clickable|work)\b/i.test(requested) &&
      /\b(all|whole|entire|every|pages?|screens?|buttons?|links?|navigation|features?|site|website|dashboard|app)\b/i.test(requested);
  });
}

/** "Preserve the styling" is not permission to rewrite a stylesheet. */
export function broadFunctionalEditChangesStyle(instruction: string): boolean {
  return parseEditRequirements(instruction).style || /\b(redesign|restyle|retheme|change (?:the )?(?:style|styling|theme|colors?|colours?|palette)|update (?:the )?(?:style|styling|theme|colors?|colours?|palette))\b/i.test(instruction);
}

const STYLE_INTENT =
  /\b(colou?rs?|theme|dark|light|palette|visual|visuals|font|fonts|typograph\w*|spacing|style|styles|styling|css|background|accent|uppercase|lowercase|capitali[sz]\w*|bold|italic|round\w*|shadow|border|margin|padding|size|sizes|larger|smaller|contrast)\b/i;

const NAMED_COLOUR =
  /\b(?:red|orange|yellow|green|teal|cyan|turquoise|blue|navy|indigo|purple|violet|lilac|lavender|pink|magenta|maroon|burgundy|brown|beige|cream|ivory|black|white|gr[ae]y|gold|golden|silver|charcoal)\b|(?:^|\s)#[\da-f]{3,8}\b/i;

/** Colour/palette requests (named, hex or generic) need the stylesheet's design tokens. Quoted copy is ignored. */
export function isColourEdit(actionable: string): boolean {
  const unquoted = actionable.replace(/["“][^"”]*["”]/g, "");
  return NAMED_COLOUR.test(unquoted) || /\b(?:colou?rs?|palette|accent|theme)\b/i.test(unquoted);
}

/**
 * The verbatim `:root` rule blocks of a stylesheet too large to send whole: they
 * hold the design tokens a colour or theme edit must change, and every byte is
 * copied from the file so a patch written against them still matches exactly.
 */
export function designTokenExcerpt(css: string, maxChars = 4_000): string | undefined {
  const blocks = [...css.matchAll(/:root\s*\{[^{}]*\}/g)].map((match) => match[0]);
  const excerpt = blocks.reduce(
    (text, block) => (text.length + block.length + 2 <= maxChars ? (text ? `${text}\n\n${block}` : block) : text),
    "",
  );
  return excerpt || undefined;
}

export function patchableStyleExcerpt(file: EditContextFile): string {
  return `--- ${file.path}\nEXACT PATCHABLE EXCERPT (verbatim source below; patch this real file; labels/line numbers are not source; no full-file rewrite):\n${file.content}`;
}

/**
 * Selects only the candidate source needed to repair deterministic requirement
 * failures. This deliberately bypasses normal relevance ranking: style gets
 * current style tokens/source, while rename gets only files that still contain
 * the old literal (case-insensitively).
 */
export function selectEditRepairContext(
  requirements: EditRequirements,
  missingRequirements: readonly EditRequirementName[],
  candidate: ReadonlyMap<string, string>,
  initialContext: EditRequirementContext,
  options: { readonly maxFileBytes?: number } = {},
): EditRepairContextSelection {
  const maxFileBytes = options.maxFileBytes ?? 16_000;
  const selected = new Map<string, EditContextFile>();
  const add = (path: string, content: string) => {
    if (isEditableRequirementPath(path) && !selected.has(path)) selected.set(path, { path, content });
  };

  if (missingRequirements.includes("rename") && requirements.rename) {
    for (const [path, content] of candidate)
      if (isEditableRequirementPath(path) && containsRenameLiteral(content, requirements.rename.oldLiteral))
        add(path, content);
  }

  if (missingRequirements.includes("style")) {
    const supplied = initialContext.stylePaths.filter((path) => candidate.has(path));
    const fallback = [...candidate.keys()].filter((path) => path.endsWith(".css"));
    const paths = supplied.some((path) => path.endsWith(".css"))
      ? supplied.filter((path) => path.endsWith(".css"))
      : supplied.length ? supplied : fallback;
    for (const path of paths.slice(0, 3)) {
      const content = candidate.get(path)!;
      const excerpt = Buffer.byteLength(content) > maxFileBytes && path.endsWith(".css")
        ? designTokenExcerpt(content)
        : undefined;
      add(path, excerpt ?? content);
    }
  }

  if (missingRequirements.includes("behavior") || missingRequirements.includes("content")) {
    // The components that render the targeted list/UI, current candidate text, whole
    // files only: behavior wiring cannot be patched safely from a partial excerpt.
    const supplied = (initialContext.behaviorPaths ?? []).filter((path) => candidate.has(path));
    const fallback = [...candidate.keys()].filter((path) => /(?:^|\/)App\.[jt]sx$/.test(path));
    for (const path of (supplied.length ? supplied : fallback).slice(0, 3)) {
      const content = candidate.get(path)!;
      if (Buffer.byteLength(content) <= maxFileBytes * 2) add(path, content);
    }
  }

  const files = Object.freeze([...selected.values()].sort((left, right) => left.path.localeCompare(right.path)));
  const missing = new Set(missingRequirements);
  const repairRequirements: EditRequirements = {
    ...(missing.has("rename") && requirements.rename ? { rename: requirements.rename } : {}),
    style: missing.has("style"),
    ...(missing.has("behavior") && requirements.behaviors?.length ? { behaviors: requirements.behaviors } : {}),
    ...(missing.has("content") && requirements.visibleFields?.length ? { visibleFields: requirements.visibleFields } : {}),
  };
  const requirementContext = suppliedEditRequirementContext(repairRequirements, files);
  const text = files.map((file) =>
    missing.has("style") && requirementContext.stylePaths.includes(file.path)
      ? patchableStyleExcerpt(file)
      : `--- ${file.path}\n${file.content}`,
  ).join("\n\n");
  return { files, text, requirementContext };
}

const STOPWORDS = new Set([
  "the", "and", "for", "with", "that", "this", "from", "into", "make", "change", "update",
  "please", "can", "you", "add", "set", "use", "all", "our", "its", "it's", "was", "are",
  "should", "would", "want", "need", "new", "old", "text", "page", "site", "website", "instead",
  "more", "less", "but", "not", "put", "give", "look", "feel", "some", "any", "every", "each",
]);

/** Quoted phrases carry intent directly ("Ember & Grain" -> "Abdullah's Cafe"). */
function phrasesFrom(instruction: string): string[] {
  return [...instruction.matchAll(/["'“”‘’]([^"'“”‘’]{2,60})["'“”‘’]/g)]
    .map(([, phrase]) => phrase!.trim())
    .filter(Boolean);
}

function termsFrom(instruction: string): string[] {
  return [
    ...new Set(
      instruction
        .toLowerCase()
        .split(/[^a-z0-9'&]+/)
        .map((word) => word.replace(/^'+|'+$/g, ""))
        .filter((word) => word.length >= 3 && !STOPWORDS.has(word)),
    ),
  ];
}

function occurrences(haystack: string, needle: string): number {
  if (!needle) return 0;
  let count = 0;
  let index = haystack.indexOf(needle);
  while (index >= 0) {
    count += 1;
    index = haystack.indexOf(needle, index + needle.length);
  }
  return count;
}

/** Copy-only requests name their subject before the copy field. Match module
 * names, rather than treating the replacement prose as source-search terms.
 * Unresolved subjects or additional operations retain the general selection.
 * This selects roots only: adaptive selection still follows their dependencies.
 */
function copySubjectFiles(instruction: string, files: readonly EditContextFile[]): readonly EditContextFile[] | undefined {
  const field = "(?:descriptions?|summar(?:y|ies)|biograph(?:y|ies)|copy|text|headlines?|headings?|titles?|paragraphs?)";
  const request = new RegExp(`^\\s*(?:please\\s+)?(?:update|rewrite|change|set)\\s+([^.!?;\\n]+?\\b${field})(?:\\s+(?:to|with)\\s+([^.!?;\\n]+))?\\s*$`, "i")
    .exec(instruction.replace(/(?:[.!?]\s*)+$/, ""));
  if (!request || /\b(?:update|rewrite|change|set|replace|add|remove|implement|make|adjust)\b/i.test(request[1]! + " " + (request[2] ?? "")) ||
    /\b(?:and|also|plus|then|but)\b/i.test(request[2] ?? "")) return undefined;
  // Complex coordination is deliberately left to general selection; do not
  // accidentally interpret only the last noun in a list as the whole request.
  if (/[,]|\b(?:or|also|plus|then|but|as well as)\b/i.test(request[1]!) ||
    [...request[1]!.matchAll(/\band\b/gi)].length > [...request[1]!.matchAll(new RegExp(`\\b${field}\\b`, "gi"))].length) return undefined;
  const subjects = [...request[1]!.matchAll(new RegExp(`\\b([\\w-]+)\\s+${field}\\b`, "gi"))].map(match => match[1]!);
  // "product and service descriptions" names both subjects. A compound item
  // name such as "Check-up and exam treatment summary" still names treatment.
  for (const match of request[1]!.matchAll(new RegExp(`\\b([\\w-]+)\\s+and\\s+(?:the\\s+)?[\\w-]+\\s+${field}\\b`, "gi")))
    if (!new RegExp(`^${field}$`, "i").test(match[1]!)) subjects.push(match[1]!);
  if (!subjects.length || subjects.some(subject => STOPWORDS.has(subject.toLowerCase()))) return undefined;
  const groups = subjects.map(subject => {
    const stem = subject.toLowerCase().replace(/ies$/, "y").replace(/s$/, "");
    return files.filter(file => /\.[jt]sx?$/.test(file.path) && file.path.split("/").at(-1)!.replace(/\.[^.]+$/, "").toLowerCase().includes(stem));
  });
  // A component name alone does not identify the owner of its copy: it may
  // receive data from an unrelatedly named parent (e.g. a course/menu view).
  // Narrow only when each subject also has a matching exported data module.
  const ownsData = (file: EditContextFile) => /\.[jt]s$/.test(file.path) && /\bexport\s+(?:const|let)\s+[\w$]+\s*=\s*(?:\[|\{)/.test(file.content);
  return groups.every(group => group.some(ownsData)) ? [...new Set(groups.flat())] : undefined;
}

/**
 * Picks the editable files a targeted edit plausibly needs, by inspecting the
 * instruction against the actual source. Deterministic on purpose: no model call
 * decides what the model gets to see. When nothing scores, the whole editable
 * application set is sent rather than risking an edit that cannot be performed.
 */
export function selectEditContextFiles(
  instruction: string,
  files: readonly EditContextFile[],
  options: { readonly entryPath?: string; readonly maxFiles?: number; readonly includeAllEditable?: boolean } = {},
): EditContextSelection {
  const entryPath = options.entryPath ?? "src/App.tsx";
  const maxFiles = options.maxFiles ?? 8;
  // Preservation clauses describe protected design, not requested stylesheet edits.
  // Use the same actionable-clause rule as parseEditRequirements.
  const actionable = instruction.replace(/\b(?:keep|preserve|retain|without changing)\b[^.!?;\n]*/gi, "");
  // A colour named outright ("use deep green", "#166534") is style intent too;
  // quoted replacement copy is not ("change the title to "Green energy"").
  const styleIntent = (STYLE_INTENT.test(actionable) || isColourEdit(actionable)) &&
    (!options.includeAllEditable || broadFunctionalEditChangesStyle(instruction));
  const phrases = phrasesFrom(actionable);
  const terms = termsFrom(actionable.replace(/\b(?:src|public)\/[\w./-]+/g, ""));
  const requirements = parseEditRequirements(instruction);
  const rename = requirements.rename;
  const scope = requirements.scope;
  const copyRoots = !styleIntent && !rename && !options.includeAllEditable &&
    !scope?.functional && !scope?.navigation && !scope?.contact && !scope?.brand
    ? copySubjectFiles(actionable, files) : undefined;

  // The Sites baseline stylesheet names nearly every UI concept (.button, .hero,
  // .card), so term matching always drags it in — at several thousand tokens.
  // It earns its place only on explicit style intent; otherwise the compact
  // design-system summary tells the model what the tokens are.
  const candidates = files.filter((file) => file.path !== BASELINE_STYLESHEET);
  const explicitStyles = styleIntent ? files.filter(file => file.path.endsWith(".css") && actionable.includes(file.path)) : [];

  const scored = candidates.map((file) => {
    if (file.path.endsWith(".css") && (!styleIntent && !(rename && containsRenameLiteral(file.content, rename.oldLiteral)) ||
      explicitStyles.length > 0 && !explicitStyles.includes(file))) return { file, score: 0 };
    const haystack = file.content.toLowerCase();
    let score = 0;
    for (const phrase of phrases) score += occurrences(haystack, phrase.toLowerCase()) * 10;
    for (const term of terms) {
      score += Math.min(occurrences(haystack, term), 4);
      if (file.path.toLowerCase().includes(term)) score += 3;
    }
    return { file, score };
  });

  const matched = scored.filter((entry) => entry.score > 0);
  const isStylesheet = (path: string) => path.endsWith(".css");
  const keep = new Map<string, EditContextFile>();
  const add = (file?: EditContextFile) => {
    if (file && isEditableRequirementPath(file.path) && !keep.has(file.path)) keep.set(file.path, file);
  };

  const reason: EditContextSelection["reason"] =
    matched.length > 0 ? "matched" : styleIntent ? "style" : "fallback";

  if (copyRoots) {
    // Keep every resolved subject, including multi-file requests. Budget checks
    // must reject an oversized request rather than silently omit one subject.
    for (const file of copyRoots) add(file);
  } else if (options.includeAllEditable) {
    for (const file of candidates) add(file);
  } else if (matched.length > 0) {
    for (const entry of [...matched].sort((a, b) => b.score - a.score).slice(0, maxFiles))
      add(entry.file);
  } else if (!styleIntent) {
    // Nothing matched and no style signal: send the editable set rather than guess.
    for (const file of candidates) add(file);
  }

  // The entry component orients any edit and is cheap.
  add(files.find((file) => file.path === entryPath));

  // Style work needs the stylesheets, including the Sites baseline that holds the tokens.
  if (styleIntent) for (const file of explicitStyles.length ? explicitStyles : files) if (isStylesheet(file.path)) add(file);

  // Explicit literal rename coverage (including casing variants) may exceed the ranked-file limit.
  if (rename) for (const file of files)
    if (isEditableRequirementPath(file.path) && containsRenameLiteral(file.content, rename.oldLiteral)) add(file);

  const selected = files.filter((file) => keep.has(file.path));
  return {
    selected,
    excluded: files.filter((file) => !keep.has(file.path)).map((file) => file.path),
    reason,
    styleIntent,
  };
}
