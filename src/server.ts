import "dotenv/config";
import express from "express";
import cors from "cors";
import path from "path";
import crypto from "crypto";
import { store } from "./store.js";
import {
  disconnectWhatsApp,
  getWhatsAppStatus,
  notifyConsultantNewMeeting,
  sendWhatsAppMessage,
  startWhatsApp,
} from "./whatsapp.js";
import {
  generateFollowUpMessage,
  generateInitialOutreach,
  generateMeetingBriefing,
  generateSdrReply,
  getAiHealth,
  testGeminiConnection,
} from "./sdr-agent.js";
import { FunnelStage, Lead, ServiceFocus } from "./types.js";

const app = express();
app.use(cors());
app.use(express.json());

const PUBLIC_DIR = path.resolve(process.cwd(), "public");
app.use(express.static(PUBLIC_DIR));

// Healthcheck público para Render.com / Railway / UptimeRobot (mantém o bot acordado 24/7)
app.get("/health", (_req, res) => {
  res.status(200).json({
    status: "ok",
    uptime: Math.floor(process.uptime()),
    whatsapp: getWhatsAppStatus().status,
  });
});

// Proteção por Senha (ativada automaticamente na nuvem quando PANEL_PASSWORD está definida)
const PANEL_PASSWORD = (process.env.PANEL_PASSWORD || "").trim();
const EXPECTED_TOKEN = PANEL_PASSWORD
  ? crypto
      .createHash("sha256")
      .update(`sdr_klyon_${PANEL_PASSWORD}`)
      .digest("hex")
  : "";

function isValidToken(token: string | undefined): boolean {
  if (!PANEL_PASSWORD) return true;
  if (!token || token.length !== EXPECTED_TOKEN.length) return false;
  return crypto.timingSafeEqual(
    Buffer.from(token, "utf8"),
    Buffer.from(EXPECTED_TOKEN, "utf8")
  );
}

app.get("/api/auth/check", (req, res) => {
  const token = req.header("x-panel-token");
  res.json({
    authRequired: Boolean(PANEL_PASSWORD),
    authenticated: isValidToken(token),
  });
});

app.post("/api/auth/login", (req, res) => {
  if (!PANEL_PASSWORD) {
    res.json({ ok: true, token: "" });
    return;
  }
  const password = String(req.body?.password || "").trim();
  const candidateToken = crypto
    .createHash("sha256")
    .update(`sdr_klyon_${password}`)
    .digest("hex");

  if (isValidToken(candidateToken)) {
    res.json({ ok: true, token: EXPECTED_TOKEN });
  } else {
    res.status(401).json({ ok: false, error: "Senha incorreta." });
  }
});

// Middleware de proteção para todas as rotas /api/*
app.use("/api", (req, res, next) => {
  if (!PANEL_PASSWORD) {
    next();
    return;
  }
  if (req.path.startsWith("/auth/")) {
    next();
    return;
  }
  const token = req.header("x-panel-token");
  if (!isValidToken(token)) {
    res.status(401).json({ error: "Acesso não autorizado. Faça login." });
    return;
  }
  next();
});

// Status geral (WhatsApp + Gemini API Key configurada)
app.get("/api/status", (_req, res) => {
  const settings = store.getSettings();
  const hasGeminiKey = Boolean(
    (settings.geminiApiKey && settings.geminiApiKey.trim() !== "") ||
      (process.env.GEMINI_API_KEY && process.env.GEMINI_API_KEY.trim() !== "")
  );
  res.json({
    whatsapp: getWhatsAppStatus(),
    hasGeminiKey,
    geminiModel: settings.geminiModel || "gemini-3.8-flash",
    aiHealth: getAiHealth(settings),
  });
});

// Testar chave Gemini ao vivo
app.post("/api/settings/test-gemini", async (req, res) => {
  const current = store.getSettings();
  const keyFromBody =
    typeof req.body?.geminiApiKey === "string" &&
    req.body.geminiApiKey.trim() !== "" &&
    !req.body.geminiApiKey.includes("••••")
      ? req.body.geminiApiKey.trim()
      : current.geminiApiKey;

  const result = await testGeminiConnection({
    ...current,
    geminiApiKey: keyFromBody,
  });
  res.json(result);
});

// Conectar / Gerar QR Code do WhatsApp
app.post("/api/whatsapp/connect", async (_req, res) => {
  await startWhatsApp();
  res.json({ whatsapp: getWhatsAppStatus() });
});

// Desconectar WhatsApp
app.post("/api/whatsapp/disconnect", async (_req, res) => {
  await disconnectWhatsApp();
  res.json({ whatsapp: getWhatsAppStatus() });
});

