const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
};

const LLAVERO_URL = Deno.env.get("LLAVERO_FS_URL") ?? "https://exciting-magpie-760.convex.site";
const PROJECT_URL =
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

async function isPortalAdmin(authHeader: string, token: string) {
  const sub = subjectFromToken(token);
  if (!sub) return false;
  const response = await fetch(`${PROJECT_URL}/rest/v1/portal_profiles?select=role&id=eq.${sub}`, {
    headers: { apikey: ANON, Authorization: authHeader },
  });
  if (!response.ok) return false;
  const rows = (await response.json()) as Array<{ role?: string }>;
  return rows?.[0]?.role === "admin";
}

function platformFrom(value: unknown) {
  switch (String(value ?? "").toLowerCase()) {
    case "hercules":
      return "Hércules";
    case "base44":
      return "Base44";
    case "lovable":
      return "Lovable";
    case "bolt":
      return "Bolt";
    default:
      return "Otra";
  }
}

type LlaveroAccount = Record<string, unknown>;

async function fetchAccounts(key: string): Promise<LlaveroAccount[]> {
  const url = `${LLAVERO_URL}/mcp?key=${encodeURIComponent(key)}`;
  const baseHeaders = {
    "Content-Type": "application/json",
    Accept: "application/json, text/event-stream",
  };

  const parse = (raw: string): unknown => {
    try {
      return JSON.parse(raw);
    } catch {
      // sigue con SSE
    }
    for (const line of raw.split("\n")) {
      if (!line.startsWith("data: ")) continue;
      try {
        return JSON.parse(line.slice(6));
      } catch {
        // siguiente
      }
    }
    return null;
  };

  const init = await fetch(url, {
    method: "POST",
    headers: baseHeaders,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "portal", version: "1" },
      },
    }),
    signal: AbortSignal.timeout(30000),
  });
  await init.text();
  if (!init.ok) {
    throw new Error(`El Llavero rechazó la llave (${init.status}).`);
  }

  const sessionId = init.headers.get("mcp-session-id") ?? "";
  const headers: Record<string, string> = sessionId
    ? { ...baseHeaders, "Mcp-Session-Id": sessionId }
    : baseHeaders;

  const listResponse = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    signal: AbortSignal.timeout(30000),
  });
  const listPayload = parse(await listResponse.text()) as {
    result?: { tools?: Array<{ name: string }> };
  } | null;
  const tools = listPayload?.result?.tools ?? [];
  const target =
    tools.find((entry) => /list/i.test(entry.name) && /account|app/i.test(entry.name)) ??
    tools.find((entry) => /account|app/i.test(entry.name)) ??
    tools[0];
  if (!target) throw new Error("El Llavero no publicó herramientas.");

  const callResponse = await fetch(url, {
    method: "POST",
    headers,
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: target.name, arguments: {} },
    }),
    signal: AbortSignal.timeout(30000),
  });
  const callPayload = parse(await callResponse.text()) as {
    result?: { content?: Array<{ text?: string }> };
  } | null;
  const text = (callPayload?.result?.content ?? [])
    .map((entry) => entry?.text ?? "")
    .filter(Boolean)
    .join("\n");
  if (!text) throw new Error("El Llavero no devolvió inventario.");

  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    throw new Error("El Llavero devolvió un formato inesperado.");
  }

  const candidates = [
    data,
    (data as { accounts?: unknown })?.accounts,
    (data as { data?: unknown })?.data,
    (data as { items?: unknown })?.items,
  ];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) return candidate as LlaveroAccount[];
  }
  return [];
}

function normalize(account: LlaveroAccount) {
  const name = String(account.name ?? account.nombre ?? account.title ?? "").trim();
  if (!name) return null;
  const url = String(account.url ?? account.appUrl ?? account.enlace ?? "").trim();
  const builderUrl = String(account.builderUrl ?? account.builder_url ?? "").trim();
  const owner = String(account.loginEmail ?? account.email ?? account.correo ?? "").trim();
  const username = String(account.username ?? account.usuario ?? "").trim();
  const notes = String(account.notes ?? account.notas ?? "").trim();
  const access = String(account.access ?? "").trim();

  return {
    name,
    platform: platformFrom(account.builder ?? account.plataforma),
    category: "Aplicaciones",
    owner_account: owner || null,
    summary: access ? `Acceso ${access}` : null,
    app_url: url || null,
    builder_url: builderUrl || null,
    status: "unverified",
    notes:
      [username ? `Usuario: ${username}` : "", notes].filter(Boolean).join(" · ") || null,
    sort_order: 0,
  };
}

async function rest(path: string, init: RequestInit, authHeader: string) {
  const response = await fetch(`${PROJECT_URL}/rest/v1/${path}`, {
    ...init,
    headers: {
      apikey: ANON,
      Authorization: authHeader,
      "Content-Type": "application/json",
      Prefer: "return=representation",
      ...(init.headers ?? {}),
    },
    signal: AbortSignal.timeout(30000),
  });
  const text = await response.text();
  let data: unknown = text;
  try {
    data = JSON.parse(text);
  } catch {
    // texto plano
  }
  if (!response.ok) {
    throw new Error(
      `Base de datos ${response.status}: ${typeof data === "string" ? data.slice(0, 200) : JSON.stringify(data).slice(0, 200)}`,
    );
  }
  return data;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });

  try {
    const token = Deno.env.get("LLAVERO_FS_KEY");
    if (!token) {
      return json(
        { ok: false, error: "El Llavero no está configurado. Falta la llave en los secretos." },
        500,
      );
    }

    const authHeader = req.headers.get("Authorization") ?? "";
    if (!(await isPortalAdmin(authHeader, authHeader.replace(/^Bearer\s+/i, "")))) {
      return json({ ok: false, error: "Solo el administrador puede sincronizar el Llavero." }, 403);
    }

    const body = await req.json().catch(() => null);
    const action = typeof body?.action === "string" ? body.action : "list";

    const accounts = await fetchAccounts(token);
    const mapped = accounts.map(normalize).filter(Boolean) as Array<Record<string, unknown>>;

    if (action === "list") {
      return json({ ok: true, total: mapped.length, apps: mapped });
    }

    if (action !== "sync") {
      return json({ ok: false, error: "Acción no válida." }, 400);
    }

    if (mapped.length === 0) {
      return json(
        {
          ok: false,
          error:
            "El Llavero no devolvió aplicaciones. No se borró nada para no dejar el catálogo vacío.",
        },
        422,
      );
    }

    // Respaldo del catálogo actual: si la inserción falla, se restaura.
    const snapshot = (await rest("portal_apps?select=*", { method: "GET" }, authHeader)) as Array<
      Record<string, unknown>
    >;

    await rest("portal_apps?id=not.is.null", { method: "DELETE" }, authHeader);

    try {
      const inserted = await rest(
        "portal_apps",
        { method: "POST", body: JSON.stringify(mapped) },
        authHeader,
      );
      return json({ ok: true, imported: mapped.length, apps: inserted });
    } catch (error) {
      const restore = snapshot.map((row) => {
        const copy = { ...row };
        delete copy.id;
        delete copy.created_at;
        delete copy.updated_at;
        return copy;
      });
      try {
        await rest("portal_apps", { method: "POST", body: JSON.stringify(restore) }, authHeader);
      } catch {
        // si tampoco se puede restaurar, se informa del fallo original
      }
      throw error;
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "No se pudo sincronizar el Llavero.";
    console.error("llavero-sync error", message);
    return json({ ok: false, error: message }, 502);
  }
});
