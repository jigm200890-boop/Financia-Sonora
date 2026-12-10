const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const BASE = Deno.env.get("BASE44_URL") ?? "https://tidy-core-link-flow.base44.app";
const TOKEN = Deno.env.get("BASE44_TOKEN") ?? "";
const PROJECT_URL =
  Deno.env.get("SUPABASE_URL") ?? "https://spb-t4n79jd9zs5d500d.supabase.opentrust.net";
const ANON =
  Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiIsInJlZiI6InNwYi10NG43OWpkOXpzNWQ1MDBkIiwiaXNzIjoic3VwYWJhc2UiLCJpYXQiOjE3OTMwOTgwNjEsImV4cCI6MjEwODY3NDA2MX0.2DrVaZS1793EHfgmhHHGGm9xOV7dB0NY7ZCNUvniqWM";

const ENTITIES = [
  "App",
  "Agente",
  "Nucleo",
  "Proyecto",
  "ConocimientoItem",
  "Tarea",
  "Integracion",
  "Verificacion",
];

function json(payload: unknown, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function subjectFromToken(token: string): string | null {
  try {
    const payload = token.split(".")[1];
    if (!payload) return null;
    const normalized = payload.replace(/-/g, "+").replace(/_/g, "/");
    const decoded = JSON.parse(atob(normalized));
    return typeof decoded?.sub === "string" ? decoded.sub : null;
  } catch {
    return null;
  }
}

async function isPortalAdmin(authHeader: string) {
  const token = authHeader.replace(/^Bearer\s+/i, "");
  const sub = subjectFromToken(token);
  if (!sub) return false;
  const response = await fetch(
    `${PROJECT_URL}/rest/v1/portal_profiles?select=role&id=eq.${sub}`,
    { headers: { apikey: ANON, Authorization: authHeader } },
  );
  if (!response.ok) return false;
  const rows = (await response.json()) as Array<{ role?: string }>;
  return rows?.[0]?.role === "admin";
}

async function b44(path: string, init: RequestInit = {}) {
  const headers: Record<string, string> = {
    Accept: "application/json",
    ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
    ...((init.headers as Record<string, string>) ?? {}),
  };
  if (init.body) headers["Content-Type"] = "application/json";

  const response = await fetch(`${BASE}${path}`, {
    ...init,
    headers,
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // texto plano
  }
  return { ok: response.ok, status: response.status, data };
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const authHeader = req.headers.get("Authorization") ?? "";
    if (!(await isPortalAdmin(authHeader))) {
      return json({ ok: false, error: "Solo el administrador del portal puede consultar Base44." }, 403);
    }

    const body = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "probe";

    if (action === "probe") {
      const results: Array<{ entity: string; status: number; count: number | null; error?: string }> =
        [];
      for (const entity of ENTITIES) {
        try {
          const result = await b44(`/api/entities/${entity}?limit=1`);
          const list = Array.isArray(result.data)
            ? result.data
            : Array.isArray((result.data as { data?: unknown })?.data)
              ? ((result.data as { data: unknown[] }).data)
              : [];
          results.push({
            entity,
            status: result.status,
            count: result.ok ? list.length : null,
            error: result.ok ? undefined : String(result.data).slice(0, 120),
          });
        } catch (error) {
          results.push({
            entity,
            status: 0,
            count: null,
            error: error instanceof Error ? error.message : "sin respuesta",
          });
        }
      }
      return json({ ok: true, configured: Boolean(TOKEN), base: BASE, entities: results });
    }

    if (action === "list") {
      const entity = typeof body?.entity === "string" ? body.entity : "";
      if (!ENTITIES.includes(entity)) {
        return json({ ok: false, error: "Entidad no permitida." }, 400);
      }
      const limit = Math.min(Math.max(Number(body?.limit) || 25, 1), 200);
      const query = typeof body?.q === "string" && body.q.trim() ? body.q.trim() : "";
      const sort = typeof body?.sort === "string" && body.sort.trim() ? body.sort.trim() : "-created_date";
      const params = new URLSearchParams({ limit: String(limit), sort_by: sort });
      if (query) params.set("q", query);
      const result = await b44(`/api/entities/${entity}?${params.toString()}`);
      return json({ ok: result.ok, status: result.status, data: result.data });
    }

    if (action === "createTask") {
      if (!TOKEN) {
        return json({ ok: false, error: "Falta el token de Base44 en los secretos." }, 500);
      }
      const payload = body?.payload && typeof body.payload === "object" ? body.payload : null;
      if (!payload) return json({ ok: false, error: "Falta la tarea a crear." }, 400);
      const result = await b44("/api/entities/Tarea", {
        method: "POST",
        body: JSON.stringify(payload),
      });
      return json({ ok: result.ok, status: result.status, data: result.data });
    }

    return json({ ok: false, error: "Acción no válida." }, 400);
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo consultar Base44.";
    console.error("base44 error", message);
    return json({ ok: false, error: message }, 502);
  }
});
