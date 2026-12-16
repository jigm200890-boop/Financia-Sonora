const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-api-key, content-type, mcp-session-id",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const SUPABASE_URL =
  Deno.env.get("SUPABASE_URL") ?? "https://spb-t4n79jd9zs5d500d.supabase.opentrust.net";
const ANON =
  Deno.env.get("SUPABASE_ANON_KEY") ??
  "eyJ0eXAiOiJKV1QiLCJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoiYW5vbiIsInJlZiI6InNwYi10NG43OWpkOXpzNWQ1MDBkIiwiaXNzIjoic3VwYWJhc2UiLCJpYXQiOjE3OTMwOTgwNjEsImV4cCI6MjEwODY3NDA2MX0.2DrVaZS1793EHfgmhHHGGm9xOV7dB0NY7ZCNUvniqWM";

const SERVER_INFO = { name: "Financia Sonora", version: "1.0.0" };
const LLAVERO_URL =
  Deno.env.get("LLAVERO_FS_URL") ?? "https://exciting-magpie-760.convex.site";

type Tool = {
  name: string;
  description: string;
  action: string;
  write: boolean;
  inputSchema: Record<string, unknown>;
};

const TOOLS: Tool[] = [
  {
    name: "portal_overview",
    description:
      "Resumen del portal: número de aplicaciones, agentes, documentos, mundos y tareas abiertas.",
    action: "overview",
    write: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "portal_list_apps",
    description: "Lista las aplicaciones registradas con plataforma, estado, URL y cuenta dueña.",
    action: "apps.list",
    write: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "portal_list_agents",
    description: "Lista los agentes del portal con su modelo, estado y si usan el conocimiento.",
    action: "agents.list",
    write: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "portal_search_knowledge",
    description:
      "Busca en la biblioteca del portal por nombre o contenido y devuelve hasta 10 fragmentos.",
    action: "knowledge.search",
    write: false,
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Texto a buscar. Vacío devuelve los más recientes." },
      },
      additionalProperties: false,
    },
  },
  {
    name: "portal_create_document",
    description:
      "Crea un documento en la biblioteca. Requiere una llave con escritura y confirm: true.",
    action: "knowledge.create",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Título del documento." },
        content: { type: "string", description: "Texto completo del documento." },
        world_id: { type: "string", description: "Id del mundo destino (opcional)." },
        confirm: { type: "boolean", description: "Debe ser true para ejecutar la escritura." },
      },
      required: ["name", "content", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "portal_create_task",
    description: "Crea una tarea. Requiere una llave con escritura y confirm: true.",
    action: "task.create",
    write: true,
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", description: "Título de la tarea." },
        description: { type: "string", description: "Detalle (opcional)." },
        priority: { type: "string", enum: ["alta", "media", "baja"] },
        confirm: { type: "boolean", description: "Debe ser true para ejecutar la escritura." },
      },
      required: ["title", "confirm"],
      additionalProperties: false,
    },
  },
  {
    name: "llavero_apps",
    description:
      "Lista el inventario del Llavero FS: nombre, plataforma, nivel de acceso y URL de cada app. Nunca devuelve contraseñas ni llaves.",
    action: "llavero.apps",
    write: false,
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "llavero_search",
    description: "Busca apps en el Llavero FS por nombre, correo o usuario.",
    action: "llavero.search",
    write: false,
    inputSchema: {
      type: "object",
      properties: {
        q: { type: "string", description: "Texto a buscar en el inventario." },
      },
      required: ["q"],
      additionalProperties: false,
    },
  },
];

function json(payload: unknown, status = 200, extra: Record<string, string> = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json", ...extra },
  });
}

function rpcResult(id: unknown, result: unknown) {
  return json({ jsonrpc: "2.0", id, result });
}

function rpcError(id: unknown, code: number, message: string) {
  return json({ jsonrpc: "2.0", id, error: { code, message } });
}

