import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: { port: 5190, strictPort: true },
  optimizeDeps: { exclude: ["@zama-fhe/relayer-sdk"] },
  build: { target: "es2022" },
});
