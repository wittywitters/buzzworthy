import { defineConfig } from "vite";

// The site is served from https://wittywitters.github.io/buzzworthy/
export default defineConfig({
  base: "/buzzworthy/",
  // Bundle these when the dev server starts. Found later, they make Vite reload
  // the page, which breaks whatever an e2e test was doing.
  optimizeDeps: { include: ["peerjs", "qrcode"] },
});
