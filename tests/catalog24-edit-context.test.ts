/**
 * Deterministic, offline edit-context selection for natural-language requests on
 * the approved catalog. No AI call: this exercises the same selector the runtime
 * uses, with the default edit budget observed in the Brightside refusal
 * (maxContextBytes 64 KB, 20,636 source tokens -> 61,908-byte budget).
 */
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { selectAdaptiveEditContext, type AdaptiveEditContext } from "../src/cli/runtime/adaptive-edit-context.js";
import { isEditableSiteEditPath } from "../src/cli/runtime/site-coder-file-bundle.js";

const catalogRoot = resolve("template-drafts/catalog-24");
const BUDGET = { maxBytes: 64_000, maxInputTokens: 20_636 } as const;
const budgetBytes = Math.min(BUDGET.maxBytes, BUDGET.maxInputTokens * 3);

async function sourceFiles(key: string) {
  const directory = join(catalogRoot, key);
  const files: { path: string; content: string }[] = [];
  const walk = async (current: string) => {
    for (const entry of await readdir(current, { withFileTypes: true })) {
      const absolute = join(current, entry.name), path = relative(directory, absolute).replaceAll("\\", "/");
      if (entry.isDirectory()) { if (!["node_modules", "public"].includes(entry.name)) await walk(absolute); continue; }
      if (path === "index.html" || (path.startsWith("src/") && isEditableSiteEditPath(path))) files.push({ path, content: await readFile(absolute, "utf8") });
    }
  };
  await walk(directory);
  return files;
}
const select = async (key: string, instruction: string, budget: { maxBytes: number; maxInputTokens: number } = BUDGET) =>
  selectAdaptiveEditContext({ files: await sourceFiles(key), instruction, ...budget });
const supplied = (context: AdaptiveEditContext, path: string) => context.files.find(file => file.path === path);
const sourceBytes = (context: AdaptiveEditContext) => context.files.reduce((bytes, file) => bytes + Buffer.byteLength(file.content), 0);

const NATURAL = [
  "Change the homepage headline.",
  "Change the homepage headline to \"Gentle care for every smile\".",
  "Update the hero heading on the home page to say Welcome.",
  "Make the main headline shorter.",
  "Change the phone number in the footer to 555-0100.",
];

describe("natural-language edit context on Brightside Dental", () => {
  it("assembles a hero-heading request without a filename, supplying the home page that renders the H1", async () => {
    const context = await select("healthcare-brightside-dental", "Update the hero heading on the home page to say Welcome.");
    expect(supplied(context, "src/pages/HomePage.jsx")?.content).toContain("home-hero__title");
    // Modules the hero section renders from are mandatory; only unrelated sections' modules are omitted.
    // (View components such as Picture/Icon are, as before, map-only unless named.)
    for (const path of ["src/data/site.js", "src/data/images.js"])
      expect(context.relevantPaths, path).toContain(path);
    // Omission stops as soon as the context fits: here only the team data used by another section.
    expect(context.omittedPaths).toEqual(["src/data/team.js"]);
    for (const path of context.omittedPaths!) {
      expect(supplied(context, path), path).toBeUndefined();
      expect(context.relevantPaths).not.toContain(path);
      expect(context.repositoryMap).toContain(path.split("/").at(-1)!.replace(/\.[jt]sx?$/, ""));
    }
    expect(sourceBytes(context)).toBeLessThanOrEqual(budgetBytes);
  });

  it("keeps the data module that holds the requested contact detail", async () => {
    const context = await select("healthcare-brightside-dental", "Change the phone number in the footer to 555-0100.");
    expect(supplied(context, "src/data/site.js")?.content).toMatch(/phone:/);
    expect(context.omittedPaths?.length).toBeGreaterThan(0);
    expect(sourceBytes(context)).toBeLessThanOrEqual(budgetBytes);
  });

  it("assembles the plain end-to-end headline request at the runtime budget", async () => {
    const context = await select("healthcare-brightside-dental", 'Change the homepage headline to "Phase 4A headline check". Keep everything else the same.', { maxBytes: 64_000, maxInputTokens: 20_654 });
    expect(supplied(context, "src/pages/HomePage.jsx")?.content).toContain("home-hero__title");
  });

  it("assembles the quoted-headline request that Phase 4A saw refused", async () => {
    const context = await select("healthcare-brightside-dental",
      'Change only the homepage headline "Brightside Dental" to "Phase 4A headline check". Preserve fonts, colors, layout, images, routes and every other section.');
    expect(supplied(context, "src/pages/HomePage.jsx")).toBeDefined();
    expect(sourceBytes(context)).toBeLessThanOrEqual(budgetBytes);
  });
});

