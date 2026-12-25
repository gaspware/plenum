import { fileURLToPath } from "node:url";

import { defineConfig } from "vitest/config";

export default defineConfig({
  // Tests bring their own database. A project's sandbox, where Plenum is developed, may set this.
  test: { env: { DATABASE_URL: "" } },
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
});
