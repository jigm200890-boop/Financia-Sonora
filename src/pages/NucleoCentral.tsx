import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowUpRight,
  BookMarked,
  Bot,
  CheckCircle2,
  Circle,
  ClipboardCopy,
  Cloud,
  ExternalLink,
  FileText,
  Fingerprint,
  FolderOpen,
  HardDrive,
  Hexagon,
  Layers,
  ListChecks,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Network,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  ShieldCheck,
  Table2,
  Target,
  Trash2,
  TriangleAlert,
  Pause,
  Play,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/auth-context";
import {
  insertMessage,
  useAgents,
  useAgreements,
  useApps,
  useAttachments,
  useBackupSteps,
  useCoreIdentity,
  useCoreRegistry,
  useSaveCoreRegistry,
  useCoreConversation,
  useDeleteAgreement,
  useDeleteObjective,
  useIntegrations,
  useKnowledgeItems,
  useObjectives,
  useSaveAgreement,
  useSaveCoreIdentity,
  useSaveDocument,
  useSaveObjective,
  useSaveTask,
  useSetBackupStepStatus,
  useTasks,
  useWorlds,
} from "@/hooks/use-portal-data";
import { PageHeader, SectionTitle } from "@/components/portal/layout-bits";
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
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { formatBytes, formatDate, formatDateTime, statusMeta } from "@/lib/portal-ui";
import { modelLabel } from "@/lib/ai-models";
import { useSpeechRecognition, useSpeechSynthesis } from "@/hooks/use-speech";
import { KNOWLEDGE_BUCKET } from "@/lib/portal-types";
import type {
  AgreementRow,
  AttachmentRow,
  BackupStepRow,
  CoreIdentityRow,
  MessageRow,
  ObjectiveRow,
} from "@/lib/portal-types";
import { cn } from "@/lib/utils";

const TABS = [
  { id: "mesa", label: "Mesa de trabajo", icon: MessageSquare },
  { id: "limpio", label: "Núcleo limpio", icon: Table2 },
  { id: "arquitectura", label: "Arquitectura", icon: Network },
  { id: "identidad", label: "Identidad", icon: Fingerprint },
  { id: "acuerdos", label: "Acuerdos", icon: ShieldCheck },
  { id: "objetivos", label: "Objetivos", icon: Target },
  { id: "documentos", label: "Documentos", icon: FolderOpen },
  { id: "drive", label: "Mi Drive", icon: Cloud },
  { id: "coordinacion", label: "Coordinación", icon: Layers },
  { id: "respaldo", label: "Respaldo", icon: HardDrive },
  { id: "limites", label: "Límites", icon: TriangleAlert },
] as const;

type TabId = (typeof TABS)[number]["id"];

const AGREEMENT_META: Record<string, { label: string; badge: string }> = {
  propuesta: { label: "Propuesta", badge: "border-info/40 bg-info/10 text-info" },
  acordado: { label: "Acordado", badge: "border-primary/40 bg-primary/10 text-primary" },
  en_vigor: { label: "En vigor", badge: "border-success/40 bg-success/10 text-success" },
  descartado: { label: "Descartado", badge: "border-border bg-muted/50 text-muted-foreground" },
};

function isReadableLink(link: string) {
  try {
    const url = new URL(link);
    if (url.hostname.endsWith("drive.google.com") || url.hostname.endsWith("docs.google.com")) {
      return true;
    }
    return /\.(pdf|docx|xlsx|pptx|txt|md|csv)$/i.test(url.pathname);
  } catch {
    return false;
  }
}