async function hashKey(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

async function runAction(keyHash: string, action: string, payload: Record<string, unknown>) {
  const response = await fetch(`${SUPABASE_URL}/rest/v1/rpc/portal_api_exec`, {
    method: "POST",
    headers: {
      apikey: ANON,
      Authorization: `Bearer ${ANON}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ p_key_hash: keyHash, p_action: action, p_payload: payload }),
    signal: AbortSignal.timeout(20000),
  });
  const text = await response.text();
  try {
    return JSON.parse(text) as { ok?: boolean; data?: unknown; error?: string };
  } catch {
    return { ok: false, error: text || "rpc_failed" };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (req.method !== "POST") {
    return json({ ok: false, error: "Usa POST con JSON-RPC." }, 405, { Allow: "POST" });
  }

  try {
    const url = new URL(req.url);
    const authorization = req.headers.get("authorization") ?? "";
    const bearer = authorization.match(/^Bearer\s+(.+)$/i)?.[1] ?? "";
    const key = (req.headers.get("x-api-key") || bearer || url.searchParams.get("key") || "").trim();
    if (!key) {
      return json({ ok: false, error: "missing_key" }, 401);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") {
      return json({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "JSON inválido" } }, 400);
    }

    const id = (body as { id?: unknown }).id ?? null;
    const method = (body as { method?: string }).method ?? "";
    const params = ((body as { params?: Record<string, unknown> }).params ?? {}) as Record<
      string,
      unknown
    >;

    const keyHash = await hashKey(key);

    if (method === "initialize") {
      const requested = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      return json(
        {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: requested || "2025-06-18",
            capabilities: { tools: { listChanged: false } },
            serverInfo: SERVER_INFO,
            instructions:
              "Portal de Financia Sonora. Consulta primero portal_overview. Las escrituras exigen confirm: true y una llave con permiso de escritura.",
          },
        },
        200,
        { "Mcp-Session-Id": crypto.randomUUID() },
      );
    }

    if (method === "notifications/initialized" || method === "notifications/cancelled") {
      return new Response(null, { status: 202, headers: corsHeaders });
    }

    if (method === "ping") {
      return rpcResult(id, {});
    }

    if (method === "tools/list") {
      return rpcResult(id, {
        tools: TOOLS.map((tool) => ({
          name: tool.name,
          description: tool.description,
          inputSchema: tool.inputSchema,
        })),
      });
    }

    if (method === "tools/call") {
      const name = typeof params.name === "string" ? params.name : "";
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      const tool = TOOLS.find((entry) => entry.name === name);
      if (!tool) {
        return rpcError(id, -32602, `Herramienta desconocida: ${name}`);
      }

      if (tool.write && args.confirm !== true) {
        return rpcResult(id, {
          content: [
            {
              type: "text",
              text: `La operación "${tool.name}" escribe en el portal. Vuelve a llamarla con confirm: true cuando el usuario lo autorice.`,
            },
          ],
          isError: true,
        });
      }

      if (tool.action.startsWith("llavero.")) {
        const llaveroKey = Deno.env.get("LLAVERO_FS_KEY");
        if (!llaveroKey) {
          return rpcResult(id, {
            content: [
              { type: "text", text: "El Llavero no está configurado en el portal: falta su llave." },
            ],
            isError: true,
          });
        }
        const mcpUrl = `${LLAVERO_URL}/mcp?key=${encodeURIComponent(llaveroKey)}`;
        const mcpHeaders = {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
        };
        const parseSse = (raw: string) => {
          try {
            return JSON.parse(raw) as {
              result?: { tools?: Array<{ name: string }>; content?: Array<{ text?: string }> };
            };
          } catch {
            // sigue con SSE
          }
          for (const line of raw.split("\n")) {
            if (!line.startsWith("data: ")) continue;
            try {
              return JSON.parse(line.slice(6)) as {
                result?: { tools?: Array<{ name: string }>; content?: Array<{ text?: string }> };
              };
            } catch {
              // siguiente línea
            }
          }
          return null;
        };

        const initResponse = await fetch(mcpUrl, {
          method: "POST",
          headers: mcpHeaders,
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
          signal: AbortSignal.timeout(20000),
        });
        const initText = await initResponse.text();
        if (!initResponse.ok) {
          return rpcResult(id, {
            content: [
              {
                type: "text",
                text: `El Llavero rechazó la llave (${initResponse.status}): ${initText.slice(0, 160)}`,
              },
            ],
            isError: true,
          });
        }

        const sessionId = initResponse.headers.get("mcp-session-id") ?? "";
        const callHeaders: Record<string, string> = sessionId
          ? { ...mcpHeaders, "Mcp-Session-Id": sessionId }
          : mcpHeaders;

        const listResponse = await fetch(mcpUrl, {
          method: "POST",
          headers: callHeaders,
          body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
          signal: AbortSignal.timeout(20000),
        });
        const listRaw = await listResponse.text();
        const listPayload = parseSse(listRaw);
        const available = listPayload?.result?.tools ?? [];
        if (available.length === 0) {
          return rpcResult(id, {
            content: [
              {
                type: "text",
                text: `El Llavero no publicó herramientas (HTTP ${listResponse.status}): ${listRaw.slice(0, 300)}`,
              },
            ],
            isError: true,
          });
        }

        const listTool = available.find(
          (entry) => /list/i.test(entry.name) && /account|app/i.test(entry.name),
        );
        const searchTool = available.find(
          (entry) => /search|find/i.test(entry.name) && /account|app/i.test(entry.name),
        );
        const target =
          tool.action === "llavero.search"
            ? (searchTool ?? listTool ?? available[0])
            : (listTool ?? searchTool ?? available[0]);
        const callResponse = await fetch(mcpUrl, {
          method: "POST",
          headers: callHeaders,
          body: JSON.stringify({
            jsonrpc: "2.0",
            id: 3,
            method: "tools/call",
            params: {
              name: target.name,
              arguments: tool.action === "llavero.search" ? { q: String(args.q ?? "") } : {},
            },
          }),
          signal: AbortSignal.timeout(20000),
        });
        const callPayload = parseSse(await callResponse.text());
        const contentText = (callPayload?.result?.content ?? [])
          .map((entry) => entry?.text ?? "")
          .filter(Boolean)
          .join("\n");
        if (!contentText) {
          return rpcResult(id, {
            content: [
              {
                type: "text",
                text: `El Llavero respondió sin datos. Herramientas: ${available
                  .map((entry) => entry.name)
                  .join(", ")}`,
              },
            ],
            isError: true,
          });
        }
        return rpcResult(id, {
          content: [{ type: "text", text: contentText }],
          isError: false,
        });
      }

      const payload: Record<string, unknown> = { ...args };
      delete payload.confirm;

      const result = await runAction(keyHash, tool.action, payload);
      if (!result.ok) {
        const message =
          result.error === "invalid_key"
            ? "Llave inválida o revocada."
            : result.error === "read_only_key"
              ? "Esta llave es de solo lectura; no puede escribir."
              : `Error: ${result.error ?? "desconocido"}`;
        return rpcResult(id, { content: [{ type: "text", text: message }], isError: true });
      }

      return rpcResult(id, {
        content: [{ type: "text", text: JSON.stringify(result.data ?? null, null, 2) }],
        isError: false,
      });
    }

    return rpcError(id, -32601, `Método no soportado: ${method}`);
  } catch (error) {
    const message =
      error instanceof Error
        ? error.name === "TimeoutError"
          ? "La operación tardó demasiado."
          : error.message
        : "Error inesperado.";
    console.error("portal-mcp error", message);
    return json({ jsonrpc: "2.0", id: null, error: { code: -32603, message } }, 500);
  }
});
