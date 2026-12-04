import { loadConfig } from "../app/config/environment.js";
import { AgentProviderRegistry } from "../agents/registry/agent-provider-registry.js";
import { createAgentProviderRegistry } from "../agents/registry/create-agent-provider-registry.js";
import type { AgentProvider } from "../agents/agent-provider.js";
import { LocalOfflineEditor } from "./local-offline-edit.js";

export type LocalDraftEditMode = "ai" | "offline" | "unavailable";
export type LocalDraftAgentFactory = typeof createAgentProviderRegistry;
/** Why the editor is in its mode; reasons only name settings, never values. */
export type LocalDraftEditSelection =
  | "configured-provider" // SITES_DEV_AGENT_PROVIDER names a real provider (SITES_DEV_AI_EDITING unset or true)
  | "explicit-offline" // SITES_DEV_AI_EDITING=false|offline
  | "provider-not-selected"
  | "provider-not-configured";
export interface LocalDraftEditor {
  mode: LocalDraftEditMode;
  selection: LocalDraftEditSelection;
  agent: AgentProvider;
  registry: AgentProviderRegistry;
  offline: LocalOfflineEditor;
  model?: string;
  unavailableReason?: string;
}

const OFFLINE_VALUES = new Set(["false", "offline", "0", "no"]);
const NOT_REAL_PROVIDERS = ["mock", "mock-agent"];

/**
 * The configured provider is the operator's selection: `SITES_DEV_AGENT_PROVIDER` in the existing
 * Sites .env enables real AI editing on a normal `npm run dev:server`, with no extra flag.
 * An API key alone never selects a provider, and every paid request still passes the existing
 * account and GetChatly credit gates (local-draft-billing). Offline text editing is used only when
 * explicitly selected with SITES_DEV_AI_EDITING=false; it is never a silent fallback.
 */
export function createLocalDraftEditor(env: NodeJS.ProcessEnv, factory: LocalDraftAgentFactory = createAgentProviderRegistry): LocalDraftEditor {
  const offline = new LocalOfflineEditor(), registry = new AgentProviderRegistry();
  registry.register(offline);
  const flag = env.SITES_DEV_AI_EDITING?.trim().toLowerCase();
  if (flag && OFFLINE_VALUES.has(flag)) return { mode: "offline", selection: "explicit-offline", agent: offline, registry, offline };
  const provider = env.SITES_DEV_AGENT_PROVIDER?.trim();
  if (!provider || NOT_REAL_PROVIDERS.includes(provider) || provider === offline.id) {
    return { mode: "unavailable", selection: "provider-not-selected", agent: offline, registry, offline,
      unavailableReason: "Real AI editing has no provider selected. Set SITES_DEV_AGENT_PROVIDER (for example openai) with its existing provider settings in the Sites .env and restart npm run dev:server, or set SITES_DEV_AI_EDITING=false to use offline text editing intentionally." };
  }
  const notConfigured: LocalDraftEditor = { mode: "unavailable", selection: "provider-not-configured", agent: offline, registry, offline,
    unavailableReason: `Real AI editing is selected (SITES_DEV_AGENT_PROVIDER=${/^[a-z0-9-]{1,32}$/.test(provider) ? provider : "unsupported"}) but the provider could not be initialized. Check that provider's existing credential and model settings in the Sites .env (for OpenAI: OPENAI_API_KEY and OPENAI_AGENT_MODEL), then restart npm run dev:server. No offline edit was substituted.` };
  try {
    const providerEnv = { ...env, DEFAULT_AGENT_PROVIDER: provider };
    const configured = factory(loadConfig(providerEnv), providerEnv), agent = configured.get(provider);
    const model = agent.getCapabilities().models[0];
    if (agent.id !== provider || !model) return notConfigured;
    return { mode: "ai", selection: "configured-provider", agent, registry: configured, offline, model };
  } catch {
    // A configuration error keeps the gallery usable, but cannot silently select offline editing.
    // Do not expose SDK/configuration errors that may contain sensitive input.
    return notConfigured;
  }
}
