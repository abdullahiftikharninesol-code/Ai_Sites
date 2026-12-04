
export interface HistoryJob {
  id: string; siteId: string; userId: string; operation: "GENERATE" | "EDIT";
  status: string; stage: string; prompt?: string | undefined; attachmentCount?: number; createdAt: Date;
}
export interface HistoryProject {
  id: string; createdAt: Date; updatedAt: Date; originalPrompt?: string | undefined; lastEditPrompt?: string | undefined;
}
export interface HistoryPosition { at: string; id: string }
export interface HistoryRequest { before?: HistoryPosition; limit: number }
export interface PromptHistoryReader {
  page(owner: string, site: string, request: HistoryRequest): Promise<readonly HistoryJob[]>;
  anchors(owner: string, site: string): Promise<{ original?: HistoryJob | undefined; applied?: HistoryJob | undefined }>;
  missing(owner: string, site: string, recovered: readonly string[]): Promise<boolean>;
}
export interface PromptHistoryEntry {
  id: string; operation: "GENERATE" | "EDIT"; status: string; prompt: string;
  attachmentCount?: number; createdAt: string;
}
export interface PromptHistoryPage {
  history: PromptHistoryEntry[]; historyIncomplete: boolean; historyNextCursor?: string; historyUnavailable?: boolean;
}
export const HISTORY_PAGE_SIZE = 30;
export const HISTORY_MAX_PAGE_SIZE = 50;
const invalid = () => Object.assign(new Error("Invalid history pagination"), { code: "INVALID_REQUEST" });
export function historyRequest(owner: string, site: string, cursor?: string, size?: string): HistoryRequest {
  const limit = size === undefined ? HISTORY_PAGE_SIZE : Number(size);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > HISTORY_MAX_PAGE_SIZE || (size !== undefined && !/^\d+$/.test(size))) throw invalid();
  if (!cursor) return { limit };
  if (cursor.length > 2_000 || !/^[A-Za-z0-9_-]+$/.test(cursor)) throw invalid();
  try {
    const value: unknown = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
    if (!Array.isArray(value) || value.length !== 5 || value[0] !== 1 || value[1] !== owner || value[2] !== site ||
      typeof value[3] !== "string" || !Number.isFinite(Date.parse(value[3])) || new Date(value[3]).toISOString() !== value[3] ||
      typeof value[4] !== "string" || !value[4].length || value[4].length > 250) throw invalid();
    return { limit, before: { at: value[3], id: value[4] } };
  } catch { throw invalid(); }
}
export const compareHistory = (a: Pick<HistoryJob, "id" | "createdAt">, b: Pick<HistoryJob, "id" | "createdAt">) =>
  a.createdAt.getTime() - b.createdAt.getTime() || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
export const beforeHistory = (row: HistoryJob, before?: HistoryPosition) => !before || compareHistory(row, { id: before.id, createdAt: new Date(before.at) }) < 0;
const hasPrompt = (row?: HistoryJob) => !!row?.prompt?.trim();

/** Shared mapping for production/development. Missing text is never reconstructed. */
export async function readPromptHistory(reader: PromptHistoryReader | undefined, project: HistoryProject, owner: string, cursor?: string, size?: string): Promise<PromptHistoryPage> {
  const request = historyRequest(owner, project.id, cursor, size);
  if (!reader) return { history: [], historyIncomplete: true, historyUnavailable: true };
  try {
    const anchors = await reader.anchors(owner, project.id);
    for (const anchor of [anchors.original, anchors.applied]) {
      if (anchor && (anchor.siteId !== project.id || anchor.userId !== owner)) throw new Error("Foreign history anchor");
    }
    const fallbacks: HistoryJob[] = [];
    const fallback = (job: HistoryJob | undefined, operation: "GENERATE" | "EDIT", prompt: string | undefined, createdAt: Date) => {
      if (!hasPrompt(job) && prompt?.trim()) fallbacks.push({
        id: job?.id ?? `${project.id}:${operation === "GENERATE" ? "original" : "last-edit"}-prompt`, siteId: project.id, userId: owner,
        operation, status: job?.status ?? "SUCCEEDED", stage: job?.stage ?? "COMPLETED", prompt, createdAt: job?.createdAt ?? createdAt,
        ...(job?.attachmentCount ? { attachmentCount: job.attachmentCount } : {}),
      });
    };
    fallback(anchors.original, "GENERATE", project.originalPrompt, project.createdAt);
    // NO_CHANGES_REQUIRED never updates lastEditPrompt, so it cannot replace this anchor.
    fallback(anchors.applied, "EDIT", project.lastEditPrompt, project.updatedAt);
    const [rows, historyIncomplete] = await Promise.all([
      reader.page(owner, project.id, { ...request, limit: request.limit + 1 }),
      reader.missing(owner, project.id, fallbacks.map(row => row.id)),
    ]);
    const merged = new Map<string, HistoryJob>();
    for (const row of [...rows, ...fallbacks]) {
      if (row.siteId === project.id && row.userId === owner && beforeHistory(row, request.before)) merged.set(row.id, row);
    }
    const ordered = [...merged.values()].sort((a, b) => compareHistory(b, a));
    const page = ordered.slice(0, request.limit);
    const last = page.at(-1);
    return {
      history: page.filter(hasPrompt).reverse().map(row => ({ id: row.id, operation: row.operation, status: row.status, prompt: row.prompt!, createdAt: row.createdAt.toISOString(), ...(row.attachmentCount ? { attachmentCount: row.attachmentCount } : {}) })),
      historyIncomplete,
      ...(ordered.length > request.limit && last ? { historyNextCursor: Buffer.from(JSON.stringify([1, owner, project.id, last.createdAt.toISOString(), last.id])).toString("base64url") } : {}),
    };
  } catch {
    // An unavailable read must not claim history is empty/complete. Retrying the same page is safe.
    return { history: [], historyIncomplete: true, historyUnavailable: true };
  }
}

/** In-memory implementation used by local/mock products; Mongo uses bounded database queries. */
export function arrayHistoryReader(items: () => readonly HistoryJob[]): PromptHistoryReader {
  const owned = (owner: string, site: string) => items().filter(row => row.siteId === site && row.userId === owner);
  return {
    page: (owner, site, request) => Promise.resolve(owned(owner, site).filter(row => beforeHistory(row, request.before)).sort((a, b) => compareHistory(b, a)).slice(0, request.limit)),
    anchors: (owner, site) => {
      const rows = owned(owner, site).sort(compareHistory);
      return Promise.resolve({ original: rows.find(row => row.operation === "GENERATE"), applied: [...rows].reverse().find(row => row.operation === "EDIT" && row.status === "SUCCEEDED" && row.stage !== "NO_CHANGES_REQUIRED") });
    },
    missing: (owner, site, recovered) => Promise.resolve(owned(owner, site).some(row => !hasPrompt(row) && !recovered.includes(row.id))),
  };
}