describe("unchanged guards", () => {
  it("does not prune a second explicitly named target to satisfy the context budget", () => {
    const files = [
      { path: "src/data/home.ts", content: 'export const headline = "' + "Home headline words ".repeat(160) + '";' },
      { path: "src/data/labels.ts", content: 'export const labels = "' + "Label descriptions ".repeat(160) + '";' },
    ];
    const instruction = "Change the homepage headline in src/data/home.ts and the labels in src/data/labels.ts.";
    expect(() => selectAdaptiveEditContext({ files, instruction, maxBytes: 6_000 }))
      .toThrow(/CONTEXT.*LIMIT/);
    expect(selectAdaptiveEditContext({ files, instruction, maxBytes: 16_000 }).relevantPaths)
      .toEqual(expect.arrayContaining(files.map(file => file.path)));
  });

  it("never prunes functional or broad edits: an oversized functional request is still refused", async () => {
    await expect(select("healthcare-brightside-dental", "Make every button and link on the whole website functional.", { maxBytes: 64_000, maxInputTokens: 4_000 }))
      .rejects.toMatchObject({ metadata: { validationCheck: "edit.context" } });
  });

  it("never prunes a rename: every file containing the old literal stays in context", async () => {
    const files = await sourceFiles("restaurant-maison");
    const context = selectAdaptiveEditContext({ files, instruction: 'Rename "Maison Sorrel" to "Harbor Table" throughout the website.', ...BUDGET });
    const holders = files.filter(file => file.content.toLowerCase().includes("maison sorrel")).map(file => file.path);
    expect(context.relevantPaths).toEqual(expect.arrayContaining(holders));
    expect(context.omittedPaths).toBeUndefined();
  });

  it("still refuses when even the requested root cannot fit the budget", async () => {
    await expect(select("healthcare-brightside-dental", "Update the hero heading on the home page to say Welcome.", { maxBytes: 64_000, maxInputTokens: 1_500 }))
      .rejects.toMatchObject({ metadata: { validationCheck: "edit.context" } });
  });
});

describe("all 24 templates, representative natural requests", () => {
  it("fits every request within budget and only omits context where the strict selection could not fit", async () => {
    const lineup = (JSON.parse(await readFile(join(catalogRoot, "catalog.json"), "utf8")) as { templates: { key: string }[] }).templates;
    const omittedCases: string[] = [];
    for (const { key } of lineup) for (const instruction of NATURAL) {
      const context = await select(key, instruction);
      expect(sourceBytes(context), `${key}: ${instruction}`).toBeLessThanOrEqual(budgetBytes);
      for (const path of context.omittedPaths ?? []) expect(supplied(context, path)).toBeUndefined();
      if (context.omittedPaths) omittedCases.push(`${key}: ${instruction}`);
    }
    // Before this change these two requests were refused (REQUIRED_SOURCE_EXCEEDS_CONTEXT_LIMIT);
    // every other request keeps its original, unpruned selection.
    expect(omittedCases).toEqual([
      "healthcare-brightside-dental: Update the hero heading on the home page to say Welcome.",
      "healthcare-brightside-dental: Change the phone number in the footer to 555-0100.",
    ]);
  });
});
