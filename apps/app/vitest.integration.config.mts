import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const testDatabaseUrl = process.env.TEST_DATABASE_URL;

if (!testDatabaseUrl) {
  throw new Error("TEST_DATABASE_URL is required for database integration tests.");
}

const appDatabaseUrl = process.env.DATABASE_URL;

if (appDatabaseUrl) {
  const testTarget = new URL(testDatabaseUrl);
  const appTarget = new URL(appDatabaseUrl);
  const normalizeHost = (host: string) => host.replace("-pooler.", ".");

  if (
    normalizeHost(testTarget.hostname) === normalizeHost(appTarget.hostname) &&
    testTarget.pathname === appTarget.pathname
  ) {
    throw new Error("TEST_DATABASE_URL must point to a separate database or branch.");
  }
}

export default defineConfig({
  test: {
    environment: "node",
    env: { DATABASE_URL: testDatabaseUrl },
    include: ["lib/**/*.integration.test.ts"],
    setupFiles: ["./vitest.integration.setup.ts"],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./", import.meta.url)),
    },
  },
});
