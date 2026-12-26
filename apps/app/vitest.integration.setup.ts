import { vi } from "vitest";

// Next.js replaces this marker during server builds. Vitest runs in Node.
vi.mock("server-only", () => ({}));
