import { PlaygroundHttpServer } from "./playground-http-server.js";
import { developmentDraftCatalogEnabled } from "./local-draft-catalog.js";
const useDrafts = developmentDraftCatalogEnabled();
const drafts = useDrafts ? await (await import("./local-draft-server.js")).createLocalDraftServer() : undefined;
const server = drafts ?? new PlaygroundHttpServer();
const url = await server.start();
console.log(`Sites development API: ${url}`);
console.log(`Health: ${url}/api/dev/health`);
console.log(
  useDrafts ? "Mode: 24 local drafts, persistent local project files; editing/publishing capabilities are reported by /api/dev/health. Vercel uses its existing configuration and authorization gates."
    : "Mode: existing MongoDB-backed Sites playground.",
);
if (drafts) {
  // Setting names and provider/model ids only; never credentials. Terminal variables override .env.
  const status = drafts.editingStatus();
  if (status.editMode === "ai") {
    console.log(`AI editing: real AI (${status.agentProvider ?? "provider"}${status.agentModel ? `, ${status.agentModel}` : ""}), selected by SITES_DEV_AGENT_PROVIDER.`);
    console.log(status.billingConfigured
      ? status.billingConnection === "shared-getchatly"
        ? "Credits: signed-in GetChatly account credits (the same database used for GetChatly sign-in). Verified on the first AI request; charged only after a successful save."
        : "Credits: GetChatly credit billing uses the approved isolated local database; every AI request is authorized and charged through it."
      : `Credits: NOT READY - AI requests are refused before any model call. ${status.billingUnavailableReason ?? ""}`);
  } else if (status.editMode === "offline") {
    console.log("AI editing: OFFLINE text editing, explicitly selected by SITES_DEV_AI_EDITING=false (in .env or this terminal; terminal values override .env). Remove it to use the configured AI provider.");
  } else {
    console.warn(`AI editing: UNAVAILABLE - ${status.editUnavailableReason ?? "the configured provider could not be initialized."}`);
  }
}
let closing = false;
const close = async () => {
  if (closing) return;
  closing = true;
  console.log("Stopping playground resources...");
  await server.close();
  process.exitCode = 0;
};
process.once("SIGINT", () => void close());
process.once("SIGTERM", () => void close());
