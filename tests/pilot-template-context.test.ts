import { readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import { describe, expect, it } from "vitest";
import { validateTemplateSource } from "../src/templates/publishing/template-source.js";
import { selectAdaptiveEditContext } from "../src/cli/runtime/adaptive-edit-context.js";
import { selectEditContextFiles } from "../src/cli/runtime/edit-context-selection.js";
import { parseEditRequirements } from "../src/cli/runtime/edit-requirements.js";
import { validateEditScopeCompletion } from "../src/cli/runtime/edit-scope.js";

async function pilotContext(key = "healthcare-brightside-dental") {
  const source = await validateTemplateSource(resolve("template-drafts", key));
  const files = await Promise.all(source.packageFiles.filter(path => /^src\/.+\.(jsx?|tsx?|css)$/.test(path) || path === "index.html")
    .map(async path => ({ path, content: await readFile(join(source.directory, path), "utf8") })));
  return { files, existingPaths: source.packageFiles, maxBytes: 64_000, maxInputTokens: 22_400 };
}

describe("natural-language pilot context", () => {
  it.each([
    "Update the treatment descriptions to sound more friendly.",
    "Change only the Check-up and exam treatment summary to A gentle comprehensive check-up tailored to your smile. Preserve prices, other treatments and the original design.",
  ])("selects complete relevant source without an internal filename: %s", async instruction => {
    const selected = selectAdaptiveEditContext({ ...await pilotContext(), instruction });
    expect(selected.files.find(file => file.path === "src/data/treatments.js")).toMatchObject({ full: true });
    expect(selected.files.map(file => file.path)).not.toContain("src/components/BookingForm.jsx");
    expect(selected.files.map(file => file.path)).not.toContain("src/pages/HomePage.jsx");
    expect(selected.estimatedTokens).toBeLessThanOrEqual(22_400);
    expect(Buffer.byteLength(selected.repositoryMap + selected.files.map(file => file.content).join("\n"))).toBeLessThan(64_000);
  });
  it("keeps every requested content group and required local data dependency", async () => {
    const selected = selectAdaptiveEditContext({ ...await pilotContext(), instruction: "Update the treatment descriptions and the team biographies to sound more friendly." });
    expect(selected.files.map(file => file.path)).toEqual(expect.arrayContaining(["src/data/treatments.js", "src/data/team.js", "src/data/images.js"]));
    expect(selected.files.find(file => file.path === "src/data/team.js")?.content).toContain("bio:");
    expect(selected.estimatedTokens).toBeLessThanOrEqual(22_400);
  });
  it("preserves explicit file-only selection", async () => {
    const selected = selectAdaptiveEditContext({ ...await pilotContext(), instruction: "In src/data/treatments.js, change only the Check-up and exam summary to Phase3D preventive assessment." });
    expect(selected.files.map(file => file.path)).toEqual(["src/data/treatments.js"]);
  });
  it("returns an actionable limitation at a low token budget without slicing required data", async () => {
    const input = await pilotContext();
    expect(() => selectAdaptiveEditContext({ ...input, instruction: "Update the treatment descriptions to sound more friendly.", maxInputTokens: 1_000 }))
      .toThrow(/budget 3000 bytes.*one named section.*No AI request was sent/);
  });
  it("uses module ownership rather than a template-specific vocabulary, retaining shared data", () => {
    const files = [
      { path: "src/catalog/programs.ts", content: 'import {rules} from "../shared/rules"; export const programs = [{summary:"Learn together", rules}];' },
      { path: "src/team/mentors.ts", content: 'export const mentors = [{bio:"Patient teaching"}];' },
      { path: "src/shared/rules.ts", content: 'export const rules = ["Kindness"];' },
      { path: "src/unrelated.ts", content: 'export const noise = "' + "unrelated ".repeat(5_000) + '";' },
    ];
    const selected = selectAdaptiveEditContext({ files, instruction: "Update program and mentor descriptions to sound friendlier.", maxBytes: 16_000, maxFiles: 1 });
    expect(selected.files.map(file => file.path)).toEqual(["src/catalog/programs.ts", "src/shared/rules.ts", "src/team/mentors.ts"]);
    const largeDependency = files.map(file => file.path === "src/shared/rules.ts" ? { ...file, content: 'export const rules = ["' + "x".repeat(20_000) + '"];' } : file);
    expect(() => selectAdaptiveEditContext({ files: largeDependency, instruction: "Update program descriptions to sound friendlier.", maxBytes: 16_000 })).toThrow(/REQUIRED_SOURCE_EXCEEDS_CONTEXT_LIMIT/);
  });
  it("does not drop an extra operation or an unresolved coordinated subject", async () => {
    const { files } = await pilotContext();
    for (const instruction of ["Update treatment descriptions and add a new booking section.", "Update treatment and welcome descriptions.", "Update treatment, team, and booking descriptions.", "Update treatment as well as team descriptions."]) {
      const selection = selectEditContextFiles(instruction, files);
      expect(selection.selected.some(file => file.path === "src/data/booking.js" || file.path === "src/pages/HomePage.jsx")).toBe(true);
    }
  });
  it("does not mistake a presentation component for the copy owner in Maison", async () => {
    const selected = selectAdaptiveEditContext({ ...await pilotContext("restaurant-maison"), instruction: "Change only the Oyster course description to A seasonal oyster prepared for the tasting menu. Preserve all other menu items and prices." });
    expect(selected.files.find(file => file.path === "src/data/menu.js")?.content).toContain("Opened to order");
  });
});

describe("pilot preservation clauses", () => {
  it("verifies a palette replacement against the new color, while requiring every independently requested color", () => {
    const scope = parseEditRequirements("Change the accent color from #c8a96a to #d2b678.").scope!;
    expect(scope.colors).toEqual(["#d2b678"]);
    const before = new Map([["src/styles/tokens.css", ":root{--accent:#c8a96a}"]]);
    const after = new Map([["src/styles/tokens.css", ":root{--accent:#d2b678}"]]);
    expect(() => validateEditScopeCompletion(scope, before, after)).not.toThrow();
    expect(() => validateEditScopeCompletion(scope, before, before)).toThrow();
    expect(parseEditRequirements("Change the palette to #c8a96a and #d2b678.").scope!.colors).toEqual(["#c8a96a", "#d2b678"]);
  });
  it.each(["restaurant-maison", "healthcare-brightside-dental"])("keeps a %s rename inside the standard source budget without selecting preserved CSS", async key => {
    const directory = resolve("template-drafts", key), source = await validateTemplateSource(directory);
    const files = await Promise.all(source.packageFiles.filter(path => /^src\/.+\.(jsx?|tsx?|css)$/.test(path) || path === "index.html").map(async path => ({ path, content: await readFile(join(directory, path), "utf8") })));
    const name = key.startsWith("restaurant") ? "Maison Sorrel" : "Brightside Dental";
    const instruction = `Rename "${name}" to "PhaseThree Company" throughout the website. Update the header wordmark and homepage identity. Preserve the template typography, routes, layout and all contact details.`;
    expect(selectEditContextFiles(instruction, files).styleIntent).toBe(false);
    let selected;
    try { selected = selectAdaptiveEditContext({ files, instruction, existingPaths: source.packageFiles, maxBytes: 64_000, maxInputTokens: 22_400 }); }
    catch (error) { console.info(key, (error as { metadata?: unknown }).metadata, selectEditContextFiles(instruction, files).selected.map(file => [file.path, Buffer.byteLength(file.content)])); throw error; }
    expect(selected.styleIntent).toBe(false);
    expect(selected.files.some(file => file.path.endsWith(".css"))).toBe(false);
  });
  it("still selects stylesheet context when a color change is actually requested", () => {
    const files = [{ path: "src/App.jsx", content: "export default function App(){return <main/>}" }, { path: "src/styles/tokens.css", content: ":root { --accent: #c8a96a; }" }];
    expect(selectEditContextFiles("Change the accent color to #2563eb. Preserve the fonts and layout.", files).styleIntent).toBe(true);
  });
  it.each(["restaurant-maison", "healthcare-brightside-dental"])("assembles the other representative %s edit contexts within the standard budget", async key => {
    const directory = resolve("template-drafts", key), source = await validateTemplateSource(directory);
    const files = await Promise.all(source.packageFiles.filter(path => /^src\/.+\.(jsx?|tsx?|css)$/.test(path) || path === "index.html").map(async path => ({ path, content: await readFile(join(directory, path), "utf8") })));
    const restaurant = key.startsWith("restaurant");
    const instructions = [
      `Change only the ${restaurant ? "champagne" : "coral CTA"} accent color from ${restaurant ? "#c8a96a" : "#bf4526"} to ${restaurant ? "#d2b678" : "#a53b20"} in src/styles/tokens.css. Preserve typography and the existing design.`,
      "Replace the homepage hero image with the attached licensed local image at /assets/user/fixture.webp, including its responsive narrow image. Preserve all other images, fonts and components.",
      "Add a new homepage section named Phase3C community note with the text Locally rooted and thoughtfully designed. Insert it after the hero. Preserve all existing sections, routing, components, fonts and assets.",
      restaurant ? "Change only the Oyster course description to A seasonal oyster prepared for the Phase3C tasting menu. Preserve all other menu items, prices, components and design." : "In src/data/treatments.js, change only the Check-up and exam summary to Phase3C preventive assessment. Preserve prices, other treatments and the original design.",
    ];
    for (const instruction of instructions) {
      try { expect(selectAdaptiveEditContext({ files, instruction, existingPaths: source.packageFiles, maxBytes: 64_000, maxInputTokens: 22_400 }).files.length).toBeGreaterThan(0); }
      catch (error) { console.info(instruction, (error as { metadata?: unknown }).metadata); throw error; }
    }
  });
});
