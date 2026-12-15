import { createClient } from "@supabase/supabase-js";

const supabaseUrl = String(
  import.meta.env.PUBLIC_SUPABASE_URL ?? ""
).trim();
const supabasePublishableKey = String(
  import.meta.env.PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? ""
).trim();

export const hasSupabaseConfig = Boolean(supabaseUrl && supabasePublishableKey);

export const supabase = hasSupabaseConfig
  ? createClient(supabaseUrl, supabasePublishableKey)
  : null;