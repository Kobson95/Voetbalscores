import { createClient, type SupabaseClient } from "@supabase/supabase-js";

declare global {
  interface ImportMetaEnv {
    readonly PUBLIC_SUPABASE_URL?: string;
    readonly PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
  }

  interface ImportMeta {
    readonly env: ImportMetaEnv;
  }
}

const supabaseUrl = String(import.meta.env.PUBLIC_SUPABASE_URL ?? "").trim();
const supabasePublishableKey = String(
  import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
).trim();

export const hasSupabaseConfig = Boolean(supabaseUrl && supabasePublishableKey);

export const supabase: SupabaseClient | null = hasSupabaseConfig
  ? createClient(supabaseUrl, supabasePublishableKey)
  : null;