export default function NucleoCentral() {
  const { isAdmin, profile } = useAuth();
  const { data: worlds } = useWorlds();
  const { data: agents } = useAgents();
  const { data: objectives } = useObjectives();
  const { data: agreements } = useAgreements();
  const { data: tasks } = useTasks();
  const { data: items } = useKnowledgeItems();
  const { data: integrations } = useIntegrations();
  const { data: backupSteps } = useBackupSteps();
  const { data: identity } = useCoreIdentity();
  const saveIdentity = useSaveCoreIdentity();
  const [identitySection, setIdentitySection] = useState<CoreIdentityRow | null>(null);
  const [linea, setLinea] = useState<{
    linea?: string;
    total?: number;
    entradas?: Array<Record<string, unknown>>;
  } | null>(null);
  const [lineaError, setLineaError] = useState<string | null>(null);
  const [lineaLoading, setLineaLoading] = useState(false);
  const [lineaForm, setLineaForm] = useState({ asunto: "", resumen: "", etiquetas: "" });
  const [publishing, setPublishing] = useState(false);
  const setBackupStatus = useSetBackupStepStatus();
  const { data: coreConversation } = useCoreConversation();
  const { data: attachmentRows } = useAttachments(coreConversation?.id);
  const saveDocument = useSaveDocument();
  const saveTask = useSaveTask();
  const saveAgreement = useSaveAgreement();

  const [searchParams] = useSearchParams();
  const initialTab = TABS.some((entry) => entry.id === searchParams.get("tab"))
    ? (searchParams.get("tab") as TabId)
    : "mesa";
  const [tab, setTab] = useState<TabId>(initialTab);

  useEffect(() => {
    if (tab === "coordinacion" && !linea && !lineaLoading && !lineaError) {
      void loadLinea();
    }
  }, [tab, linea, lineaLoading, lineaError]);
  const [messages, setMessages] = useState<MessageRow[]>([]);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const {
    supported: micSupported,
    listening,
    error: micError,
    start: startMic,
    stop: stopMic,
    clearError: clearMicError,
  } = useSpeechRecognition((text) =>
    setInput((prev) => (prev ? `${prev} ${text}` : text)),
  );
  const {
    supported: ttsSupported,
    speaking,
    paused: speechPaused,
    speak,
    pause: pauseSpeech,
    resume: resumeSpeech,
  } = useSpeechSynthesis();

  useEffect(() => {
    if (micError) {
      toast.error(micError);
      clearMicError();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [micError]);

  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [attachments, setAttachments] = useState<AttachmentRow[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [error, setError] = useState<string | null>(null);
  const [objectiveDialog, setObjectiveDialog] = useState(false);
  const [editingObjective, setEditingObjective] = useState<ObjectiveRow | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [importForm, setImportForm] = useState({
    source: "ChatGPT",
    title: "",
    content: "",
  });
  const [agreementDialog, setAgreementDialog] = useState(false);
  const [editingAgreement, setEditingAgreement] = useState<AgreementRow | null>(null);
  const endRef = useRef<HTMLDivElement>(null);

  const entryText = (entry: Record<string, unknown>, keys: string[]) => {
    for (const key of keys) {
      const value = entry[key];
      if (typeof value === "string" && value.trim()) return value;
    }
    return "";
  };

  const worldName = (id: string | null) =>
    (worlds ?? []).find((world) => world.id === id)?.name ?? "Mundo";

  const coreWorld = useMemo(
    () => (worlds ?? []).find((world) => world.name === "Núcleo Central") ?? null,
    [worlds],
  );
  const atlas = useMemo(
    () => (agents ?? []).find((agent) => agent.name === "Atlas") ?? null,
    [agents],
  );

  const activeObjectives = (objectives ?? []).filter((objective) => objective.status === "activo");
  const inForceAgreements = (agreements ?? []).filter(
    (agreement) => agreement.status === "en_vigor",
  );
  const openTasks = (tasks ?? []).filter((task) => task.status !== "hecha");
  const coreDocs = (items ?? []).filter((item) => item.world_id === coreWorld?.id);

  useEffect(() => {
    if (!coreConversation) {
      setMessages([]);
      return;
    }
    let active = true;
    void supabase
      .from("portal_messages")
      .select("*")
      .eq("conversation_id", coreConversation.id)
      .order("created_at", { ascending: true })
      .then(({ data }) => {
        if (active) setMessages(data ?? []);
      });
    return () => {
      active = false;
    };
  }, [coreConversation]);

  useEffect(() => {
    setAttachments(attachmentRows ?? []);
  }, [attachmentRows]);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: "end" });
  }, [messages.length, sending]);

  async function loadLinea() {
    setLineaLoading(true);
    setLineaError(null);
    try {
      const { data, error } = await supabase.functions.invoke("linea-fs", {
        body: { action: "read" },
      });
      if (error) throw new Error(error.message);
      const payload = data as {
        ok?: boolean;
        data?: { ok?: boolean; linea?: string; total?: number; entradas?: Array<Record<string, unknown>>; error?: string };
        error?: string;
      };
      if (!payload?.ok || !payload?.data?.ok) {
        throw new Error(payload?.data?.error ?? payload?.error ?? "La línea no respondió.");
      }
      setLinea(payload.data);
    } catch (caught) {
      setLinea(null);
      setLineaError(caught instanceof Error ? caught.message : "No se pudo leer la línea.");
    } finally {
      setLineaLoading(false);
    }
  }

  async function publishLinea(event: React.FormEvent) {
    event.preventDefault();
    if (!lineaForm.asunto.trim() || !lineaForm.resumen.trim()) {
      toast.warning("Asunto y resumen son obligatorios.");
      return;
    }
    setPublishing(true);
    try {
      const { data, error } = await supabase.functions.invoke("linea-fs", {
        body: {
          action: "write",
          asunto: lineaForm.asunto.trim(),
          resumen: lineaForm.resumen.trim(),
          etiquetas: lineaForm.etiquetas.trim(),
        },
      });
      if (error) throw new Error(error.message);
      const payload = data as {
        ok?: boolean;
        data?: { ok?: boolean; error?: string };
        error?: string;
      };
      if (!payload?.ok || !payload?.data?.ok) {
        throw new Error(payload?.data?.error ?? payload?.error ?? "No se pudo publicar.");
      }
      toast.success("Publicado en la Línea Compartida FS");
      setLineaForm({ asunto: "", resumen: "", etiquetas: "" });
      await loadLinea();
    } catch (caught) {
      toast.error(caught instanceof Error ? caught.message : "No se pudo publicar.");
    } finally {
      setPublishing(false);
    }
  }

  if (!isAdmin) {
    return (
      <div className="panel mx-auto mt-10 flex max-w-lg flex-col items-center gap-3 p-8 text-center">
        <span className="grid h-11 w-11 place-items-center rounded-full border border-border bg-muted/50 text-muted-foreground">
          <Lock className="h-5 w-5" />
        </span>
        <p className="text-sm font-medium text-foreground">Espacio reservado al administrador</p>
        <p className="text-xs text-muted-foreground">
          El Núcleo Central contiene objetivos y acuerdos privados. Solo el administrador del portal
          puede abrirlo.
        </p>
      </div>
    );
  }

  async function processAttachment(
    file: File,
    conversationId: string,
    messageId: string,
  ): Promise<string> {
    if (file.size > 20 * 1024 * 1024) {
      toast.error(`${file.name} supera los 20 MB permitidos.`);
      return "";
    }
    const extension = file.name.split(".").pop()?.toLowerCase() ?? "bin";
    const path = `attachments/${conversationId}/${messageId}/${crypto.randomUUID()}.${extension}`;

    const upload = await supabase.storage
      .from(KNOWLEDGE_BUCKET)
      .upload(path, file, {
        contentType: file.type || "application/octet-stream",
        upsert: false,
      });
    if (upload.error) {
      toast.error(`${file.name}: ${upload.error.message}`);
      return "";
    }

    const item = await supabase
      .from("portal_knowledge_items")
      .insert({
        name: file.name,
        folder_id: null,
        world_id: coreWorld?.id ?? null,
        kind: "file",
        storage_path: path,
        mime_type: file.type || null,
        size_bytes: file.size,
      })
      .select("id")
      .single();
    if (item.error || !item.data) {
      toast.error(`${file.name}: no se pudo registrar en la biblioteca.`);
      return "";
    }

    let text = "";
    let status: "listo" | "error" = "error";
    let detail = "";

    const signed = await supabase.storage.from(KNOWLEDGE_BUCKET).createSignedUrl(path, 900);
    if (signed.data?.signedUrl) {
      const extraction = await supabase.functions.invoke("extract-document", {
        body: {
          url: signed.data.signedUrl,
          mimeType: file.type,
          fileName: file.name,
        },
      });
      const payload = extraction.data as { text?: string; error?: string; detail?: string };
      if (!extraction.error && payload?.text) {
        text = payload.text;
        status = "listo";
        detail = payload.detail ?? "";
      } else {
        detail = payload?.error ?? extraction.error?.message ?? "No se pudo leer el documento.";
      }
    } else {
      detail = "No se pudo generar el enlace de lectura.";
    }

    const attachment = await supabase
      .from("portal_attachments")
      .insert({
        item_id: item.data.id,
        conversation_id: conversationId,
        message_id: messageId,
        file_name: file.name,
        mime_type: file.type || null,
        size_bytes: file.size,
        storage_path: path,
        extracted_text: text || null,
        extraction_status: status,
        extraction_detail: detail || null,
      })
      .select("*")
      .single();

    if (attachment.data) {
      setAttachments((prev) => [...prev, attachment.data as AttachmentRow]);
    }
    if (status === "error") {
      toast.warning(`${file.name}: ${detail}`);
    }
    return text;
  }

  async function extractLinks(text: string): Promise<string> {
    const found = Array.from(
      new Set((text.match(/https?:\/\/[^\s<>"')]+/g) ?? []).filter(isReadableLink)),
    ).slice(0, 3);
    if (found.length === 0) return "";

    const parts: string[] = [];
    for (const link of found) {
      try {
        const { data } = await supabase.functions.invoke("extract-document", {
          body: { url: link },
        });
        const payload = data as { text?: string; error?: string };
        if (payload?.text) {
          parts.push(`### Enlace: ${link}\n${payload.text}`);
        } else if (payload?.error) {
          toast.warning(payload.error);
        }
      } catch {
        // Si el enlace no se puede leer, Atlas sigue con el resto del contexto.
      }
    }
    return parts.length ? `\n\n${parts.join("\n\n")}` : "";
  }

  async function handleSend() {
    const content = input.trim();
    if ((!content && pendingFiles.length === 0) || !coreConversation || !atlas) return;

    const messageId = crypto.randomUUID();
    const files = [...pendingFiles];
    const previous = messages;
    const userMessage: MessageRow = {
      id: messageId,
      conversation_id: coreConversation.id,
      agent_id: null,
      role: "user",
      content: content || "Documento adjunto",
      created_at: new Date().toISOString(),
    };

    setInput("");
    setPendingFiles([]);
    setMessages([...previous, userMessage]);
    setError(null);
    setSending(true);

    await insertMessage({
      id: messageId,
      conversationId: coreConversation.id,
      agentId: null,
      role: "user",
      content: userMessage.content,
    });

    try {
      let attachmentText = "";
      for (const file of files) {
        const extracted = await processAttachment(file, coreConversation.id, messageId);
        if (extracted) {
          attachmentText += `\n\n### ${file.name}\n${extracted}`;
        }
      }
      const linkText = await extractLinks(content);
      if (linkText) {
        attachmentText += linkText;
      }

      const identityContext = (identity ?? [])
        .filter((row) => row.status === "definido" && row.content)
        .map((row) => `## ${row.title}\n${row.content}`)
        .join("\n\n");

      let knowledge = identityContext;
      if (coreWorld) {
        const { data: hits } = await supabase.rpc("portal_search_documents", {
          p_query: content,
          p_world_id: coreWorld.id,
          p_limit: 4,
          p_item_ids: null,
        });
        const coreHits = (hits ?? []) as Array<{
          id: string;
          name: string;
          snippet: string;
          world_id: string | null;
        }>;
        const coreIds = coreHits.map((hit) => hit.id);

        let documents = coreHits
          .map((hit) => `### ${worldName(hit.world_id)} · ${hit.name}\n${hit.snippet}`)
          .join("\n\n");

        if (!documents) {
          const { data: recent } = await supabase
            .from("portal_knowledge_items")
            .select("name, content")
            .eq("world_id", coreWorld.id)
            .not("content", "is", null)
            .order("updated_at", { ascending: false })
            .limit(2);
          documents = (recent ?? [])
            .map((item) => `### ${worldName(coreWorld.id)} · ${item.name}\n${(item.content ?? "").slice(0, 700)}`)
            .join("\n\n");
        }

        let grantedDocs = "";
        if (atlas) {
          const { data: granted } = await supabase
            .from("portal_document_grants")
            .select("item_id")
            .eq("subject_type", "agent")
            .eq("subject_id", atlas.id)
            .is("revoked_at", null);
          const grantedIds = Array.from(
            new Set((granted ?? []).map((row) => row.item_id)),
          ).filter((id) => !coreIds.includes(id));

          if (grantedIds.length > 0) {
            const { data: grantedHits } = await supabase.rpc("portal_search_documents", {
              p_query: content,
              p_world_id: null,
              p_limit: 4,
              p_item_ids: grantedIds,
            });
            const matched = ((grantedHits ?? []) as Array<{
              name: string;
              snippet: string;
              world_id: string | null;
            }>)
              .map((hit) => `### ${worldName(hit.world_id)} · ${hit.name}\n${hit.snippet}`)
              .join("\n\n");

            if (matched) {
              grantedDocs = `DOCUMENTOS AUTORIZADOS PARA ATLAS\n${matched}`;
            } else {
              // Sin coincidencias: se envía el inicio real del documento autorizado,
              // nunca el de un documento que no esté autorizado.
              const { data: docs } = await supabase
                .from("portal_knowledge_items")
                .select("name, world_id, content")
                .in("id", grantedIds)
                .limit(4);

              const initial = (docs ?? [])
                .map((item) => {
                  const body = (item.content ?? "").trim();
                  return body
                    ? `### ${worldName(item.world_id)} · ${item.name}\n(fragmento inicial)\n${body.slice(0, 700)}`
                    : `### ${worldName(item.world_id)} · ${item.name}\n(documento sin texto extraído)`;
                })
                .join("\n\n");

              grantedDocs = initial
                ? `DOCUMENTOS AUTORIZADOS PARA ATLAS (sin coincidencia léxica; fragmento inicial)\n${initial}`
                : "";
            }
          }
        }
        let liveDirectory = "";
        try {
          const { data: appsPayload } = await supabase.functions.invoke("linea-fs", {
            body: { action: "apps" },
          });
          const apps = (appsPayload as { data?: { apps?: Array<Record<string, unknown>> } })
            ?.data?.apps;
          if (Array.isArray(apps) && apps.length > 0) {
            const lines = apps.slice(0, 20).map((app) => {
              const nombre = String(app.nombre ?? "");
              const plataforma = String(app.plataforma ?? "");
              const estado = String(app.estado ?? "");
              const enlace = typeof app.enlace === "string" ? app.enlace : "";
              return `- ${nombre} (${plataforma}) · ${estado}${enlace ? ` · ${enlace}` : ""}`;
            });
            liveDirectory = `DIRECTORIO VIVO DE APLICACIONES\n${lines.join("\n")}`;
          }
        } catch {
          // Si el directorio no responde, Atlas sigue con el resto del contexto.
        }

        knowledge = [identityContext, documents, grantedDocs, liveDirectory]
          .filter(Boolean)
          .join("\n\n");
      }

      const history = [
        ...previous.map((message) => ({ role: message.role, content: message.content })),
        {
          role: "user" as const,
          content: attachmentText
            ? `${userMessage.content}\n\nDOCUMENTOS ADJUNTOS${attachmentText}`
            : userMessage.content,
        },
      ];

      const { data, error: invokeError } = await supabase.functions.invoke("ai-matrix", {
        body: {
          model: atlas.model,
          agentName: "Atlas",
          responsibilities:
            "Dirección estratégica del Núcleo Central. Decides con el usuario, ordenas prioridades, registras acuerdos y detectas bloqueos. Si recibes documentos adjuntos, analízalos citando su nombre.",
          knowledge,
          messages: history,
        },
        headers: { "X-Session-ID": coreConversation.id },
      });
      if (invokeError) throw new Error(invokeError.message);
      const payload = data as { text?: string; error?: string };
      if (payload?.error) throw new Error(payload.error);
      if (!payload?.text) throw new Error("Atlas no devolvió texto.");

      const assistantMessage: MessageRow = {
        id: crypto.randomUUID(),
        conversation_id: coreConversation.id,
        agent_id: atlas.id,
        role: "assistant",
        content: payload.text,
        created_at: new Date().toISOString(),
      };
      setMessages((prev) => [...prev, assistantMessage]);
      await insertMessage({
        conversationId: coreConversation.id,
        agentId: atlas.id,
        role: "assistant",
        content: payload.text,
      });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Atlas no pudo responder.");
    } finally {
      setSending(false);
    }
  }

  function buildBrief() {
    const lines = [
      "BRIEF DE COORDINACIÓN — NÚCLEO CENTRAL",
      `Fecha: ${new Date().toLocaleString("es-MX")}`,
      "",
      "OBJETIVOS ACTIVOS",
      ...(activeObjectives.length
        ? activeObjectives.map(
            (objective) =>
              `- ${objective.title} (${objective.progress}%, ${objective.horizon})`,
          )
        : ["- Sin objetivos activos"]),
      "",
      "ACUERDOS EN VIGOR",
      ...(inForceAgreements.length
        ? inForceAgreements.map(
            (agreement) => `- ${agreement.title}: ${agreement.decision ?? ""}`,
          )
        : ["- Sin acuerdos registrados"]),
      "",
      `TAREAS ABIERTAS (${openTasks.length})`,
      ...(openTasks.length
        ? openTasks.slice(0, 10).map((task) => `- ${task.title} · ${task.assignee ?? "sin responsable"}`)
        : ["- Sin tareas abiertas"]),
      "",
      "INSTRUCCIÓN PARA EL AGENTE EXTERNO",
      "Devuelve: (1) riesgos, (2) siguiente acción concreta, (3) qué decisión requiere el usuario.",
    ];
    return lines.join("\n");
  }

  async function copyBrief() {
    try {
      await navigator.clipboard.writeText(buildBrief());
      toast.success("Brief copiado. Pégalo en ChatGPT, Claude o Base44.");
    } catch {
      toast.error("No se pudo copiar el brief.");
    }
  }

  return (
    <div>
      <PageHeader
        title="Núcleo Central"
        description="Nuestra base privada de operaciones: conversación, acuerdos, objetivos, documentos y coordinación con los agentes."
      >
        <Button variant="outlineMuted" onClick={() => void copyBrief()}>
          <ClipboardCopy className="h-4 w-4" />
          Copiar brief
        </Button>
        <Button variant="outlineMuted" onClick={() => setTab("limites")}>
          <TriangleAlert className="h-4 w-4" />
          Límites reales
        </Button>
      </PageHeader>

      <div className="mb-5 flex flex-wrap gap-1.5">
        {TABS.map((entry) => {
          const Icon = entry.icon;
          const active = tab === entry.id;
          return (
            <button
              key={entry.id}
              onClick={() => setTab(entry.id)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                active
                  ? "border-primary/40 bg-primary/10 text-primary"
                  : "border-border bg-card/60 text-muted-foreground hover:border-primary/30 hover:text-foreground",
              )}
            >
              <Icon className="h-3.5 w-3.5" />
              {entry.label}
            </button>
          );
        })}
      </div>

      {tab === "mesa" ? (
        <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
          <section className="panel flex h-[calc(100dvh-18rem)] min-h-[420px] flex-col overflow-hidden">
            <header className="flex items-center gap-3 border-b border-border/60 px-4 py-3">
              <span className="grid h-9 w-9 place-items-center rounded-md border border-violet-500/30 bg-gradient-to-br from-violet-500/25 to-fuchsia-600/10 text-[10px] font-bold text-violet-300">
                AT
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-foreground">Atlas</p>
                <p className="truncate text-[11px] text-muted-foreground">
                  {atlas ? `${atlas.provider} · ${modelLabel(atlas.model)}` : "Agente no registrado"} ·
                  contexto Núcleo Central
                </p>
              </div>
              <Button
                size="xs"
                variant="outlineMuted"
                onClick={() => setImportOpen(true)}
              >
                <Upload className="h-3.5 w-3.5" />
                Importar
              </Button>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-success/40 bg-success/10 px-2 py-0.5 text-[10px] text-success">
                <span className="h-1.5 w-1.5 rounded-full bg-success" />
                Privado
              </span>
            </header>

            <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-4 scrollbar-thin">
              {messages.length === 0 ? (
                <div className="mx-auto max-w-md pt-10 text-center">
                  <Hexagon className="mx-auto h-7 w-7 text-primary/70" />
                  <p className="mt-3 text-sm font-medium text-foreground">Mesa de trabajo privada</p>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    Todo lo que acuerdes aquí queda guardado con los objetivos y documentos del Núcleo
                    Central. Empieza por una prioridad.
                  </p>
                  <div className="mt-4 flex flex-wrap justify-center gap-1.5">
                    {[
                      "¿Cuál es la siguiente acción concreta?",
                      "Ordena los objetivos por impacto.",
                      "¿Qué está bloqueado hoy?",
                    ].map((hint) => (
                      <button
                        key={hint}
                        onClick={() => setInput(hint)}
                        className="rounded-full border border-border bg-card/60 px-2.5 py-1 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground"
                      >
                        {hint}
                      </button>
                    ))}
                  </div>
                </div>
              ) : null}

              {messages.map((message) =>
                message.role === "user" ? (
                  <div key={message.id} className="flex flex-col items-end gap-1.5">
                    <p className="max-w-[85%] rounded-lg rounded-br-sm bg-primary/15 px-3 py-2 text-[13px] leading-relaxed text-foreground">
                      {message.content}
                    </p>
                    {attachments
                      .filter((attachment) => attachment.message_id === message.id)
                      .map((attachment) => (
                        <span
                          key={attachment.id}
                          className="inline-flex max-w-[85%] items-center gap-2 rounded-md border border-border/70 bg-card/70 px-2 py-1 text-[10px] text-muted-foreground"
                        >
                          <FileText className="h-3 w-3 shrink-0" />
                          <span className="truncate">{attachment.file_name}</span>
                          <span className="shrink-0">
                            {formatBytes(attachment.size_bytes)}
                          </span>
                          {attachment.extraction_status === "listo" ? (
                            <CheckCircle2 className="h-3 w-3 shrink-0 text-success" />
                          ) : (
                            <TriangleAlert className="h-3 w-3 shrink-0 text-warning" />
                          )}
                        </span>
                      ))}
                  </div>
                ) : (
                  <div key={message.id} className="group space-y-1.5">
                    <p className="max-w-[92%] whitespace-pre-wrap rounded-lg rounded-bl-sm border border-border/60 bg-muted/40 px-3 py-2 text-[13px] leading-relaxed text-foreground">
                      {message.content}
                    </p>
                    <div className="flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-6 px-1.5 text-[10px]"
                        onClick={() => {
                          void saveDocument
                            .mutateAsync({
                              name: `Acuerdo de mesa · ${new Date().toLocaleDateString("es-MX")}`,
                              content: message.content,
                              folderId: null,
                              worldId: coreWorld?.id ?? null,
                            })
                            .then(() => toast.success("Guardado en el Núcleo Central"))
                            .catch((caught: unknown) =>
                              toast.error(
                                caught instanceof Error ? caught.message : "No se pudo guardar.",
                              ),
                            );
                        }}
                      >
                        <BookMarked className="h-3 w-3" />
                        Guardar documento
                      </Button>
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-6 px-1.5 text-[10px]"
                        onClick={() => {
                          void saveTask
                            .mutateAsync({
                              values: {
                                title: message.content.split("\n")[0].slice(0, 90),
                                description: message.content,
                                status: "pendiente",
                                priority: "media",
                                assignee: profile?.full_name ?? "Administrador",
                                agent_id: atlas?.id ?? null,
                              },
                            })
                            .then(() => toast.success("Tarea creada"))
                            .catch((caught: unknown) =>
                              toast.error(
                                caught instanceof Error ? caught.message : "No se pudo crear.",
                              ),
                            );
                        }}
                      >
                        <ListChecks className="h-3 w-3" />
                        Crear tarea
                      </Button>
                      {ttsSupported ? (
                        <Button
                          size="xs"
                          variant="ghost"
                          className="h-6 px-1.5 text-[10px]"
                          onClick={() => {
                            if (!speaking) {
                              speak(message.content);
                              return;
                            }
                            if (speechPaused) resumeSpeech();
                            else pauseSpeech();
                          }}
                        >
                          {!speaking ? (
                            <Volume2 className="h-3 w-3" />
                          ) : speechPaused ? (
                            <Play className="h-3 w-3" />
                          ) : (
                            <Pause className="h-3 w-3" />
                          )}
                          {!speaking ? "Escuchar" : speechPaused ? "Reanudar" : "Pausar"}
                        </Button>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-6 px-1.5 text-[10px]"
                        onClick={() => {
                          void navigator.clipboard
                            .writeText(message.content)
                            .then(() => toast.success("Respuesta copiada"))
                            .catch(() => toast.error("No se pudo copiar"));
                        }}
                      >
                        <ClipboardCopy className="h-3 w-3" />
                        Copiar
                      </Button>
                    </div>
                  </div>
                ),
              )}

              {sending ? (
                <div className="flex items-center gap-2 text-[11px] text-muted-foreground">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Atlas está trabajando…
                </div>
              ) : null}

              {error ? (
                <div className="flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
                  <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                  {error}
                </div>
              ) : null}
              <div ref={endRef} />
            </div>

            <div className="shrink-0 border-t border-border/60 p-3">
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.md"
                className="hidden"
                onChange={(event) => {
                  const selected = Array.from(event.target.files ?? []);
                  const accepted = selected.filter((file) => {
                    if (file.size > 20 * 1024 * 1024) {
                      toast.error(`${file.name} supera los 20 MB permitidos.`);
                      return false;
                    }
                    return true;
                  });
                  setPendingFiles((prev) => [...prev, ...accepted]);
                  if (fileInputRef.current) fileInputRef.current.value = "";
                }}
              />

              {pendingFiles.length > 0 ? (
                <div className="mb-2 flex flex-wrap gap-1.5">
                  {pendingFiles.map((file, index) => (
                    <span
                      key={`${file.name}-${index}`}
                      className="inline-flex items-center gap-1.5 rounded-md border border-border bg-muted/40 px-2 py-1 text-[10px] text-muted-foreground"
                    >
                      <FileText className="h-3 w-3" />
                      <span className="max-w-[180px] truncate">{file.name}</span>
                      <span>{formatBytes(file.size)}</span>
                      <button
                        onClick={() =>
                          setPendingFiles((prev) => prev.filter((_, position) => position !== index))
                        }
                        className="text-muted-foreground hover:text-destructive"
                        aria-label={`Quitar ${file.name}`}
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </span>
                  ))}
                </div>
              ) : null}

              <div className="flex items-end gap-2">
                <Button
                  type="button"
                  variant={listening ? "default" : "outlineMuted"}
                  size="icon"
                  className={cn("h-[52px] w-11 shrink-0", listening && "animate-pulse")}
                  onClick={() => (listening ? stopMic() : startMic())}
                  disabled={!micSupported}
                  title={
                    micSupported
                      ? listening
                        ? "Detener dictado"
                        : "Dictar por voz"
                      : "Este navegador no soporta dictado"
                  }
                  aria-label="Dictado por voz"
                >
                  <Mic className="h-4 w-4" />
                </Button>
                <Button
                  type="button"
                  variant="outlineMuted"
                  size="icon"
                  className="h-[52px] w-11 shrink-0"
                  onClick={() => fileInputRef.current?.click()}
                  title="Adjuntar documento (PDF, Word, Excel, PowerPoint, TXT · máx. 20 MB)"
                  aria-label="Adjuntar documento"
                >
                  <Paperclip className="h-4 w-4" />
                </Button>
                <Textarea
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      void handleSend();
                    }
                  }}
                  rows={2}
                  placeholder="Escribe a Atlas… (Enter envía, Shift+Enter salta línea)"
                  className="min-h-[52px] resize-none"
                  disabled={!atlas || !coreConversation}
                />
                <Button
                  className="h-[52px]"
                  onClick={() => void handleSend()}
                  disabled={
                    sending ||
                    (!input.trim() && pendingFiles.length === 0) ||
                    !atlas ||
                    !coreConversation
                  }
                >
                  <Send className="h-4 w-4" />
                  Enviar
                </Button>
              </div>
              <p className="mt-2 text-[10px] text-muted-foreground">
                Adjuntos: PDF, Word, Excel, PowerPoint o TXT · máx. 20 MB. El texto se extrae en el
                servidor y se envía solo a Atlas. Micrófono: dictado en español con permiso del
                navegador.
              </p>
              {!atlas || !coreConversation ? (
                <p className="mt-2 text-[11px] text-destructive">
                  Falta el agente Atlas o la mesa privada. Recarga la página o crea la conversación.
                </p>
              ) : null}
            </div>
          </section>

          <aside className="space-y-3">
            <div className="panel p-4">
              <SectionTitle title="Objetivos activos" count={activeObjectives.length} />
              <div className="space-y-3">
                {activeObjectives.slice(0, 3).map((objective) => (
                  <div key={objective.id}>
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-xs font-medium leading-snug text-foreground">
                        {objective.title}
                      </p>
                      <span className="shrink-0 text-[10px] text-muted-foreground">
                        {objective.progress}%
                      </span>
                    </div>
                    <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary"
                        style={{ width: `${objective.progress}%` }}
                      />
                    </div>
                  </div>
                ))}
                {activeObjectives.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">Sin objetivos activos.</p>
                ) : null}
              </div>
              <Button
                size="xs"
                variant="outlineMuted"
                className="mt-3 w-full"
                onClick={() => setTab("objetivos")}
              >
                Ver objetivos
                <ArrowUpRight className="h-3 w-3" />
              </Button>
            </div>

            <div className="panel p-4">
              <SectionTitle title="Acuerdos en vigor" count={inForceAgreements.length} />
              <div className="space-y-2">
                {inForceAgreements.slice(0, 3).map((agreement) => (
                  <div key={agreement.id} className="flex items-start gap-2">
                    <ShieldCheck className="mt-0.5 h-3 w-3 shrink-0 text-success" />
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      {agreement.title}
                    </p>
                  </div>
                ))}
                {inForceAgreements.length === 0 ? (
                  <p className="text-[11px] text-muted-foreground">Sin acuerdos en vigor.</p>
                ) : null}
              </div>
              <Button
                size="xs"
                variant="outlineMuted"
                className="mt-3 w-full"
                onClick={() => setTab("acuerdos")}
              >
                Ver acuerdos
                <ArrowUpRight className="h-3 w-3" />
              </Button>
            </div>

            <div className="panel p-4">
              <SectionTitle title="Tareas abiertas" count={openTasks.length} />
              <div className="space-y-2">
                {openTasks.slice(0, 3).map((task) => (
                  <div key={task.id} className="flex items-start gap-2">
                    <span
                      className={cn(
                        "mt-1 h-1.5 w-1.5 shrink-0 rounded-full",
                        task.priority === "alta"
                          ? "bg-destructive"
                          : task.priority === "media"
                            ? "bg-warning"
                            : "bg-muted-foreground",
                      )}
                    />
                    <p className="text-[11px] leading-relaxed text-muted-foreground">{task.title}</p>
                  </div>
                ))}
              </div>
              <Button asChild size="xs" variant="outlineMuted" className="mt-3 w-full">
                <Link to="/tareas">
                  Abrir tablero
                  <ArrowUpRight className="h-3 w-3" />
                </Link>
              </Button>
            </div>
          </aside>
        </div>
      ) : null}

      {tab === "arquitectura" ? (
        <section className="space-y-3">
          <div className="panel overflow-x-auto p-3">
            <img
              src="/arquitectura-financia-sonora.svg"
              alt="Diagrama de arquitectura de Financia Sonora: centro de trabajo único, núcleo central, Hércules y Base44"
              className="w-full min-w-[900px]"
            />
          </div>
          <div className="panel flex flex-wrap items-center justify-between gap-3 p-4">
            <p className="max-w-2xl text-xs leading-relaxed text-muted-foreground">
              Versión corregida del diagrama: mismo esqueleto, con el portal de acceso único en su
              lugar real, «WEB» en vez de «WEP» y PrestaPro frente a PrestaCore.
            </p>
            <Button asChild size="sm" variant="outlineMuted">
              <a href="/arquitectura-financia-sonora.svg" download>
                <ArrowUpRight className="h-3.5 w-3.5" />
                Descargar SVG
              </a>
            </Button>
          </div>
        </section>
      ) : null}

      {tab === "limpio" ? <CleanCorePanel /> : null}

      {tab === "identidad" ? (
        <IdentityPanel
          rows={identity ?? []}
          onEdit={(row) => setIdentitySection(row)}
        />
      ) : null}

      {tab === "acuerdos" ? (
        <section>
          <SectionTitle
            title="Acuerdos"
            count={(agreements ?? []).length}
            action={
              <Button
                size="xs"
                onClick={() => {
                  setEditingAgreement(null);
                  setAgreementDialog(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Nuevo acuerdo
              </Button>
            }
          />
          <div className="space-y-2">
            {(agreements ?? []).map((agreement) => {
              const meta = AGREEMENT_META[agreement.status] ?? AGREEMENT_META.propuesta;
              return (
                <article key={agreement.id} className="panel p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-sm font-semibold text-foreground">{agreement.title}</h3>
                        <span
                          className={cn(
                            "rounded-full border px-2 py-0.5 text-[10px] font-medium",
                            meta.badge,
                          )}
                        >
                          {meta.label}
                        </span>
                      </div>
                      {agreement.decision ? (
                        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                          {agreement.decision}
                        </p>
                      ) : null}
                      <p className="mt-1 text-[10px] text-muted-foreground">
                        {formatDate(agreement.decided_at)}
                      </p>
                    </div>
                    <div className="flex gap-1">
                      <Select
                        value={agreement.status}
                        onValueChange={(value) => {
                          void saveAgreement
                            .mutateAsync({
                              id: agreement.id,
                              values: {
                                title: agreement.title,
                                decision: agreement.decision,
                                status: value,
                                decided_at: agreement.decided_at,
                                world_id: agreement.world_id,
                              },
                            })
                            .then(() => toast.success("Estado del acuerdo actualizado"))
                            .catch((caught: unknown) =>
                              toast.error(
                                caught instanceof Error ? caught.message : "No se pudo actualizar.",
                              ),
                            );
                        }}
                      >
                        <SelectTrigger className="h-8 w-[130px] text-[11px]">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="propuesta">Propuesta</SelectItem>
                          <SelectItem value="acordado">Acordado</SelectItem>
                          <SelectItem value="en_vigor">En vigor</SelectItem>
                          <SelectItem value="descartado">Descartado</SelectItem>
                        </SelectContent>
                      </Select>
                      <Button
                        size="icon"
                        variant="ghost"
                        className="h-8 w-8"
                        onClick={() => {
                          setEditingAgreement(agreement);
                          setAgreementDialog(true);
                        }}
                        aria-label="Editar acuerdo"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </Button>
                      <DeleteAgreementButton id={agreement.id} />
                    </div>
                  </div>
                </article>
              );
            })}
            {(agreements ?? []).length === 0 ? (
              <p className="panel px-4 py-8 text-center text-xs text-muted-foreground">
                Sin acuerdos registrados.
              </p>
            ) : null}
          </div>
        </section>
      ) : null}

      {tab === "objetivos" ? (
        <section>
          <SectionTitle
            title="Objetivos"
            count={(objectives ?? []).length}
            action={
              <Button
                size="xs"
                onClick={() => {
                  setEditingObjective(null);
                  setObjectiveDialog(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                Nuevo objetivo
              </Button>
            }
          />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {(objectives ?? []).map((objective) => (
              <article key={objective.id} className="panel flex h-full flex-col p-4">
                <div className="flex items-start justify-between gap-2">
                  <h3 className="text-sm font-semibold leading-snug text-foreground">
                    {objective.title}
                  </h3>
                  <span
                    className={cn(
                      "shrink-0 rounded-full border px-2 py-0.5 text-[10px]",
                      objective.status === "activo"
                        ? "border-primary/40 bg-primary/10 text-primary"
                        : objective.status === "logrado"
                          ? "border-success/40 bg-success/10 text-success"
                          : "border-border bg-muted/50 text-muted-foreground",
                    )}
                  >
                    {objective.status === "activo"
                      ? "Activo"
                      : objective.status === "logrado"
                        ? "Logrado"
                        : "Pausado"}
                  </span>
                </div>
                {objective.description ? (
                  <p className="mt-2 text-[11px] leading-relaxed text-muted-foreground">
                    {objective.description}
                  </p>
                ) : null}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-[10px] text-muted-foreground">
                    <span className="uppercase tracking-wider">{objective.horizon}</span>
                    <span>{objective.progress}%</span>
                  </div>
                  <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-primary"
                      style={{ width: `${objective.progress}%` }}
                    />
                  </div>
                </div>
                <p className="mt-2 text-[10px] text-muted-foreground">
                  {objective.due_date
                    ? `Fecha objetivo: ${formatDate(objective.due_date)}`
                    : "Sin fecha objetivo"}
                </p>
                <div className="mt-auto flex items-center gap-1 pt-3">
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      setEditingObjective(objective);
                      setObjectiveDialog(true);
                    }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                    Editar
                  </Button>
                  <DeleteObjectiveButton id={objective.id} />
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {tab === "documentos" ? (
        <section>
          <SectionTitle
            title="Documentación del Núcleo"
            count={coreDocs.length}
            action={
              <Button asChild size="xs" variant="outlineMuted">
                <Link to={`/conocimiento?world=${coreWorld?.id ?? ""}`}>
                  Abrir en Conocimiento
                  <ArrowUpRight className="h-3.5 w-3.5" />
                </Link>
              </Button>
            }
          />
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {coreDocs.map((item) => (
              <Link
                key={item.id}
                to={`/conocimiento?world=${coreWorld?.id ?? ""}`}
                className="panel flex items-start gap-3 p-4 transition-colors hover:border-primary/40"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-md border border-primary/30 bg-primary/10 text-primary">
                  <FileText className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="line-clamp-2 text-sm font-medium leading-snug text-foreground">
                    {item.name}
                  </p>
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {formatDateTime(item.updated_at)}
                  </p>
                </div>
              </Link>
            ))}
          </div>
          {coreDocs.length === 0 ? (
            <div className="panel px-4 py-8 text-center text-xs text-muted-foreground">
              Todavía no hay documentos en este mundo. Crea el primero desde Conocimiento.
            </div>
          ) : null}
        </section>
      ) : null}

      {tab === "coordinacion" ? (
        <section className="space-y-4">
          <div className="panel flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-sm font-medium text-foreground">Brief de coordinación</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Un solo texto con objetivos, acuerdos y tareas para pegar en ChatGPT, Claude o Base44.
              </p>
            </div>
            <Button onClick={() => void copyBrief()}>
              <ClipboardCopy className="h-4 w-4" />
              Copiar brief
            </Button>
          </div>

          <div className="grid gap-3 lg:grid-cols-2">
            <div className="panel p-4">
              <div className="flex items-center gap-2">
                <Bot className="h-4 w-4 text-violet-300" />
                <p className="text-sm font-semibold text-foreground">Atlas (interno)</p>
              </div>
              <p className="mt-1 text-[11px] text-muted-foreground">
                {atlas
                  ? `${atlas.provider} · ${modelLabel(atlas.model)} · acceso al Núcleo Central`
                  : "Agente no registrado"}
              </p>
              <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                Responsable de ordenar prioridades, registrar acuerdos y detectar bloqueos. Se le
                consulta en la Mesa de trabajo.
              </p>
            </div>

            {[
              {
                name: "ChatGPT",
                status: "Externo, sin conexión API",
                detail:
                  "Se coordina copiando el brief y pegando su respuesta como propuesta. No hay acceso automático a tu cuenta.",
              },
              {
                name: "Claude",
                status: "Externo, sin conexión API",
                detail:
                  "Útil para análisis largo y revisión de documentos. La respuesta se archiva como propuesta hasta que la apruebes.",
              },
              {
                name: "Base44",
                status: "Plataforma de aplicaciones",
                detail:
                  "Sus apps se abren y verifican desde Aplicaciones. Sin una API autorizada no se leen datos de la plataforma.",
              },
            ].map((external) => (
              <div key={external.name} className="panel p-4">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-semibold text-foreground">{external.name}</p>
                  <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground">
                    {external.status}
                  </span>
                </div>
                <p className="mt-2 text-xs leading-relaxed text-muted-foreground">
                  {external.detail}
                </p>
              </div>
            ))}
          </div>

          <div className="panel p-4">
            <SectionTitle title="Brief que se copia" />
            <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap rounded-md border border-border bg-muted/30 p-3 text-[11px] leading-relaxed text-muted-foreground scrollbar-thin">
              {buildBrief()}
            </pre>
          </div>

          <div className="panel p-4">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div>
                <p className="text-sm font-semibold text-foreground">Línea Compartida FS</p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {linea?.linea ?? "Conexión con Base44"} · {linea?.total ?? 0} entradas
                </p>
              </div>
              <Button
                size="xs"
                variant="outlineMuted"
                onClick={() => void loadLinea()}
                disabled={lineaLoading}
              >
                <RefreshCw className={cn("h-3.5 w-3.5", lineaLoading && "animate-spin")} />
                Actualizar
              </Button>
            </div>

            {lineaError ? (
              <div className="mt-3 flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
                <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
                {lineaError}
              </div>
            ) : null}

            {lineaLoading && !linea ? (
              <p className="mt-3 flex items-center gap-2 text-[11px] text-muted-foreground">
                <Loader2 className="h-3 w-3 animate-spin" />
                Leyendo la línea…
              </p>
            ) : null}

            <div className="mt-3 max-h-64 space-y-2 overflow-y-auto scrollbar-thin">
              {(linea?.entradas ?? []).map((entrada, index) => (
                <article
                  key={String(entrada.id ?? index)}
                  className="rounded-md border border-border/70 bg-muted/20 px-3 py-2"
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <p className="text-xs font-medium text-foreground">
                      {entryText(entrada, ["asunto", "title", "titulo"]) || "Sin asunto"}
                    </p>
                    <span className="shrink-0 text-[10px] text-muted-foreground">
                      {entryText(entrada, ["fecha", "created_at", "fecha_creacion"])}
                    </span>
                  </div>
                  <p className="mt-1 line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                    {entryText(entrada, ["resumen", "summary", "detalle"])}
                  </p>
                  <p className="mt-1 text-[10px] text-muted-foreground/80">
                    {entryText(entrada, ["agente", "agent", "autor"])}
                    {entryText(entrada, ["etiquetas", "tags"])
                      ? ` · ${entryText(entrada, ["etiquetas", "tags"])}`
                      : ""}
                  </p>
                </article>
              ))}
              {linea && (linea.entradas ?? []).length === 0 ? (
                <p className="text-[11px] text-muted-foreground">La línea está vacía.</p>
              ) : null}
            </div>

            <form onSubmit={publishLinea} className="mt-3 space-y-2 border-t border-border/60 pt-3">
              <p className="text-[11px] font-medium text-foreground">Publicar como Atlas (ENTER)</p>
              <Input
                value={lineaForm.asunto}
                onChange={(event) => setLineaForm({ ...lineaForm, asunto: event.target.value })}
                placeholder="Asunto"
                className="h-8 text-[11px]"
              />
              <Textarea
                value={lineaForm.resumen}
                onChange={(event) => setLineaForm({ ...lineaForm, resumen: event.target.value })}
                placeholder="Resumen"
                rows={2}
                className="text-[11px]"
              />
              <div className="flex gap-2">
                <Input
                  value={lineaForm.etiquetas}
                  onChange={(event) =>
                    setLineaForm({ ...lineaForm, etiquetas: event.target.value })
                  }
                  placeholder="Etiquetas separadas por coma"
                  className="h-8 flex-1 text-[11px]"
                />
                <Button type="submit" size="sm" disabled={publishing}>
                  {publishing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
                  Publicar
                </Button>
              </div>
              <p className="text-[10px] text-muted-foreground">
                Publicación manual. Nada se envía automáticamente.
              </p>
            </form>
          </div>

          <div className="panel p-4">
            <SectionTitle title="Integraciones registradas" count={(integrations ?? []).length} />
            <div className="space-y-2">
              {(integrations ?? []).map((integration) => (
                <div
                  key={integration.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-border/60 px-3 py-2"
                >
                  <div>
                    <p className="text-xs font-medium text-foreground">{integration.name}</p>
                    <p className="text-[10px] text-muted-foreground">{integration.kind}</p>
                  </div>
                  <span
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[10px]",
                      integration.status === "active"
                        ? "border-success/40 bg-success/10 text-success"
                        : "border-warning/40 bg-warning/10 text-warning",
                    )}
                  >
                    {integration.status === "active" ? "Activa" : "Pendiente"}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </section>
      ) : null}

      {tab === "drive" ? <DrivePanel /> : null}

      {tab === "respaldo" ? (
        <BackupPanel
          worldId={coreWorld?.id ?? null}
          steps={backupSteps ?? []}
          onToggle={(id, status) =>
            void setBackupStatus
              .mutateAsync({ id, status })
              .then(() => toast.success("Avance del respaldo actualizado"))
              .catch((caught: unknown) =>
                toast.error(caught instanceof Error ? caught.message : "No se pudo actualizar."),
              )
          }
        />
      ) : null}

      {tab === "limites" ? <LimitsPanel openTasks={openTasks.length} /> : null}

      <IdentityDialog
        row={identitySection}
        onOpenChange={(open) => {
          if (!open) setIdentitySection(null);
        }}
        onSave={(section, content) => {
          void saveIdentity
            .mutateAsync({ section, content })
            .then(() => {
              toast.success(
                content.trim() ? "Sección guardada" : "Sección marcada como pendiente",
              );
              setIdentitySection(null);
            })
            .catch((caught: unknown) =>
              toast.error(caught instanceof Error ? caught.message : "No se pudo guardar."),
            );
        }}
        saving={saveIdentity.isPending}
      />

      <Dialog open={importOpen} onOpenChange={setImportOpen}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Importar conversación externa</DialogTitle>
            <DialogDescription>
              Pega la conversación de ChatGPT, Claude o Base44. Se guarda como documento del Núcleo
              Central y Atlas puede usarla como contexto.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label>Origen</Label>
                <Select
                  value={importForm.source}
                  onValueChange={(value) => setImportForm({ ...importForm, source: value })}
                >
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ChatGPT">ChatGPT</SelectItem>
                    <SelectItem value="Claude">Claude</SelectItem>
                    <SelectItem value="Base44">Base44</SelectItem>
                    <SelectItem value="Otro">Otro</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="import-title">Título</Label>
                <Input
                  id="import-title"
                  value={importForm.title}
                  onChange={(event) =>
                    setImportForm({ ...importForm, title: event.target.value })
                  }
                  placeholder="Conversación sobre estructura de crédito"
                />
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="import-content">Conversación</Label>
              <Textarea
                id="import-content"
                value={importForm.content}
                onChange={(event) =>
                  setImportForm({ ...importForm, content: event.target.value })
                }
                rows={10}
                className="font-mono text-[12px]"
                placeholder="Pega aquí el texto completo…"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setImportOpen(false)}>
              Cancelar
            </Button>
            <Button
              disabled={saveDocument.isPending || !importForm.content.trim()}
              onClick={() => {
                void saveDocument
                  .mutateAsync({
                    name: `${importForm.title.trim() || "Conversación externa"} · ${importForm.source}`,
                    content: importForm.content,
                    folderId: null,
                    worldId: coreWorld?.id ?? null,
                    tags: ["conversación externa", importForm.source],
                  })
                  .then(() => {
                    toast.success("Conversación registrada en el Núcleo Central");
                    setImportOpen(false);
                    setImportForm({ source: importForm.source, title: "", content: "" });
                  })
                  .catch((caught: unknown) =>
                    toast.error(
                      caught instanceof Error ? caught.message : "No se pudo guardar.",
                    ),
                  );
              }}
            >
              {saveDocument.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar conversación
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ObjectiveDialog
        open={objectiveDialog}
        onOpenChange={(open) => {
          setObjectiveDialog(open);
          if (!open) setEditingObjective(null);
        }}
        objective={editingObjective}
        worldId={coreWorld?.id ?? null}
      />

      <AgreementDialog
        open={agreementDialog}
        onOpenChange={(open) => {
          setAgreementDialog(open);
          if (!open) setEditingAgreement(null);
        }}
        agreement={editingAgreement}
        worldId={coreWorld?.id ?? null}
      />
    </div>
  );
}

function DeleteObjectiveButton({ id }: { id: string }) {
  const remove = useDeleteObjective();
  return (
    <Button
      size="icon"
      variant="ghost"
      className="h-8 w-8 text-muted-foreground hover:text-destructive"
      onClick={() => {
        if (!window.confirm("¿Eliminar este objetivo?")) return;
        void remove
          .mutateAsync(id)
          .then(() => toast.success("Objetivo eliminado"))
          .catch((caught: unknown) =>
            toast.error(caught instanceof Error ? caught.message : "No se pudo eliminar."),
          );
      }}
      aria-label="Eliminar objetivo"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

function DeleteAgreementButton({ id }: { id: string }) {
  const remove = useDeleteAgreement();
  return (
    <Button
      size="icon"
      variant="ghost"
      className="h-8 w-8 text-muted-foreground hover:text-destructive"
      onClick={() => {
        if (!window.confirm("¿Eliminar este acuerdo?")) return;
        void remove
          .mutateAsync(id)
          .then(() => toast.success("Acuerdo eliminado"))
          .catch((caught: unknown) =>
            toast.error(caught instanceof Error ? caught.message : "No se pudo eliminar."),
          );
      }}
      aria-label="Eliminar acuerdo"
    >
      <Trash2 className="h-3.5 w-3.5" />
    </Button>
  );
}

function ObjectiveDialog({
  open,
  onOpenChange,
  objective,
  worldId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  objective: ObjectiveRow | null;
  worldId: string | null;
}) {
  const save = useSaveObjective();
  const [form, setForm] = useState({
    title: "",
    description: "",
    horizon: "corto",
    status: "activo",
    progress: 0,
    dueDate: "",
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      title: objective?.title ?? "",
      description: objective?.description ?? "",
      horizon: objective?.horizon ?? "corto",
      status: objective?.status ?? "activo",
      progress: objective?.progress ?? 0,
      dueDate: objective?.due_date ?? "",
    });
  }, [open, objective]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError("El título es obligatorio.");
      return;
    }
    try {
      await save.mutateAsync({
        id: objective?.id,
        values: {
          title: form.title.trim(),
          description: form.description.trim() || null,
          horizon: form.horizon,
          status: form.status,
          progress: Math.max(0, Math.min(100, Number(form.progress) || 0)),
          due_date: form.dueDate || null,
          world_id: objective?.world_id ?? worldId,
        },
      });
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo guardar.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{objective ? "Editar objetivo" : "Nuevo objetivo"}</DialogTitle>
          <DialogDescription>
            Un objetivo con horizonte y avance real. Se revisa en la Mesa de trabajo.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="objective-title">Título</Label>
            <Input
              id="objective-title"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="objective-description">Descripción</Label>
            <Textarea
              id="objective-description"
              value={form.description}
              onChange={(event) => setForm({ ...form, description: event.target.value })}
              rows={2}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Horizonte</Label>
              <Select
                value={form.horizon}
                onValueChange={(value) => setForm({ ...form, horizon: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="corto">Corto plazo</SelectItem>
                  <SelectItem value="medio">Medio plazo</SelectItem>
                  <SelectItem value="largo">Largo plazo</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Estado</Label>
              <Select
                value={form.status}
                onValueChange={(value) => setForm({ ...form, status: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="activo">Activo</SelectItem>
                  <SelectItem value="pausado">Pausado</SelectItem>
                  <SelectItem value="logrado">Logrado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="objective-progress">Avance (%)</Label>
              <Input
                id="objective-progress"
                type="number"
                min={0}
                max={100}
                value={form.progress}
                onChange={(event) => setForm({ ...form, progress: Number(event.target.value) })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="objective-due">Fecha objetivo</Label>
              <Input
                id="objective-due"
                type="date"
                value={form.dueDate}
                onChange={(event) => setForm({ ...form, dueDate: event.target.value })}
              />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar objetivo
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function AgreementDialog({
  open,
  onOpenChange,
  agreement,
  worldId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  agreement: AgreementRow | null;
  worldId: string | null;
}) {
  const save = useSaveAgreement();
  const [form, setForm] = useState({
    title: "",
    decision: "",
    status: "propuesta",
    decidedAt: new Date().toISOString().slice(0, 10),
  });
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setForm({
      title: agreement?.title ?? "",
      decision: agreement?.decision ?? "",
      status: agreement?.status ?? "propuesta",
      decidedAt: agreement?.decided_at ?? new Date().toISOString().slice(0, 10),
    });
  }, [open, agreement]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    if (!form.title.trim()) {
      setError("El título es obligatorio.");
      return;
    }
    try {
      await save.mutateAsync({
        id: agreement?.id,
        values: {
          title: form.title.trim(),
          decision: form.decision.trim() || null,
          status: form.status,
          decided_at: form.decidedAt,
          world_id: agreement?.world_id ?? worldId,
        },
      });
      onOpenChange(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "No se pudo guardar.");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{agreement ? "Editar acuerdo" : "Nuevo acuerdo"}</DialogTitle>
          <DialogDescription>
            Un acuerdo es una decisión con fecha. Cambiar su estado deja rastro del avance.
          </DialogDescription>
        </DialogHeader>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="agreement-title">Título</Label>
            <Input
              id="agreement-title"
              value={form.title}
              onChange={(event) => setForm({ ...form, title: event.target.value })}
              required
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="agreement-decision">Decisión</Label>
            <Textarea
              id="agreement-decision"
              value={form.decision}
              onChange={(event) => setForm({ ...form, decision: event.target.value })}
              rows={3}
            />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Estado</Label>
              <Select
                value={form.status}
                onValueChange={(value) => setForm({ ...form, status: value })}
              >
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="propuesta">Propuesta</SelectItem>
                  <SelectItem value="acordado">Acordado</SelectItem>
                  <SelectItem value="en_vigor">En vigor</SelectItem>
                  <SelectItem value="descartado">Descartado</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="agreement-date">Fecha</Label>
              <Input
                id="agreement-date"
                type="date"
                value={form.decidedAt}
                onChange={(event) => setForm({ ...form, decidedAt: event.target.value })}
              />
            </div>
          </div>
          {error ? <p className="text-xs text-destructive">{error}</p> : null}
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={save.isPending}>
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar acuerdo
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function CleanCorePanel() {
  const { data: registry } = useCoreRegistry();
  const { data: portalApps } = useApps();
  const save = useSaveCoreRegistry();
  const [apps, setApps] = useState<Array<Record<string, unknown>>>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<string | null>(null);
  const [editing, setEditing] = useState<{
    key: string;
    name: string;
    credits: string;
    health: string;
    note: string;
    hidden: boolean;
  } | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const { data, error: invokeError } = await supabase.functions.invoke("linea-fs", {
        body: { action: "apps" },
      });
      if (invokeError) throw new Error(invokeError.message);
      const payload = data as {
        ok?: boolean;
        data?: { apps?: Array<Record<string, unknown>>; actualizado?: string; error?: string };
      };
      if (!payload?.ok || !payload.data?.apps) {
        throw new Error(payload?.data?.error ?? "El directorio vivo no respondió.");
      }
      setApps(payload.data.apps);
      setUpdated(payload.data.actualizado ?? new Date().toISOString());
    } catch (caught) {
      setApps([]);
      setError(caught instanceof Error ? caught.message : "No se pudo leer el directorio.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void load();
  }, []);

  const byKey = useMemo(
    () => new Map((registry ?? []).map((row) => [row.app_key, row])),
    [registry],
  );

  const rows = useMemo(() => {
    const merged: Array<{
      name: string;
      key: string;
      platform: string;
      status: string;
      url: string | null;
      note: string;
    }> = [];
    const seen = new Set<string>();

    for (const app of apps) {
      const name = String(app.nombre ?? app.name ?? "Sin nombre");
      const key = name.toLowerCase().trim();
      seen.add(key);
      merged.push({
        name,
        key,
        platform: String(app.plataforma ?? ""),
        status: String(app.estado ?? ""),
        url: typeof app.enlace === "string" ? app.enlace : null,
        note: typeof app.nota === "string" ? app.nota : "",
      });
    }

    // Los núcleos y apps del portal que no estén en el directorio de Base44
    // también entran: NEXO, Centro de Control y las demás fichas propias.
    for (const app of portalApps ?? []) {
      const key = app.name.toLowerCase().trim();
      if (seen.has(key)) continue;
      seen.add(key);
      merged.push({
        name: app.name,
        key,
        platform: app.platform,
        status: statusMeta(app.status).label,
        url: app.app_url,
        note: app.summary ?? "",
      });
    }

    return merged
      .map((row) => ({ ...row, reg: byKey.get(row.key) }))
      .filter((row) => !row.reg?.hidden)
      .sort((a, b) => {
        const orderA = a.reg?.sort_order ?? 999;
        const orderB = b.reg?.sort_order ?? 999;
        if (orderA !== orderB) return orderA - orderB;
        return a.name.localeCompare(b.name);
      });
  }, [apps, portalApps, byKey]);

  return (
    <section className="space-y-3">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-foreground">Núcleo Central Operativo</p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              {rows.length} aplicaciones visibles
              {updated ? ` · actualizado ${formatDateTime(updated)}` : ""}
            </p>
            <p className="mt-1 text-[11px] text-muted-foreground">
              Solo lectura sobre las apps: aquí se abre y se enlaza, no se modifica nada por dentro.
            </p>
          </div>
          <Button size="xs" variant="outlineMuted" onClick={() => void load()} disabled={loading}>
            <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
            Actualizar
          </Button>
        </div>
        {error ? (
          <div className="mt-2 flex items-start gap-1.5 rounded-md border border-destructive/40 bg-destructive/10 px-2.5 py-2 text-[11px] text-destructive">
            <TriangleAlert className="mt-0.5 h-3 w-3 shrink-0" />
            {error}
          </div>
        ) : null}
      </div>

      <div className="panel overflow-x-auto">
        <table className="w-full min-w-[760px] text-left text-xs">
          <thead>
            <tr className="border-b border-border/70 text-[10px] uppercase tracking-[0.12em] text-muted-foreground">
              <th className="px-3 py-2.5 font-semibold">Aplicación</th>
              <th className="px-3 py-2.5 font-semibold">Plataforma</th>
              <th className="px-3 py-2.5 font-semibold">Estado</th>
              <th className="px-3 py-2.5 font-semibold">Créditos</th>
              <th className="px-3 py-2.5 font-semibold">Salud</th>
              <th className="px-3 py-2.5 font-semibold">Acciones</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ name, key, platform, status, url, note, reg }) => {
              const enlace = url;
              const plataforma = platform;
              const estado = status;
              const nota = reg?.note ?? note;
              return (
                <tr key={key} className="border-b border-border/40 align-top last:border-0">
                  <td className="px-3 py-2.5">
                    <p className="text-[12px] font-medium text-foreground">{name}</p>
                    {nota ? (
                      <p className="mt-0.5 text-[10px] leading-relaxed text-muted-foreground">
                        {nota}
                      </p>
                    ) : null}
                  </td>
                  <td className="px-3 py-2.5 text-[11px] text-muted-foreground">{plataforma}</td>
                  <td className="px-3 py-2.5">
                    <span
                      className={cn(
                        "rounded-full border px-2 py-0.5 text-[10px]",
                        /activa/i.test(estado)
                          ? "border-success/40 bg-success/10 text-success"
                          : /pendiente|verificar|limitada/i.test(estado)
                            ? "border-warning/40 bg-warning/10 text-warning"
                            : "border-border bg-muted/50 text-muted-foreground",
                      )}
                    >
                      {estado || "—"}
                    </span>
                  </td>
                  <td className="px-3 py-2.5 text-[11px] font-semibold text-foreground">
                    {typeof reg?.credits === "number" ? reg.credits : "—"}
                  </td>
                  <td className="px-3 py-2.5 text-[10px] uppercase tracking-wide text-muted-foreground">
                    {reg?.health ?? "—"}
                  </td>
                  <td className="px-3 py-2.5">
                    <div className="flex items-center gap-1">
                      {enlace ? (
                        <a
                          href={enlace}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 rounded border border-success/40 bg-success/10 px-2 py-1 text-[10px] text-success"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Abrir
                        </a>
                      ) : null}
                      <Button
                        size="xs"
                        variant="ghost"
                        className="h-7 px-1.5 text-[10px]"
                        onClick={() =>
                          setEditing({
                            key,
                            name,
                            credits: typeof reg?.credits === "number" ? String(reg.credits) : "",
                            health: reg?.health ?? "",
                            note: reg?.note ?? "",
                            hidden: reg?.hidden ?? false,
                          })
                        }
                      >
                        <Pencil className="h-3 w-3" />
                        Editar
                      </Button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {rows.length === 0 && !loading ? (
              <tr>
                <td colSpan={6} className="px-3 py-8 text-center text-[11px] text-muted-foreground">
                  Sin aplicaciones para mostrar.
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      <p className="px-1 text-[10px] text-muted-foreground">
        Créditos y salud son la foto de hoy. Lo no verificado aparece con guion. Ocultar una app aquí
        no la borra de Base44 ni del portal.
      </p>

      <Dialog
        open={!!editing}
        onOpenChange={(open) => {
          if (!open) setEditing(null);
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="truncate">Editar ficha curada</DialogTitle>
            <DialogDescription className="truncate">{editing?.name}</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-foreground">Créditos</p>
              <Input
                value={editing?.credits ?? ""}
                onChange={(event) =>
                  setEditing((prev) => (prev ? { ...prev, credits: event.target.value } : prev))
                }
                placeholder="Ej. 22.55 · vacío = sin verificar"
                className="h-8 text-[11px]"
                inputMode="decimal"
              />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-foreground">Salud</p>
              <Input
                value={editing?.health ?? ""}
                onChange={(event) =>
                  setEditing((prev) => (prev ? { ...prev, health: event.target.value } : prev))
                }
                placeholder="Ej. Eje operativo"
                className="h-8 text-[11px]"
              />
            </div>
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-foreground">Nota</p>
              <Input
                value={editing?.note ?? ""}
                onChange={(event) =>
                  setEditing((prev) => (prev ? { ...prev, note: event.target.value } : prev))
                }
                placeholder="Nota corta"
                className="h-8 text-[11px]"
              />
            </div>
            <label className="flex items-center gap-2 text-[11px] text-muted-foreground">
              <input
                type="checkbox"
                checked={editing?.hidden ?? false}
                onChange={(event) =>
                  setEditing((prev) => (prev ? { ...prev, hidden: event.target.checked } : prev))
                }
              />
              Ocultar de esta vista (no se borra nada)
            </label>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setEditing(null)}>
              Cancelar
            </Button>
            <Button
              disabled={save.isPending || !editing}
              onClick={() => {
                if (!editing) return;
                const parsed = Number(editing.credits);
                void save
                  .mutateAsync({
                    appKey: editing.key,
                    credits: editing.credits.trim() === "" || Number.isNaN(parsed) ? null : parsed,
                    health: editing.health.trim() || null,
                    note: editing.note.trim() || null,
                    hidden: editing.hidden,
                  })
                  .then(() => {
                    toast.success("Ficha actualizada");
                    setEditing(null);
                  })
                  .catch((caught: unknown) =>
                    toast.error(caught instanceof Error ? caught.message : "No se pudo guardar."),
                  );
              }}
            >
              {save.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
              Guardar
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

function IdentityPanel({
  rows,
  onEdit,
}: {
  rows: CoreIdentityRow[];
  onEdit: (row: CoreIdentityRow) => void;
}) {
  const defined = rows.filter((row) => row.status === "definido" && row.content).length;
  const pct = rows.length > 0 ? Math.round((defined / rows.length) * 100) : 0;

  return (
    <section className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-foreground">
              Ficha de identidad y contexto operativo
            </p>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
              Contexto autorizado del Núcleo Central. Atlas lo recibe al iniciar cada conversación.
              No incluye tu espacio privado de aspiraciones ni información de otros mundos.
            </p>
          </div>
          <span className="rounded-full border border-border bg-muted/50 px-2 py-0.5 text-[10px] text-muted-foreground">
            {defined} de {rows.length} definidos
          </span>
        </div>
        <div className="mt-3 h-2 w-full overflow-hidden rounded-full bg-muted">
          <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-[11px] text-muted-foreground">
          Los campos vacíos quedan marcados como pendientes: no se rellenan con suposiciones.
        </p>
      </div>

      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {rows.map((row) => {
          const isDefined = row.status === "definido" && !!row.content;
          return (
            <article key={row.id} className="panel flex h-full flex-col p-4">
              <div className="flex items-start justify-between gap-2">
                <h3 className="text-sm font-semibold text-foreground">{row.title}</h3>
                <span
                  className={cn(
                    "shrink-0 rounded-full border px-2 py-0.5 text-[10px]",
                    isDefined
                      ? "border-success/40 bg-success/10 text-success"
                      : "border-warning/40 bg-warning/10 text-warning",
                  )}
                >
                  {isDefined ? "Definido" : "Pendiente"}
                </span>
              </div>
              <p
                className={cn(
                  "mt-2 whitespace-pre-wrap text-[11px] leading-relaxed",
                  isDefined ? "text-muted-foreground" : "text-muted-foreground/70 italic",
                )}
              >
                {isDefined ? row.content : "Pendiente de definir. No se ha registrado información."}
              </p>
              <div className="mt-auto pt-3">
                <Button size="xs" variant="outlineMuted" onClick={() => onEdit(row)}>
                  <Pencil className="h-3.5 w-3.5" />
                  {isDefined ? "Editar" : "Definir"}
                </Button>
              </div>
            </article>
          );
        })}
      </div>

      <div className="panel border-success/30 bg-success/5 p-4">
        <p className="text-xs font-semibold text-foreground">Qué recibe Atlas y qué no</p>
        <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <li>· Recibe: las secciones definidas de esta ficha y los documentos del mundo Núcleo Central.</li>
          <li>· No recibe: tu mundo privado “Historia y aspiraciones”, otros mundos, ni los acuerdos y objetivos.</li>
          <li>· La ficha es editable solo por el administrador y se guarda en la base del portal.</li>
        </ul>
      </div>
    </section>
  );
}

function IdentityDialog({
  row,
  onOpenChange,
  onSave,
  saving,
}: {
  row: CoreIdentityRow | null;
  onOpenChange: (open: boolean) => void;
  onSave: (section: string, content: string) => void;
  saving: boolean;
}) {
  const [value, setValue] = useState("");

  useEffect(() => {
    setValue(row?.content ?? "");
  }, [row]);

  return (
    <Dialog open={!!row} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{row?.title}</DialogTitle>
          <DialogDescription>
            Escribe solo información confirmada. Si dejas el campo vacío, la sección queda como
            pendiente.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={value}
          onChange={(event) => setValue(event.target.value)}
          rows={8}
          placeholder="Sin información confirmada todavía…"
        />
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancelar
          </Button>
          <Button
            variant="outlineMuted"
            disabled={saving}
            onClick={() => row && onSave(row.section, "")}
          >
            Dejar pendiente
          </Button>
          <Button
            disabled={saving}
            onClick={() => row && onSave(row.section, value)}
          >
            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            Guardar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

type DriveFile = {
  id: string;
  name: string;
  mimeType?: string | null;
  modifiedTime?: string | null;
  size?: string | number | null;
  webViewLink?: string | null;
};

type DriveAccount = {
  email: string | null;
  name: string | null;
  usage: number | null;
  limit: number | null;
};

const DRIVE_ERROR_HINTS: Record<string, string> = {
  APP_RUNTIME_OPERATION_NOT_ENABLED:
    "El workspace tiene esa operación de Drive deshabilitada para los conectores.",
  CONNECTION_NOT_CONNECTED: "La cuenta de Drive se desconectó. Hay que volver a vincularla.",
  PROVIDER_PERMISSION_DENIED: "La cuenta vinculada no autorizó este acceso a los archivos.",
  PROVIDER_CREDITS_EXHAUSTED: "El proveedor del conector agotó sus créditos.",
  PLATFORM_UNAVAILABLE: "La plataforma de conectores no respondió. Intenta de nuevo.",
};

function driveErrorText(payload: unknown): { message: string; code: string | null } {
  const detail = payload as {
    error?: { code?: string; message?: string } | string;
    detail?: { error?: { code?: string; message?: string } };
  } | null;
  const inner =
    detail?.detail?.error ?? (detail?.error && typeof detail.error === "object" ? detail.error : null);
  if (inner?.message) return { message: inner.message, code: inner.code ?? null };
  if (typeof detail?.error === "string") return { message: detail.error, code: null };
  if (inner?.code) return { message: inner.code, code: inner.code };
  return { message: "Drive no respondió.", code: null };
}

function DrivePanel() {
  const { isAdmin } = useAuth();
  const [files, setFiles] = useState<DriveFile[]>([]);
  const [account, setAccount] = useState<DriveAccount | null>(null);
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<"all" | "shared">("all");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [loadedOnce, setLoadedOnce] = useState(false);

  const load = useCallback(async (term: string, nextScope: "all" | "shared") => {
    setLoading(true);
    setError(null);
    setErrorCode(null);
    const clean = term.trim().replace(/'/g, " ");
    const q =
      nextScope === "shared"
        ? clean
          ? `sharedWithMe = true and name contains '${clean}'`
          : "sharedWithMe = true"
        : clean
          ? `name contains '${clean}' and trashed = false`
          : "trashed = false";
    try {
      const { data, error: invokeError } = await supabase.functions.invoke("drive-files", {
        body: {
          action: "list",
          query: q,
          pageSize: 30,
          corpora: nextScope === "shared" ? "user" : "allDrives",
        },
      });
      if (invokeError) throw invokeError;
      const payload = data as {
        ok?: boolean;
        files?: DriveFile[];
        error?: string;
        detail?: { error?: { code?: string; message?: string } };
      };
      if (!payload?.ok) {
        const parsed = driveErrorText(payload);
        setError(parsed.message);
        setErrorCode(parsed.code);
        setFiles([]);
        return;
      }
      setFiles(payload.files ?? []);
    } catch (caught) {
      const context = (caught as { context?: Response }).context;
      if (context && typeof context.json === "function") {
        try {
          const parsed = driveErrorText(await context.json());
          setError(parsed.message);
          setErrorCode(parsed.code);
          setFiles([]);
          return;
        } catch {
          // sin cuerpo legible
        }
      }
      setError(caught instanceof Error ? caught.message : "No se pudo consultar Drive.");
    } finally {
      setLoading(false);
      setLoadedOnce(true);
    }
  }, []);

  useEffect(() => {
    if (!isAdmin) {
      setLoading(false);
      return;
    }
    void load("", "all");
    void supabase.functions
      .invoke("drive-files", { body: { action: "about" } })
      .then(({ data, error: invokeError }) => {
        if (invokeError || !data?.ok) return;
        setAccount((data.account as DriveAccount) ?? null);
      });
  }, [isAdmin, load]);

  if (!isAdmin) {
    return (
      <section className="panel p-5">
        <p className="text-sm font-semibold text-foreground">Mi Drive</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Solo el administrador del portal puede consultar el Drive vinculado.
        </p>
      </section>
    );
  }

  const usedPct =
    account?.limit && account.limit > 0
      ? Math.min(100, Math.round(((account.usage ?? 0) / account.limit) * 100))
      : null;

  return (
    <section className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="grid h-10 w-10 place-items-center rounded-lg border border-border bg-muted/40">
              <Cloud className="h-5 w-5 text-primary" />
            </div>
            <div>
              <p className="text-sm font-semibold text-foreground">Mi Drive</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {account?.email
                  ? `Vinculado a ${account.email}`
                  : "Consultando la cuenta vinculada…"}
              </p>
            </div>
          </div>
          <Button
            size="sm"
            variant="outlineMuted"
            disabled={loading}
            onClick={() => void load(query, scope)}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
            Actualizar
          </Button>
        </div>

        {usedPct !== null ? (
          <div className="mt-3 flex items-center gap-3">
            <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
              <div className="h-full rounded-full bg-primary" style={{ width: `${usedPct}%` }} />
            </div>
            <span className="text-[11px] text-muted-foreground">
              {formatBytes(account?.usage) || "0 B"} de {formatBytes(account?.limit)}
            </span>
          </div>
        ) : null}

        <div className="mt-3 flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={scope === "all" ? "default" : "outlineMuted"}
            onClick={() => {
              setScope("all");
              void load(query, "all");
            }}
          >
            Todos
          </Button>
          <Button
            size="sm"
            variant={scope === "shared" ? "default" : "outlineMuted"}
            onClick={() => {
              setScope("shared");
              void load(query, "shared");
            }}
          >
            Compartidos conmigo
          </Button>
        </div>

        <form
          className="mt-4 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void load(query, scope);
          }}
        >
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Buscar por nombre…"
          />
          <Button type="submit" disabled={loading}>
            Buscar
          </Button>
        </form>
      </div>

      <div className="panel divide-y divide-border/60">
        {loading && !loadedOnce ? (
          <div className="flex items-center gap-2 p-5 text-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" />
            Leyendo Drive…
          </div>
        ) : null}

        {error ? (
          <div className="p-4">
            <p className="text-sm font-semibold text-foreground">No se pudo leer Drive</p>
            <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{error}</p>
            {errorCode ? (
              <p className="mt-1 font-mono text-[10px] text-muted-foreground">{errorCode}</p>
            ) : null}
            {errorCode && DRIVE_ERROR_HINTS[errorCode] ? (
              <p className="mt-2 text-xs leading-relaxed text-warning">{DRIVE_ERROR_HINTS[errorCode]}</p>
            ) : null}
          </div>
        ) : null}

        {!loading && !error && files.length === 0 ? (
          <div className="p-6 text-sm text-muted-foreground">
            {scope === "shared"
              ? "No hay archivos compartidos con esta cuenta. Verifica que el acceso se haya dado al correo que aparece arriba."
              : "No hay archivos que coincidan con la búsqueda."}
          </div>
        ) : null}

        {files.map((file) => (
          <div key={file.id} className="flex items-center gap-3 p-3">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-foreground">{file.name}</p>
              <p className="text-[11px] text-muted-foreground">
                {file.modifiedTime ? formatDateTime(file.modifiedTime) : "Sin fecha"}
                {file.size ? ` · ${formatBytes(Number(file.size))}` : ""}
              </p>
            </div>
            {file.webViewLink ? (
              <Button asChild size="sm" variant="outlineMuted">
                <a href={file.webViewLink} target="_blank" rel="noreferrer">
                  Abrir
                  <ExternalLink className="h-3 w-3" />
                </a>
              </Button>
            ) : null}
          </div>
        ))}
      </div>

      <div className="panel p-4">
        <p className="text-xs font-semibold text-foreground">Alcance de la vinculación</p>
        <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <li>· El portal lee nombres, fechas y enlaces; no descarga ni modifica archivos.</li>
          <li>· La cuenta es la que autorizaste en el workspace. Para usar otra hay que reconectarla.</li>
          <li>· Si compartes una carpeta con la cuenta vinculada, aparece en "Compartidos conmigo".</li>
        </ul>
      </div>
    </section>
  );
}

function BackupPanel({
  worldId,
  steps,
  onToggle,
}: {
  worldId: string | null;
  steps: BackupStepRow[];
  onToggle: (id: string, status: string) => void;
}) {
  const phases = Array.from(new Set(steps.map((step) => step.phase)));
  const done = steps.filter((step) => step.status === "hecho").length;
  const pct = steps.length > 0 ? Math.round((done / steps.length) * 100) : 0;

  return (
    <section className="space-y-4">
      <div className="panel p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-foreground">
              Respaldo de Google Drive en una cuenta independiente
            </p>
            <p className="mt-1 max-w-2xl text-xs leading-relaxed text-muted-foreground">
              Procedimiento y avance verificable. Ninguna cuenta está conectada ni compartida: el
              portal registra el trabajo; la copia la ejecutas tú desde las cuentas.
            </p>
          </div>
          <Button asChild size="sm" variant="outlineMuted">
            <Link to={`/conocimiento?world=${worldId ?? ""}`}>
              Abrir procedimiento
              <ArrowUpRight className="h-3.5 w-3.5" />
            </Link>
          </Button>
        </div>
        <div className="mt-4 flex items-center gap-3">
          <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
            <div className="h-full rounded-full bg-primary" style={{ width: `${pct}%` }} />
          </div>
          <span className="text-xs font-medium text-foreground">{pct}%</span>
          <span className="text-[11px] text-muted-foreground">
            {done} de {steps.length} pasos
          </span>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {phases.map((phase) => {
          const phaseSteps = steps.filter((step) => step.phase === phase);
          const phaseDone = phaseSteps.filter((step) => step.status === "hecho").length;
          return (
            <div key={phase} className="panel p-4">
              <div className="mb-2 flex items-center justify-between">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-foreground">
                  {phase}
                </p>
                <span className="text-[10px] text-muted-foreground">
                  {phaseDone}/{phaseSteps.length}
                </span>
              </div>
              <div className="space-y-1.5">
                {phaseSteps.map((step) => {
                  const isDone = step.status === "hecho";
                  return (
                    <button
                      key={step.id}
                      onClick={() => onToggle(step.id, isDone ? "pendiente" : "hecho")}
                      className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted/50"
                    >
                      {isDone ? (
                        <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                      ) : (
                        <Circle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground/60" />
                      )}
                      <span className="min-w-0">
                        <span
                          className={cn(
                            "block text-[11px] font-medium leading-snug",
                            isDone ? "text-muted-foreground line-through" : "text-foreground",
                          )}
                        >
                          {step.title}
                        </span>
                        {step.detail ? (
                          <span className="mt-0.5 block text-[10px] leading-relaxed text-muted-foreground">
                            {step.detail}
                          </span>
                        ) : null}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>

      <div className="panel border-warning/30 bg-warning/5 p-4">
        <p className="text-xs font-semibold text-foreground">Limitaciones que no se pueden saltar</p>
        <ul className="mt-2 space-y-1.5 text-[11px] leading-relaxed text-muted-foreground">
          <li>· El portal lee tu Drive con la cuenta autorizada; no puede iniciar sesión por ti.</li>
          <li>· Takeout entrega lotes comprimidos; puede tardar horas o días.</li>
          <li>· Docs, Sheets y Slides se exportan: el formato puede cambiar.</li>
          <li>· Los atajos no se copian como archivo; apuntan a otro documento.</li>
          <li>· Copiar permisos automáticamente puede exponer información confidencial.</li>
          <li>· Papelera e historial de versiones no se respaldan por defecto.</li>
          <li>· La integridad se comprueba por inventario, muestreo y huellas; no hay garantía absoluta.</li>
        </ul>
      </div>
    </section>
  );
}

function LimitsPanel({ openTasks }: { openTasks: number }) {
  const rows = [
    {
      label: "Modelos de IA disponibles",
      value: "4 motores incluidos en el plan (OpenAI, Anthropic, GLM, Qwen)",
    },
    {
      label: "Consumo por envío",
      value: "1 llamada por agente activo. En la matriz de 4 columnas son 4 llamadas.",
    },
    {
      label: "Contexto de conocimiento",
      value: "Hasta 4 documentos del mundo elegido, recortados a 6,000 caracteres.",
    },
    {
      label: "Historial por respuesta",
      value: "Últimos 16 mensajes de la conversación.",
    },
    {
      label: "Tiempo máximo por respuesta",
      value: "90 segundos; después se reporta error y se puede reintentar.",
    },
    {
      label: "Verificación de enlaces",
      value: "9 segundos por enlace. Solo confirma alcance y autenticación.",
    },
    {
      label: "Archivos en Conocimiento",
      value: "20 MB por archivo. Almacenamiento privado con enlace temporal.",
    },
    {
      label: "Versionado de documentos",
      value: "No disponible todavía: guardar sobrescribe el documento.",
    },
    {
      label: "Sincronización externa",
      value: "Drive sí se lee con la cuenta autorizada. Base44 y Hércules se abren; sus datos no se leen sin API propia.",
    },
    {
      label: "Saldo de créditos",
      value: "No puedo consultarlo desde el portal. El consumo se cobra por llamada en tu cuenta.",
    },
  ];

  return (
    <section className="space-y-4">
      <div className="panel p-4">
        <p className="text-sm font-medium text-foreground">Límites reales de la plataforma</p>
        <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
          Estos son los límites que el portal aplica hoy. No hay cifras inventadas: lo que no puedo
          medir, se dice.
        </p>
        <div className="mt-4 divide-y divide-border/50">
          {rows.map((row) => (
            <div key={row.label} className="flex flex-col gap-1 py-2.5 sm:flex-row sm:justify-between">
              <p className="text-xs font-medium text-foreground">{row.label}</p>
              <p className="max-w-[420px] text-[11px] leading-relaxed text-muted-foreground">
                {row.value}
              </p>
            </div>
          ))}
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="panel p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Tareas abiertas</p>
          <p className="mt-1 text-2xl font-semibold text-foreground">{openTasks}</p>
        </div>
        <div className="panel p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Prioridad</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {openTasks > 10
              ? "Demasiadas tareas abiertas: conviene cerrar o archivar antes de abrir más."
              : "Carga manejable. Revisa prioridades en la Mesa de trabajo."}
          </p>
        </div>
        <div className="panel p-4">
          <p className="text-[10px] uppercase tracking-[0.16em] text-muted-foreground">Recomendación</p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            Un acuerdo por semana y una revisión de objetivos cada viernes.
          </p>
        </div>
      </div>
    </section>
  );
}
