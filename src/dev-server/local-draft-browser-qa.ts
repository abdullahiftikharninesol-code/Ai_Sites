import { BrowserQARunner, type BrowserQARunRequest } from "../browser-qa/browser-qa-runner.js";
import { persistBrowserQAReport } from "../browser-qa/browser-qa-persistence.js";
import type { ArtifactStore } from "../persistence/artifact-store.js";
import type { SiteId, VersionId } from "../shared/types.js";

/** Same checks and failure decisions; bounded local-workstation timing and durable failure evidence. */
export class LocalDraftBrowserQA extends BrowserQARunner {
  constructor(private readonly localArtifacts: ArtifactStore) { super({ artifacts: localArtifacts }); }
  override async run(input: BrowserQARunRequest) {
    const report = await super.run({ ...input, policy: { ...input.policy, reducedMotion: true, fullPageScreenshots: false,
      perPageTimeoutMs: Math.max(60_000, input.policy?.perPageTimeoutMs ?? 0), totalTimeoutMs: Math.max(300_000, input.policy?.totalTimeoutMs ?? 0) } });
    if (input.target.projectId && input.target.siteVersionId) await persistBrowserQAReport(this.localArtifacts, input.target.projectId as SiteId, input.target.siteVersionId as VersionId, report);
    return report;
  }
}
