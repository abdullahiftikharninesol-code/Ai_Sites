import type { Page } from "playwright";

/** Page events may arrive after newPage resolves, or after the caller's deadline. */
export class BrowserQAProbePages {
  private readonly pages = new WeakSet<Page>();
  private pending: Promise<Page> | undefined;
  async open(create: () => Promise<Page>): Promise<Page> {
    const pending = create();
    this.pending = pending;
    try { const page = await pending; this.pages.add(page); return page; }
    finally { if (this.pending === pending) this.pending = undefined; }
  }
  async owns(page: Page): Promise<boolean> {
    // Also handles an event dispatched synchronously by a test/transport while create() returns.
    await Promise.resolve();
    if (this.pages.has(page)) return true;
    const pending = this.pending;
    return pending ? pending.then(probe => probe === page, () => false) : false;
  }
}
