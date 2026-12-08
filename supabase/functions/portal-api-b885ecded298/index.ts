const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-api-key, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};

const SUPABASE_URL =
  Deno.env.get("SUPABASE_URL") ?? "https://spb-t4n79jd9zs5d500d.supabase.opentrust.net";
const ANON =
  Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiIsInJlZiI6InNwYi10NG43OWpkOXpzNWQ1MDBkIiwiaXNzIjoic3VwYWJhc2UiLCJpYXQiOjE3OTMwOTgwNjEsImV4cCI6MjEwODY3NDA2MX0.2DrVaZS1793EHfgmhHHGGm9xOV7dB0NY7ZCNUvniqWM";

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function hashKey(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }

  try {
    const url = new URL(req.url);
    const authorization = req.headers.get("authorization") ?? "";
    const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    const body = req.method === "POST" ? await req.json().catch(() => null) : null;

    const key = (req.headers.get("x-api-key") || bearer || "").trim();
    if (!key) {
      return json({ ok: false, error: "missing_key" }, 401);
    }

    const action =
      typeof body?.action === "string" ? body.action : (url.searchParams.get("action") ?? "ping");
    const payload =
      body?.payload && typeof body.payload === "object" && !Array.isArray(body.payload)
        ? body.payload
        : {};

    const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/portal_api_exec`, {
      method: "POST",
      headers: {
        apikey: ANON,
        Authorization: `Bearer ${ANON}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        p_key_hash: await hashKey(key),
        p_action: action,
        p_payload: payload,
      }),
      signal: AbortSignal.timeout(20000),
    });

    const text = await response.text();
    let data: unknown = text;
    try {
      data = JSON.parse(text);
    } catch {
      // se devuelve el texto tal cual
    }

    if (!response.ok) {
      return json({ ok: false, error: "rpc_failed", detail: data }, 502);
    }

    return json(data, 200);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === "TimeoutError"
          ? "La operación tardó demasiado."
          : error.message
        : "Error inesperado.";
    console.error("portal-api error", message);
    return json({ ok: false, error: message }, 500);
  }
});
