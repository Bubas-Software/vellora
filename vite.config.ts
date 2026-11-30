import { cloudflare } from "@cloudflare/vite-plugin";
import vinext from "vinext";
import { defineConfig } from "vite";
import { sites } from "./build/sites-vite-plugin";

const stabilizeDependencyOptimization = {
  name: "vellora:stabilize-dependency-optimization",
  enforce: "post" as const,
  config: () => ({
    environments: {
      client: {
        optimizeDeps: {
          noDiscovery: true,
          include: [
            "@supabase/ssr",
            "tus-js-client",
            // Recharts and its CommonJS dependencies must be prebundled when
            // automatic dependency discovery is disabled.
            "recharts",
            "decimal.js-light",
            "use-sync-external-store/shim/with-selector",
            "use-sync-external-store/with-selector.js",
          ],
        },
      },
      rsc: { optimizeDeps: { noDiscovery: true } },
      ssr: { optimizeDeps: { noDiscovery: true } },
    },
  }),
};

export default defineConfig({
  plugins: [
    vinext(),
    sites(),
    cloudflare({
      viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
      inspectorPort: false,
      config: {
        main: "./worker/index.ts",
        compatibility_flags: ["nodejs_compat"],
      },
    }),
    stabilizeDependencyOptimization,
  ],
});
