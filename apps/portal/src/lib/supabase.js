import { createClient } from "@supabase/supabase-js";
import { SUPABASE_ANON_KEY, SUPABASE_PROJECT_URL } from "./constants.js";

const AUTH_OPTIONS = Object.freeze({
  autoRefreshToken: false,
  persistSession: false,
  detectSessionInUrl: false
});

export const baseClient = createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
  auth: { ...AUTH_OPTIONS, storageKey: "northstar.rebuild.anon" },
  global: {
    headers: {}
  }
});

let cachedSessionClient = null;
let cachedSessionKey = "";

export function createSessionClient(session) {
  const division = String(session?.division || "").trim();
  const rollNumber = String(session?.roll_number || session?.rollNo || "").trim();
  const deviceToken = String(session?.device_token || session?.deviceToken || "").trim();

  if (!division || !rollNumber || !deviceToken) return baseClient;

  const key = `${division}\u0000${rollNumber}\u0000${deviceToken}`;
  if (cachedSessionClient && cachedSessionKey === key) return cachedSessionClient;

  cachedSessionClient = createClient(SUPABASE_PROJECT_URL, SUPABASE_ANON_KEY, {
    auth: {
      ...AUTH_OPTIONS,
      storageKey: `northstar.rebuild.auth.${encodeURIComponent(key)}`
    },
    global: {
      headers: {
        "x-northstar-division": division,
        "x-northstar-roll-number": rollNumber,
        "x-northstar-device-token": deviceToken
      }
    }
  });
  cachedSessionKey = key;
  return cachedSessionClient;
}
