import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

const appDirectory = fileURLToPath(new URL(".", import.meta.url));

export default defineConfig({
  root: appDirectory,
  base: "/",
  server: {
    host: "0.0.0.0",
    port: 5174,
    strictPort: false
  },
  preview: {
    host: "0.0.0.0",
    port: 4174,
    strictPort: false
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        privacy: fileURLToPath(new URL("./privacy.html", import.meta.url)),
        terms: fileURLToPath(new URL("./terms.html", import.meta.url)),
        notFound: fileURLToPath(new URL("./404.html", import.meta.url))
      }
    }
  }
});



