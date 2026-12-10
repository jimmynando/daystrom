import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**"],
    // real tests arrive with the STAPI client (PLAN.md step 2)
    passWithNoTests: true,
  },
});
