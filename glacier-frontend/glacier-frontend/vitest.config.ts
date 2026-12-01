import { defineConfig } from "vitest/config.js";
import react from "@vitejs/plugin-react";
export default defineConfig({ plugins: [react()], test: { environment: "jsdom", testTimeout: 30000 } });
