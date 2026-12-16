import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Vary": "Origin",
};

function readKey(jsonName: string, legacyName: string): string {
  const raw = Deno.env.get(jsonName);
  if (raw) {
    const keys = JSON.parse(raw) as Record<string, string>;
    const value = keys.default ?? Object.values(keys)[0];
    if (value) return value;
  }
  const legacy = Deno.env.get(legacyName);
  if (legacy) return legacy;
  throw new Error(`Missing ${jsonName}`);
}

Deno.serve(async (request: Request) => {
  const origin = request.headers.get("origin") ?? "";
  const allowedOrigin = Deno.env.get("MOMENTA_SITE_ORIGIN") ?? "http://localhost:8000";
  const headers = { ...corsHeaders, "Access-Control-Allow-Origin": allowedOrigin };

  if (request.method === "OPTIONS") {
    if (origin && origin !== allowedOrigin && !origin.startsWith("http://127.0.0.1:")) {
      return new Response("Forbidden", { status: 403 });
    }
    return new Response("ok", { headers });
  }
  if (request.method !== "POST") return Response.json({ error: "Method not allowed" }, { status: 405, headers });
  if (origin && origin !== allowedOrigin && !origin.startsWith("http://127.0.0.1:")) {
    return Response.json({ error: "Origin is not allowed" }, { status: 403, headers });
  }

  try {
    const body = await request.json();
    const username = String(body.username ?? "").trim().toLowerCase();
    const password = String(body.password ?? "");
    if (username !== "admin.momenta" || password.length < 8 || password.length > 128) {
      return Response.json({ error: "Invalid username or password" }, { status: 401, headers });
    }

    // The alias maps to the single, manually provisioned Supabase Auth user.
    // The password is passed to Supabase Auth and is never stored or logged here.
    const email = Deno.env.get("MOMENTA_ADMIN_EMAIL");
    if (!email) throw new Error("MOMENTA_ADMIN_EMAIL is not configured");
    const url = Deno.env.get("SUPABASE_URL")!;
    const publishableKey = readKey("SUPABASE_PUBLISHABLE_KEYS", "SUPABASE_ANON_KEY");
    const secretKey = readKey("SUPABASE_SECRET_KEYS", "SUPABASE_SERVICE_ROLE_KEY");
    const authClient = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data, error } = await authClient.auth.signInWithPassword({ email, password });
    if (error || !data.session || !data.user) {
      return Response.json({ error: "Invalid username or password" }, { status: 401, headers });
    }

    const adminClient = createClient(url, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: profile, error: profileError } = await adminClient
      .from("profiles").select("role").eq("id", data.user.id).maybeSingle();
    if (profileError || profile?.role !== "admin") {
      await authClient.auth.signOut({ scope: "local" });
      return Response.json({ error: "This account is not enabled for Momenta admin" }, { status: 403, headers });
    }

    return Response.json({ session: data.session }, { status: 200, headers });
  } catch (error) {
    console.error("Admin login configuration/request error", error instanceof Error ? error.message : "unknown");
    return Response.json({ error: "Admin sign-in is not configured" }, { status: 503, headers });
  }
});
