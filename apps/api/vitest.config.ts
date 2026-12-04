import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    env: {
      NODE_ENV: "test",
      LOG_LEVEL: "silent",
      // Keep tests offline and deterministic regardless of the developer's .env
      GEMINI_API_KEY: "",
      OPENAI_API_KEY: "",
      REDIS_URL: ""
    }
  }
});
