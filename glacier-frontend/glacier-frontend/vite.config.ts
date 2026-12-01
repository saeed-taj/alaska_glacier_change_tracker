import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import cesium from "vite-plugin-cesium";

// Frontend talks to the API via relative /api and /files (proxied to uvicorn in dev).
export default defineConfig({
  plugins: [react(), cesium()],
  server: {
    proxy: {
      "/api": "http://127.0.0.1:8000",
      "/files": "http://127.0.0.1:8000",
    },
  },
});
