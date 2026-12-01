import { createServerFn } from "@tanstack/react-start";

export type PublicRuntimeEnv = {
  supabaseUrl: string;
  supabasePublishableKey: string;
  siteUrl: string;
};

// Returns ONLY public browser-safe configuration from Vercel runtime env vars.
// Never exposes service_role keys, database passwords, or private API keys.
export const getPublicRuntimeEnv = createServerFn({ method: "GET" }).handler(
  async (): Promise<PublicRuntimeEnv> => {
    const supabaseUrl =
      process.env["VITE_SUPABASE_URL"] ||
      process.env["NEXT_PUBLIC_SUPABASE_URL"] ||
      process.env["SUPABASE_URL"] ||
      "";
    const supabasePublishableKey =
      process.env["VITE_SUPABASE_PUBLISHABLE_KEY"] ||
      process.env["VITE_SUPABASE_ANON_KEY"] ||
      process.env["NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"] ||
      process.env["NEXT_PUBLIC_SUPABASE_ANON_KEY"] ||
      process.env["SUPABASE_PUBLISHABLE_KEY"] ||
      process.env["SUPABASE_ANON_KEY"] ||
      "";
    const vercelHost =
      process.env["VERCEL_PROJECT_PRODUCTION_URL"] || process.env["VERCEL_URL"];
    const siteUrl =
      process.env["VITE_SITE_URL"] ||
      process.env["NEXT_PUBLIC_SITE_URL"] ||
      (vercelHost ? (vercelHost.startsWith("http") ? vercelHost : `https://${vercelHost}`) : "");

    return {
      supabaseUrl: supabaseUrl.trim(),
      supabasePublishableKey: supabasePublishableKey.trim(),
      siteUrl: siteUrl.trim().replace(/\/+$/, ""),
    };
  },
);
