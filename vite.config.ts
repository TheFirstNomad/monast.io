// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// Never set ssr.external or resolve.external: the Worker has no runtime module resolution, so
// the build fails. Never add compression (compressPublicAssets, vite-plugin-compression):
// hosting already compresses at the edge.
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { createRequire } from "node:module";
import type { Plugin } from "vite";
import { defineConfig } from "@lovable.dev/vite-tanstack-config";

const require = createRequire(import.meta.url);

// Node builtins pulled in by wallet SDKs (Coinbase, Circle, WalletConnect, viem deps).
// In the browser bundle they must resolve to their npm stand-ins; otherwise the
// bundler swaps them for empty modules and wallet code crashes at startup
// ("Object prototype may only be an Object or null", missing EventEmitter/Buffer).
// Browser bundle only: the server keeps the real Node modules.
const BROWSER_NODE_SHIMS: Record<string, string> = {
  buffer: require.resolve("buffer/"),
  events: require.resolve("events/"),
  util: require.resolve("util/"),
  stream: require.resolve("stream-browserify"),
  string_decoder: require.resolve("string_decoder/"),
};

const browserNodeShims = (): Plugin => ({
  name: "monast-browser-node-shims",
  enforce: "pre",
  applyToEnvironment: (environment) => environment.name === "client",
  resolveId(source) {
    // The bundler hands these over as "node:buffer" etc. even when the import says "buffer".
    const name = source.startsWith("node:") ? source.slice(5) : source;
    return BROWSER_NODE_SHIMS[name] ?? null;
  },
});

export default defineConfig({
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
  vite: {
    // The plugin covers the published build; the preview server resolves these
    // through aliases instead, so both are needed.
    plugins: [browserNodeShims()],
    resolve: {
      alias: {
        stream: "stream-browserify",
        events: "events",
        util: "util",
      },
    },
  },
});
