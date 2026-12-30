import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
    // Generated test coverage report.
    "coverage/**",
    // One-off CommonJS codemod; its fix is already applied in src/.
    "patch_groq.js",
  ]),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "off",
      "@typescript-eslint/no-unused-vars": "off"
    }
  },
  // Server code (business rules, API, jobs) is fully typed: no `any`, and no
  // unused variables. UI components and tests are not enforced yet.
  {
    files: ["src/lib/**/*.ts", "src/modules/**/*.ts", "src/actions/**/*.ts", "src/app/api/**/*.ts", "src/integrations/**/*.ts", "src/trigger/**/*.ts"],
    ignores: ["**/__tests__/**", "**/*.test.ts"],
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }]
    }
  }
]);

export default eslintConfig;
