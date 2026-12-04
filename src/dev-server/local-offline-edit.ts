import { randomUUID } from "node:crypto";
import type { AgentProvider } from "../agents/agent-provider.js";
import { MockAgentProvider } from "../agents/mock-agent-provider.js";
import type { SiteSourceSnapshot } from "../sites/generation/source-snapshot.js";

export const LOCAL_EDIT_HELP = 'Offline text editing supports: Change the homepage headline to "New headline", or Replace "unique existing text" with "new text". No AI model is called.';
type Patch = { path: string; find: string; replace: string; mode: "unique" };
const unsupported = () => Object.assign(new Error(LOCAL_EDIT_HELP), { code: "LOCAL_EDIT_UNSUPPORTED" });

export function localTextPatches(snapshot: SiteSourceSnapshot, instruction: string): Patch[] {
  const editable = Object.entries(snapshot.files).filter(([path]) => /^src\/.+\.[jt]sx?$/.test(path));
  const text = instruction.trim().replace(/[.!]+$/, "");
  let match = /^(?:please\s+)?change\s+the\s+home\s*page\s+(?:headline|heading|title)\s+to\s+"([^"\n]{1,120})"$/i.exec(text);
  if (match) {
    if (/[<>{}\\]/.test(match[1]!)) throw unsupported();
    const component = /\bfunction Home(?:Page)?\s*\(|\b(?:const|let) Home(?:Page)?\s*=/;
    const home = editable.find(([path]) => /(?:^|\/)(?:Home|Index)(?:Page)?\.[jt]sx$/i.test(path)) ?? editable.find(([, content]) => component.test(content));
    if (!home) throw unsupported();
    const start = Math.max(0, home[1].search(component)), next = home[1].slice(start + 1).search(/\bfunction (?!Home)[A-Z]|\b(?:const|let) (?!Home)[A-Z]\w*\s*=\s*\(/);
    const headings = [...home[1].slice(start, next < 0 ? undefined : start + 1 + next).matchAll(/(<h1\b[^>]*>)([\s\S]*?)(<\/h1>)/g)];
    if (headings.length !== 1 || home[1].split(headings[0]![0]).length !== 2) throw unsupported();
    return [{ path: home[0], find: headings[0]![0], replace: `${headings[0]![1]}${match[1]}${headings[0]![3]}`, mode: "unique" }];
  }
  match = /^(?:please\s+)?replace\s+"([^"\n]{1,200})"\s+with\s+"([^"\n]{0,200})"$/i.exec(text);
  if (match && !/[<>{}\\]/.test(match[2]!)) {
    const holders = editable.filter(([, content]) => content.includes(match[1]!));
    if (holders.reduce((sum, [, content]) => sum + content.split(match[1]!).length - 1, 0) !== 1) throw unsupported();
    return [{ path: holders[0]![0], find: match[1]!, replace: match[2]!, mode: "unique" }];
  }
  throw unsupported();
}

export class LocalOfflineEditor implements AgentProvider {
  readonly id = "local-offline-editor";
  patches: Patch[] = [];
  getCapabilities() { return new MockAgentProvider().getCapabilities(); }
  async createResponse(request: Parameters<AgentProvider["createResponse"]>[0]): ReturnType<AgentProvider["createResponse"]> {
    return { id: randomUUID(), model: request.model, message: { role: "assistant", content: JSON.stringify({ patches: this.patches }) }, toolCalls: [], usage: { inputTokens: 0, outputTokens: 0 }, latencyMs: 0, finishReason: "stop" };
  }
}