// Obter configurações da agência
app.get("/api/settings", (_req, res) => {
  const settings = store.getSettings();
  res.json({
    ...settings,
    geminiApiKey: settings.geminiApiKey ? "••••••••" : "",
    hasGeminiKey: Boolean(
      settings.geminiApiKey || process.env.GEMINI_API_KEY
    ),
  });
});

// Salvar configurações da agência (incluindo GEMINI_API_KEY e notificationPhone)
app.put("/api/settings", (req, res) => {
  const body = req.body || {};
  const current = store.getSettings();
  const patch: Record<string, any> = {
    consultantName: body.consultantName ?? current.consultantName,
    agencyName: body.agencyName ?? current.agencyName,
    notificationPhone: body.notificationPhone ?? current.notificationPhone,
    availableMeetingSlots:
      body.availableMeetingSlots ?? current.availableMeetingSlots,
    meetingLink: body.meetingLink ?? current.meetingLink,
    servicesDescription:
      body.servicesDescription ?? current.servicesDescription,
    customRules: body.customRules ?? current.customRules,
    humanDelaySeconds: Number(
      body.humanDelaySeconds ?? current.humanDelaySeconds
    ),
  };

  if (
    typeof body.geminiApiKey === "string" &&
    body.geminiApiKey.trim() !== "" &&
    !body.geminiApiKey.includes("••••")
  ) {
    patch.geminiApiKey = body.geminiApiKey.trim();
  }

  const updated = store.updateSettings(patch);
  res.json({
    ...updated,
    geminiApiKey: updated.geminiApiKey ? "••••••••" : "",
    hasGeminiKey: Boolean(
      updated.geminiApiKey || process.env.GEMINI_API_KEY
    ),
  });
});

// Listar todos os leads
app.get("/api/leads", (_req, res) => {
  res.json({ leads: store.getLeads() });
});

// Gerar preview da 1ª mensagem de prospecção X1 com IA
app.post("/api/leads/preview-first-message", async (req, res) => {
  try {
    const { name, companyName, phone, niche, serviceFocus, diagnosisNotes } =
      req.body;
    const settings = store.getSettings();
    const tempLead: Lead = {
      id: "preview",
      name: name || "Cliente",
      companyName: companyName || "",
      phone: phone || "",
      niche: niche || "Empresa Local",
      serviceFocus: (serviceFocus as ServiceFocus) || "ESTRUTURA_COMPLETA",
      diagnosisNotes: diagnosisNotes || "",
      stage: "1_ABORDAGEM",
      aiEnabled: true,
      messages: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
    const message = await generateInitialOutreach(tempLead, settings);
    res.json({ message });
  } catch (err: any) {
    res.status(500).json({
      error: err?.message || "Erro ao gerar preview da abordagem.",
    });
  }
});

// Criar Lead e opcionalmente já disparar a 1ª mensagem no WhatsApp
app.post("/api/leads", async (req, res) => {
  try {
    const {
      name,
      companyName,
      phone,
      niche,
      serviceFocus,
      diagnosisNotes,
      firstMessage,
      sendNow,
    } = req.body;

    if (!name || !phone || !niche) {
      res
        .status(400)
        .json({ error: "Preencha Nome, WhatsApp e Nicho do lead." });
      return;
    }

    const lead = store.createOrUpdateLead({
      name,
      companyName: companyName || "",
      phone,
      niche,
      serviceFocus: (serviceFocus as ServiceFocus) || "ESTRUTURA_COMPLETA",
      diagnosisNotes: diagnosisNotes || "",
      aiEnabled: true,
      stage: "1_ABORDAGEM",
    });

    const settings = store.getSettings();
    const msgToSend =
      firstMessage && firstMessage.trim() !== ""
        ? firstMessage.trim()
        : await generateInitialOutreach(lead, settings);

    let sentViaWhatsApp = false;
    if (sendNow !== false) {
      sentViaWhatsApp = await sendWhatsAppMessage(lead.phone, msgToSend);
    }

    const updated = store.addMessage(
      lead.id,
      {
        sender: "agent",
        text: msgToSend,
        sentViaWhatsApp,
      },
      "1_ABORDAGEM"
    );

    res.json({ lead: updated, sentViaWhatsApp });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Erro ao criar lead." });
  }
});

// Importação em lote de Leads B2B (ex: lista do Google Maps)
app.post("/api/leads/bulk-import", async (req, res) => {
  try {
    const { linesText, defaultNiche, defaultServiceFocus, sendImmediately } =
      req.body;
    if (!linesText || !String(linesText).trim()) {
      res.status(400).json({ error: "Cole pelo menos uma linha de lead." });
      return;
    }

    const lines = String(linesText)
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);

    const settings = store.getSettings();
    const importedLeads: Lead[] = [];

    for (const line of lines) {
      // Aceita separador | ou ; ou ,
      const parts = line
        .split(/\||;/)
        .map((p) => p.trim())
        .filter(Boolean);
      if (parts.length < 2) continue;

      const [name, phone, nicheOrDiag, maybeDiag] = parts;
      const niche =
        parts.length >= 3 && maybeDiag
          ? nicheOrDiag
          : defaultNiche || nicheOrDiag || "Empresa Local";
      const diagnosisNotes =
        parts.length >= 4
          ? maybeDiag
          : parts.length === 3 && defaultNiche
          ? nicheOrDiag
          : "Encontrado no Google Maps sem estrutura digital otimizada.";

      const lead = store.createOrUpdateLead({
        name,
        companyName: "",
        phone,
        niche,
        serviceFocus:
          (defaultServiceFocus as ServiceFocus) || "ESTRUTURA_COMPLETA",
        diagnosisNotes,
        aiEnabled: true,
        stage: "1_ABORDAGEM",
      });

      const firstMsg = await generateInitialOutreach(lead, settings);
      let sentViaWhatsApp = false;
      if (sendImmediately) {
        if (importedLeads.length > 0) {
          // Delay anti-bloqueio entre disparos (8 a 14 segundos)
          const safeDelay = 8000 + Math.floor(Math.random() * 6000);
          await new Promise((r) => setTimeout(r, safeDelay));
        }
        sentViaWhatsApp = await sendWhatsAppMessage(lead.phone, firstMsg);
      }

      const updated = store.addMessage(
        lead.id,
        {
          sender: "agent",
          text: firstMsg,
          sentViaWhatsApp,
        },
        "1_ABORDAGEM"
      );

      if (updated) importedLeads.push(updated);
    }

    res.json({ count: importedLeads.length, leads: importedLeads });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Erro ao importar lote." });
  }
});

