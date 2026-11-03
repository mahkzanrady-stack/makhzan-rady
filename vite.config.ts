// @lovable.dev/vite-tanstack-config already includes the following — do NOT add them manually
// or the app will break with duplicate plugins:
//   - TanStack devtools (dev-only, first), tanstackStart, viteReact, tailwindcss, tsConfigPaths,
//     nitro (build-only using cloudflare as a default target), VITE_* env injection, @ path alias,
//     React/TanStack dedupe, error logger plugins, and sandbox detection (port/host/strictPort).
// You can pass additional config via defineConfig({ vite: { ... }, etc... }) if needed.
import { defineConfig } from "@lovable.dev/vite-tanstack-config";
import {
  PUBLIC_SUPABASE_PROJECT_ID,
  PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  PUBLIC_SUPABASE_URL,
} from "./src/lib/public-config";

// Public browser values: guarantee they exist at build time on any host
// (Vite's env loader also reads process.env VITE_* keys). Never overrides real values.
process.env['VITE_SUPABASE_URL'] ||= PUBLIC_SUPABASE_URL;
process.env['VITE_SUPABASE_PUBLISHABLE_KEY'] ||= PUBLIC_SUPABASE_PUBLISHABLE_KEY;
process.env['VITE_SUPABASE_PROJECT_ID'] ||= PUBLIC_SUPABASE_PROJECT_ID;

// On Vercel builds, emit Vercel's serverless output instead of a Cloudflare Worker bundle.
const onVercel = !!process.env['VERCEL'];

export default defineConfig({
  ...(onVercel ? { nitro: { preset: "vercel" } } : {}),
  tanstackStart: {
    // Redirect TanStack Start's bundled server entry to src/server.ts (our SSR error wrapper).
    // nitro/vite builds from this
    server: { entry: "server" },
  },
});
