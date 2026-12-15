import { createClient, type SupabaseClient } from "@supabase/supabase-js";

interface ViteImportMetaEnv {
  PUBLIC_SUPABASE_URL?: string;
  PUBLIC_SUPABASE_PUBLISHABLE_KEY?: string;
}

function leesPubliekeEnv(): ViteImportMetaEnv {
  const meta = import.meta as ImportMeta & { env?: ViteImportMetaEnv };
  return meta.env ?? {};
}

const env = leesPubliekeEnv();

const supabaseUrl = String(env.PUBLIC_SUPABASE_URL ?? "").trim();
const supabasePublishableKey = String(
  env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
).trim();

export const hasSupabaseConfig = Boolean(supabaseUrl && supabasePublishableKey);

export const supabase: SupabaseClient | null = hasSupabaseConfig
  ? createClient(supabaseUrl, supabasePublishableKey)
  : null;