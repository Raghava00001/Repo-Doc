import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  // The GitHub Pages demo is served from /<repo>/, set by the deploy workflow.
  base: process.env.VITE_BASE ?? "/",
  plugins: [react()],
  server: {
    port: 5173
  }
});
