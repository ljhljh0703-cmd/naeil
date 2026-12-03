import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { loadEnv } from "./src/paths.js";

// 개발 화면도 서버와 같은 .env를 읽어 API 요청을 넘긴다.
export default defineConfig(({ command }) => {
  if (command === "serve") loadEnv();
  const api = `http://127.0.0.1:${process.env.NAEIL_PORT ?? 3700}`;
  return {
    root: "web",
    plugins: [react()],
    build: { outDir: "dist", emptyOutDir: true },
    server: {
      proxy: { "/v1": api, "/health": api },
    },
  };
});
