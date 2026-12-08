import { useCallback, useEffect, useState } from "react";
import { Copy, KeyRound, Loader2, Plus, RefreshCw, ShieldAlert, Trash2 } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatDateTime } from "@/lib/portal-ui";

const ENDPOINT =
  "https://spb-t4n79jd9zs5d500d.supabase.opentrust.net/functions/v1/portal-api-b885ecded298";
const MCP_ENDPOINT =
  "https://spb-t4n79jd9zs5d500d.supabase.opentrust.net/functions/v1/portal-mcp-b885ecded298";

type ApiKeyRow = {
  id: string;
  label: string;
  scopes: string[];
  created_at: string;
  last_used_at: string | null;
  revoked_at: string | null;
};

function generateKey() {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  return `fs_${Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("")}`;
}

async function sha256(value: string) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

export function ApiKeysPanel() {
  const [keys, setKeys] = useState<ApiKeyRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [label, setLabel] = useState("Claude");
  const [scope, setScope] = useState<"read" | "write">("read");
  const [revealed, setRevealed] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    const { data, error } = await supabase
      .from("portal_api_keys")
      .select("id, label, scopes, created_at, last_used_at, revoked_at")
      .order("created_at", { ascending: false });
    setLoading(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    setKeys((data ?? []) as ApiKeyRow[]);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function createKey() {
    const clean = label.trim() || "API";
    setCreating(true);
    try {
      const raw = generateKey();
      const hash = await sha256(raw);
      const { error } = await supabase.from("portal_api_keys").insert({
        label: clean,
        key_hash: hash,
        scopes: scope === "write" ? ["read", "write"] : ["read"],
      });
      if (error) throw error;
      setRevealed(raw);
      setLabel("Claude");
      await load();
      toast.success("Llave creada. Cópiala ahora: no se vuelve a mostrar.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "No se pudo crear la llave.");
    } finally {
      setCreating(false);
    }
  }

  async function revoke(id: string) {
    if (!window.confirm("¿Revocar esta llave? Las integraciones que la usen dejarán de funcionar.")) {
      return;
    }
    const { error } = await supabase
      .from("portal_api_keys")
      .update({ revoked_at: new Date().toISOString() })
      .eq("id", id);
    if (error) {
      toast.error(error.message);
      return;
    }
    toast.success("Llave revocada");
    await load();
  }

  async function copy(value: string, message: string) {
    try {
      await navigator.clipboard.writeText(value);
      toast.success(message);
    } catch {
      toast.error("No se pudo copiar. Selecciona el texto manualmente.");
    }
  }

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-end justify-between gap-2">
        <div>
          <p className="text-sm font-semibold text-foreground">API del portal</p>
          <p className="mt-0.5 max-w-2xl text-[11px] leading-relaxed text-muted-foreground">
            Una llave permite que asistentes externos consulten y operen el portal sin entrar con
            usuario. Solo se muestra una vez; se guarda su huella, no la llave.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outlineMuted" onClick={() => void load()} disabled={loading}>
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Actualizar
          </Button>
        </div>
      </div>

      <div className="panel p-4">
        <div className="flex flex-wrap items-end gap-2">
          <div className="min-w-[180px] flex-1">
            <Label htmlFor="api-key-label" className="text-[11px]">
              Nombre de la llave
            </Label>
            <Input
              id="api-key-label"
              value={label}
              onChange={(event) => setLabel(event.target.value)}
              placeholder="Claude Desktop, ChatGPT, automatización…"
              className="mt-1"
            />
          </div>
          <div className="flex items-center gap-1.5">
            <Button
              size="sm"
              variant={scope === "read" ? "default" : "outlineMuted"}
              onClick={() => setScope("read")}
            >
              Solo lectura
            </Button>
            <Button
              size="sm"
              variant={scope === "write" ? "default" : "outlineMuted"}
              onClick={() => setScope("write")}
            >
              Lectura y escritura
            </Button>
          </div>
          <Button onClick={() => void createKey()} disabled={creating}>
            {creating ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <Plus className="h-4 w-4" />
            )}
            Crear llave
          </Button>
        </div>

        <div className="mt-4 divide-y divide-border/50 border-t border-border/60">
          {keys.length === 0 && !loading ? (
            <p className="py-4 text-xs text-muted-foreground">Todavía no hay llaves emitidas.</p>
          ) : null}
          {keys.map((key) => {
            const revoked = Boolean(key.revoked_at);
            return (
              <div key={key.id} className="flex flex-wrap items-center gap-3 py-3">
                <span
                  className={
                    revoked
                      ? "grid h-8 w-8 place-items-center rounded-lg border border-border bg-muted/40 text-muted-foreground"
                      : "grid h-8 w-8 place-items-center rounded-lg border border-primary/30 bg-primary/10 text-primary"
                  }
                >
                  <KeyRound className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-sm text-foreground">{key.label}</p>
                  <p className="text-[11px] text-muted-foreground">
                    Creada {formatDateTime(key.created_at)} ·{" "}
                    {key.last_used_at ? `Último uso ${formatDateTime(key.last_used_at)}` : "Sin uso"}{" "}
                    · {key.scopes.includes("write") ? "Lectura y escritura" : "Solo lectura"}
                  </p>
                </div>
                <span
                  className={
                    revoked
                      ? "rounded-full border border-border px-2 py-0.5 text-[10px] text-muted-foreground"
                      : "rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[10px] text-success"
                  }
                >
                  {revoked ? "Revocada" : "Activa"}
                </span>
                {!revoked ? (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="h-8 w-8 text-muted-foreground hover:text-destructive"
                    onClick={() => void revoke(key.id)}
                    aria-label={`Revocar ${key.label}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : null}
              </div>
            );
          })}
        </div>

        <div className="mt-4 rounded-lg border border-border/60 bg-muted/30 p-3">
          <p className="text-[11px] font-semibold text-foreground">Conector MCP para Claude</p>
          <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">
            {MCP_ENDPOINT}?key=TU_LLAVE
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            En Claude, abre Configuración → Conectores → Agregar conector personalizado y pega esa
            dirección completa. Herramientas: <span className="text-foreground">portal_overview</span>,{" "}
            <span className="text-foreground">portal_list_apps</span>,{" "}
            <span className="text-foreground">portal_list_agents</span>,{" "}
            <span className="text-foreground">portal_search_knowledge</span>,{" "}
            <span className="text-foreground">portal_create_document</span>,{" "}
            <span className="text-foreground">portal_create_task</span>.
          </p>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Las dos últimas escriben y exigen <span className="text-foreground">confirm: true</span>{" "}
            además de una llave con escritura.
          </p>
        </div>

        <div className="mt-3 rounded-lg border border-border/60 bg-muted/30 p-3">
          <p className="text-[11px] font-semibold text-foreground">API REST</p>
          <p className="mt-1 break-all font-mono text-[10px] text-muted-foreground">{ENDPOINT}</p>
          <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
            Acciones: <span className="text-foreground">ping</span>,{" "}
            <span className="text-foreground">overview</span>,{" "}
            <span className="text-foreground">apps.list</span>,{" "}
            <span className="text-foreground">agents.list</span>,{" "}
            <span className="text-foreground">knowledge.search</span>,{" "}
            <span className="text-foreground">knowledge.create</span>,{" "}
            <span className="text-foreground">task.create</span>.
          </p>
          <p className="mt-2 flex items-start gap-1.5 text-[11px] leading-relaxed text-warning">
            <ShieldAlert className="mt-0.5 h-3 w-3 shrink-0" />
            Con escritura, la llave opera con permisos de dueño. No la compartas ni la pegues en el
            chat; si se filtra, revócala y crea otra.
          </p>
        </div>
      </div>

      <Dialog open={Boolean(revealed)} onOpenChange={(open) => !open && setRevealed(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Llave creada</DialogTitle>
            <DialogDescription>
              Cópiala ahora. Por seguridad no se vuelve a mostrar y solo guardamos su huella.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Input readOnly value={revealed ?? ""} className="font-mono text-xs" />
              <Button
                size="icon"
                variant="outlineMuted"
                onClick={() => revealed && void copy(revealed, "Llave copiada")}
                aria-label="Copiar llave"
              >
                <Copy className="h-4 w-4" />
              </Button>
            </div>
            <div className="rounded-lg border border-border/60 bg-muted/30 p-3">
              <p className="text-[11px] font-semibold text-foreground">Prueba rápida</p>
              <pre className="mt-1 overflow-x-auto whitespace-pre-wrap break-all font-mono text-[10px] text-muted-foreground">
{`curl -X POST "${ENDPOINT}" \\
  -H "x-api-key: ${revealed ?? ""}" \\
  -H "Content-Type: application/json" \\
  -d '{"action":"overview"}'`}
              </pre>
            </div>
          </div>
          <DialogFooter>
            <Button onClick={() => setRevealed(null)}>Entendido</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