// Enviar (ou reenviar) a 1ª mensagem de um lead já cadastrado para o WhatsApp real
app.post("/api/leads/:id/dispatch-whatsapp", async (req, res) => {
  const lead = store.getLeadById(req.params.id);
  if (!lead) {
    res.status(404).json({ error: "Lead não encontrado." });
    return;
  }
  const lastAgentMsg = [...lead.messages]
    .reverse()
    .find((m) => m.sender === "agent");
  if (!lastAgentMsg) {
    res.status(400).json({ error: "Nenhuma mensagem do agente para enviar." });
    return;
  }
  const sentViaWhatsApp = await sendWhatsAppMessage(lead.phone, lastAgentMsg.text);
  if (sentViaWhatsApp) {
    lastAgentMsg.sentViaWhatsApp = true;
    store.updateLead(lead.id, { messages: lead.messages });
  }
  res.json({ ok: sentViaWhatsApp, lead: store.getLeadById(lead.id) });
});

// Disparar Follow-up Inteligente (Recuperação de Vácuo)
app.post("/api/leads/:id/followup", async (req, res) => {
  try {
    const lead = store.getLeadById(req.params.id);
    if (!lead) {
      res.status(404).json({ error: "Lead não encontrado." });
      return;
    }
    const settings = store.getSettings();
    const followUpText = await generateFollowUpMessage(lead, settings);
    const sentViaWhatsApp = await sendWhatsAppMessage(
      lead.phone,
      followUpText
    );

    store.updateLead(lead.id, {
      followUpCount: (lead.followUpCount || 0) + 1,
      lastFollowUpAt: new Date().toISOString(),
    });

    const updated = store.addMessage(lead.id, {
      sender: "agent",
      text: followUpText,
      sentViaWhatsApp,
      isFollowUp: true,
    });

    res.json({ lead: updated, sentViaWhatsApp });
  } catch (err: any) {
    res
      .status(500)
      .json({ error: err?.message || "Erro ao disparar follow-up." });
  }
});

// Gerar Briefing / Roteiro de Fechamento para a Reunião de 15 min
app.post("/api/leads/:id/briefing", async (req, res) => {
  try {
    const lead = store.getLeadById(req.params.id);
    if (!lead) {
      res.status(404).json({ error: "Lead não encontrado." });
      return;
    }
    const settings = store.getSettings();
    const briefing = await generateMeetingBriefing(lead, settings);
    const updated = store.updateLead(lead.id, { meetingBriefing: briefing });
    res.json({ lead: updated, briefing });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || "Erro ao gerar briefing." });
  }
});

