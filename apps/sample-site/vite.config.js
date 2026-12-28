import { defineConfig } from "vite";

export default defineConfig({
  // Plain pages: an unknown address is a 404, not the home page.
  appType: "mpa",
});
