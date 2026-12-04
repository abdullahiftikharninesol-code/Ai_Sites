import eslint from "@eslint/js";
import tseslint from "typescript-eslint";

export default tseslint.config(
  {
    ignores: [
      "dist/**",
      "node_modules/**",
      "tests/fixtures/**",
      ".sites-runtime/**",
      "web/dist/**",
      "eslint.config.js",
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommendedTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: { "@typescript-eslint/consistent-type-imports": "error" },
  },
  {
    files: ["tests/**/*.ts"],
    rules: { "@typescript-eslint/require-await": "off" },
  },
  {
    ...tseslint.configs.disableTypeChecked,
    files: ["scripts/corporate-business-v2-publication.mjs", "scripts/prepare-exact-template-finalization.mjs", "scripts/run-functional-reliability-tests.mjs", "scripts/run-complex-generation-release.mjs"],
  },
  {
    files: [
      "src/agents/mock-agent-provider.ts",
      "src/execution/mock-execution-provider.ts",
      "src/persistence/in-memory-repositories.ts",
      "src/dev-server/local-project-store.ts",
      "src/dev-server/local-draft-catalog.ts",
      "src/dev-server/local-offline-edit.ts",
      "src/publishing/in-memory-publishing-repositories.ts",
      "src/planning/planning.ts",
    ],
    rules: { "@typescript-eslint/require-await": "off" },
  },
);