// Atualizar status da IA, etapa do funil ou dados do Lead
app.patch("/api/leads/:id", (req, res) => {
  const updated = store.updateLead(req.params.id, req.body);
  if (!updated) {
    res.status(404).json({ error: "Lead não encontrado." });
    return;
  }
  res.json({ lead: updated });
});

// Excluir Lead
app.delete("/api/leads/:id", (req, res) => {
  const ok = store.deleteLead(req.params.id);
  res.json({ ok });
});

// Reiniciar Conversa do Lead (para novos testes no Simulador)
app.post("/api/leads/:id/reset", async (req, res) => {
  try {
    const lead = store.getLeadById(req.params.id);
    if (!lead) {
      res.status(404).json({ error: "Lead não encontrado." });
      return;
    }
    const settings = store.getSettings();
    const firstMsg = await generateInitialOutreach(lead, settings);
    const updated = store.resetLeadConversation(lead.id, firstMsg);
    res.json({ lead: updated });
  } catch (err: any) {
    res
      .status(500)
      .json({ error: err?.message || "Erro ao reiniciar conversa." });
  }
});

// Enviar mensagem manual para o Lead pelo Painel
app.post("/api/leads/:id/send", async (req, res) => {
  const lead = store.getLeadById(req.params.id);
  if (!lead) {
    res.status(404).json({ error: "Lead não encontrado." });
    return;
  }
  const { text } = req.body;
  if (!text || !text.trim()) {
    res.status(400).json({ error: "Mensagem vazia." });
    return;
  }

  const sentViaWhatsApp = await sendWhatsAppMessage(lead.phone, text.trim());
  const updated = store.addMessage(lead.id, {
    sender: "human",
    text: text.trim(),
    sentViaWhatsApp,
  });

  res.json({ lead: updated, sentViaWhatsApp });
});

// Simulador: Simula uma resposta do Lead para testar o Agente SDR no navegador
app.post("/api/leads/:id/simulate-reply", async (req, res) => {
  try {
    const lead = store.getLeadById(req.params.id);
    if (!lead) {
      res.status(404).json({ error: "Lead não encontrado." });
      return;
    }
    const { text } = req.body;
    if (!text || !text.trim()) {
      res.status(400).json({ error: "Digite a fala simulada do lead." });
      return;
    }

    const prevStage = lead.stage;

    // 1. Registra a fala do lead
    const afterLeadMsg = store.addMessage(lead.id, {
      sender: "lead",
      text: text.trim(),
      sentViaWhatsApp: false,
    })!;

    // 2. Gera resposta do Agente SDR com Gemini
    const settings = store.getSettings();
    const { reply, nextStage, meetingDate, interactionId } =
      await generateSdrReply(afterLeadMsg, settings);

    // 3. Registra resposta do Agente
    const finalLead = store.addMessage(
      lead.id,
      {
        sender: "agent",
        text: reply,
        sentViaWhatsApp: false,
      },
      nextStage as FunnelStage,
      meetingDate,
      interactionId
    );

    if (
      prevStage !== "5_REUNIAO_MARCADA" &&
      nextStage === "5_REUNIAO_MARCADA" &&
      finalLead
    ) {
      notifyConsultantNewMeeting(finalLead).catch(() => {});
    }

    res.json({ lead: finalLead });
  } catch (err: any) {
    res.status(500).json({
      error: err?.message || "Erro ao simular resposta do SDR.",
    });
  }
});

// Webhook Oficial da Meta (caso WHATSAPP_PROVIDER=meta no futuro)
app.get("/webhook/meta", (req, res) => {
  const verifyToken = process.env.META_VERIFY_TOKEN || "sdr_webhook_token";
  const mode = req.query["hub.mode"];
  const token = req.query["hub.verify_token"];
  const challenge = req.query["hub.challenge"];

  if (mode === "subscribe" && token === verifyToken) {
    res.status(200).send(challenge);
  } else {
    res.sendStatus(403);
  }
});

const PORT = Number(process.env.PORT || 3000);
app.listen(PORT, "0.0.0.0", () => {
  console.log(`\n🚀 Painel Agente SDR B2B rodando em: http://localhost:${PORT}`);
  if (PANEL_PASSWORD) {
    console.log("🔒 Proteção por senha (PANEL_PASSWORD) ATIVADA.");
  }
  startWhatsApp().catch(console.error);
});
