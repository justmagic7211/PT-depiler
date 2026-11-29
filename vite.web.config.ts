import { fileURLToPath } from "node:url";
import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vite";
import vuetify from "vite-plugin-vuetify";

const fromRepo = (path: string) => fileURLToPath(new URL(path, import.meta.url));

export default defineConfig({
  root: fromRepo("./web-ui"),
  publicDir: fromRepo("./public"),
  plugins: [vue(), vuetify({ autoImport: true })],
  build: { outDir: fromRepo("./dist-web"), emptyOutDir: true, target: "es2023" },
});
