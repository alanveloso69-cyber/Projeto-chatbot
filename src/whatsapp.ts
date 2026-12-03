import makeWASocket, {
  DisconnectReason,
  downloadMediaMessage,
  fetchLatestBaileysVersion,
  useMultiFileAuthState,
  WASocket,
} from "@whiskeysockets/baileys";
import { Boom } from "@hapi/boom";
import pino from "pino";
import QRCode from "qrcode";
import fs from "fs";
import path from "path";
import { store, normalizePhone } from "./store.js";
import { generateSdrReply, transcribeWhatsAppAudio } from "./sdr-agent.js";

export interface WhatsAppState {
  provider: "baileys" | "meta";
  status: "disconnected" | "connecting" | "qr_ready" | "connected";
  qrDataUrl: string | null;
  connectedPhone: string | null;
  lastError: string | null;
}

const BASE_STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : process.cwd();
const AUTH_DIR = path.join(BASE_STORAGE_DIR, "auth_info_baileys");

let sock: WASocket | null = null;
let isStarting = false;
const waState: WhatsAppState = {
  provider:
    (process.env.WHATSAPP_PROVIDER as "baileys" | "meta") || "baileys",
  status: "disconnected",
  qrDataUrl: null,
  connectedPhone: null,
  lastError: null,
};

// Debounce timers por lead para agrupar mensagens picadas ("Oi", "Tudo bem?")
const replyTimers = new Map<string, NodeJS.Timeout>();
// IDs de mensagens enviadas pelo próprio bot para não duplicar no listener fromMe
const botSentMsgIds = new Set<string>();

export function getWhatsAppStatus(): WhatsAppState {
  if (waState.provider === "meta") {
    const configured = Boolean(
      process.env.META_ACCESS_TOKEN && process.env.META_PHONE_NUMBER_ID
    );
    return {
      ...waState,
      status: configured ? "connected" : "disconnected",
    };
  }
  return waState;
}

export async function startWhatsApp(): Promise<void> {
  if (waState.provider === "meta") {
    console.log("📡 Modo Meta Cloud API Oficial selecionado.");
    return;
  }

  if (
    isStarting ||
    (sock && (waState.status === "connected" || waState.status === "qr_ready"))
  ) {
    return;
  }

  isStarting = true;
  try {
    if (sock) {
      try {
        sock.end(undefined);
      } catch {
        // ignore
      }
      sock = null;
    }
    waState.status = "connecting";
    waState.lastError = null;

    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version: [number, number, number] = [2, 3000, 1015901307];
    try {
      const latest = await fetchLatestBaileysVersion();
      version = latest.version;
    } catch {
      // usa fallback se offline
    }

    sock = makeWASocket({
      version,
      auth: state,
      printQRInTerminal: false,
      logger: pino({ level: "silent" }) as any,
      browser: ["SDR B2B Prospector", "Chrome", "120.0.0"],
      syncFullHistory: false,
    });

    sock.ev.on("creds.update", saveCreds);

    sock.ev.on("connection.update", async (update) => {
      const { connection, lastDisconnect, qr } = update;

      if (qr) {
        waState.status = "qr_ready";
        waState.qrDataUrl = await QRCode.toDataURL(qr, {
          margin: 2,
          scale: 6,
        });
      }

      if (connection === "open") {
        waState.status = "connected";
        waState.qrDataUrl = null;
        waState.lastError = null;
        const meId = sock?.user?.id || "";
        waState.connectedPhone = meId.split(":")[0].split("@")[0] || "Conectado";
        console.log(`✅ WhatsApp conectado com sucesso (${waState.connectedPhone})!`);
      }

      if (connection === "close") {
        const statusCode = (lastDisconnect?.error as Boom)?.output?.statusCode;
        const shouldReconnect = statusCode !== DisconnectReason.loggedOut;
        waState.status = "disconnected";
        waState.qrDataUrl = null;
        waState.connectedPhone = null;

        if (statusCode === DisconnectReason.loggedOut) {
          waState.lastError = "Sessão desconectada pelo celular. Gere um novo QR Code.";
          if (fs.existsSync(AUTH_DIR)) {
            fs.rmSync(AUTH_DIR, { recursive: true, force: true });
          }
          sock = null;
        } else if (shouldReconnect) {
          sock = null;
          setTimeout(() => {
            startWhatsApp().catch(console.error);
          }, 3000);
        }
      }
    });

    sock.ev.on("messages.upsert", async ({ messages, type }) => {
      if (type !== "notify") return;

      for (const msg of messages) {
        if (!msg.message || !msg.key.remoteJid) continue;
        const remoteJid = msg.key.remoteJid;

        // Ignora grupos, status e canais
        if (
          remoteJid.endsWith("@g.us") ||
          remoteJid === "status@broadcast" ||
          remoteJid.endsWith("@newsletter")
        ) {
          continue;
        }

        // FILTRO DE SEGURANÇA: Só atua nos números que estão cadastrados na lista de Leads B2B!
        const altJid = (msg.key as any).remoteJidAlt as string | undefined;
        const lead = store.getLeadByPhone(remoteJid, altJid);
        if (!lead) {
          continue;
        }

        // Salva o JID real do WhatsApp no Lead (para suportar @lid e @s.whatsapp.net)
        if (!lead.whatsappJid || lead.whatsappJid !== remoteJid) {
          store.updateLead(lead.id, { whatsappJid: remoteJid });
        }

        // Extrai texto da mensagem recebida (ou transcreve áudio enviado pelo cliente!)
        let text =
          msg.message.conversation ||
          msg.message.extendedTextMessage?.text ||
          msg.message.imageMessage?.caption ||
          msg.message.videoMessage?.caption ||
          "";

        if (!text.trim() && msg.message.audioMessage && !msg.key.fromMe) {
          try {
            const buffer = (await downloadMediaMessage(
              msg,
              "buffer",
              {}
            )) as Buffer;
            const mime = msg.message.audioMessage.mimetype || "audio/ogg";
            const transcribed = await transcribeWhatsAppAudio(
              buffer.toString("base64"),
              mime,
              store.getSettings()
            );
            text = transcribed
              ? `[Áudio transcrito]: ${transcribed}`
              : "[Cliente enviou um áudio, mas a transcrição não estava disponível]";
          } catch (audioErr) {
            console.warn("Erro ao baixar áudio do WhatsApp:", audioErr);
            text = "[Cliente enviou um áudio]";
          }
        }

        if (!text.trim()) continue;

        // Se foi enviada pelo próprio número do usuário (ex: digitou pelo celular) e não pelo bot
        if (msg.key.fromMe) {
          if (msg.key.id && botSentMsgIds.has(msg.key.id)) {
            continue;
          }
          store.addMessage(lead.id, {
            sender: "human",
            text: text.trim(),
            sentViaWhatsApp: true,
          });
          continue;
        }

        // Mensagem enviada pelo Lead!
        console.log(`📩 Mensagem do lead ${lead.name} (${lead.phone}): ${text}`);
        store.addMessage(lead.id, {
          sender: "lead",
          text: text.trim(),
          sentViaWhatsApp: true,
        });

        // Se a IA estiver ativa para este Lead, agenda a resposta com debounce de 3s
        const updatedLead = store.getLeadById(lead.id);
        if (!updatedLead || !updatedLead.aiEnabled) {
          continue;
        }

        if (replyTimers.has(lead.id)) {
          clearTimeout(replyTimers.get(lead.id)!);
        }

        const timer = setTimeout(async () => {
          replyTimers.delete(lead.id);
          await processLeadAutoReply(lead.id, remoteJid);
        }, 3000);

        replyTimers.set(lead.id, timer);
      }
    });
  } catch (err: any) {
    waState.status = "disconnected";
    waState.lastError = err?.message || "Erro ao iniciar WhatsApp";
    console.error("Erro ao iniciar Baileys:", err);
  } finally {
    isStarting = false;
  }
}

async function processLeadAutoReply(leadId: string, targetJid?: string): Promise<void> {
  const currentLead = store.getLeadById(leadId);
  if (!currentLead || !currentLead.aiEnabled) return;

  const settings = store.getSettings();
  try {
    if (sock && waState.status === "connected" && targetJid) {
      await sock.sendPresenceUpdate("composing", targetJid);
    }

    const prevStage = currentLead.stage;
    const { reply, nextStage, meetingDate, interactionId } =
      await generateSdrReply(currentLead, settings);

    // Delay humanizado ("Digitando...")
    const delayMs = Math.max(1500, (settings.humanDelaySeconds || 3) * 1000);
    await new Promise((r) => setTimeout(r, delayMs));

    const sent = await sendWhatsAppMessage(currentLead.phone, reply);
    const updatedLead = store.addMessage(
      currentLead.id,
      {
        sender: "agent",
        text: reply,
        sentViaWhatsApp: sent,
      },
      nextStage,
      meetingDate,
      interactionId
    );

    if (
      prevStage !== "5_REUNIAO_MARCADA" &&
      nextStage === "5_REUNIAO_MARCADA" &&
      updatedLead
    ) {
      await notifyConsultantNewMeeting(updatedLead);
    }
  } catch (err) {
    console.error(`Erro ao gerar/enviar resposta SDR para ${currentLead.name}:`, err);
  }
}

/**
 * Resolve o JID exato no WhatsApp (tratando o 9º dígito brasileiro automaticamente) e envia mensagem.
 */
export async function sendWhatsAppMessage(
  phone: string,
  text: string
): Promise<boolean> {
  const cleanPhone = normalizePhone(phone);
  if (!cleanPhone) return false;

  if (waState.provider === "meta") {
    return sendViaMetaCloudApi(cleanPhone, text);
  }

  if (!sock || waState.status !== "connected") {
    return false;
  }

  try {
    const existingLead = store.getLeadByPhone(cleanPhone);
    let targetJid = existingLead?.whatsappJid || `${cleanPhone}@s.whatsapp.net`;
    if (!existingLead?.whatsappJid) {
      try {
        const results = await sock.onWhatsApp(cleanPhone);
        if (results && results.length > 0 && results[0].exists) {
          targetJid = results[0].jid;
          if (existingLead) {
            store.updateLead(existingLead.id, { whatsappJid: targetJid });
          }
        }
      } catch {
        // usa targetJid padrão se onWhatsApp falhar
      }
    }

    await sock.sendPresenceUpdate("composing", targetJid);
    await new Promise((r) => setTimeout(r, 1200));

    const sentMsg = await sock.sendMessage(targetJid, { text });
    if (sentMsg?.key?.id) {
      botSentMsgIds.add(sentMsg.key.id);
      setTimeout(() => botSentMsgIds.delete(sentMsg.key.id!), 60_000);
    }
    await sock.sendPresenceUpdate("paused", targetJid);
    return true;
  } catch (err) {
    console.error("Erro ao enviar mensagem via Baileys:", err);
    return false;
  }
}

export async function disconnectWhatsApp(): Promise<void> {
  try {
    if (sock) {
      await sock.logout();
    }
  } catch {
    // ignore
  } finally {
    sock = null;
    waState.status = "disconnected";
    waState.qrDataUrl = null;
    waState.connectedPhone = null;
    if (fs.existsSync(AUTH_DIR)) {
      fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
  }
}

export async function notifyConsultantNewMeeting(lead: {
  name: string;
  companyName?: string;
  phone: string;
  niche: string;
  meetingDate?: string;
  diagnosisNotes?: string;
}): Promise<boolean> {
  const settings = store.getSettings();
  if (!settings.notificationPhone || !settings.notificationPhone.trim()) {
    return false;
  }
  const alertText =
    `🎉 *NOVA REUNIÃO B2B AGENDADA (${settings.agencyName})*\n\n` +
    `👤 *Lead:* ${lead.name}${lead.companyName ? ` (${lead.companyName})` : ""}\n` +
    `🏷️ *Nicho:* ${lead.niche}\n` +
    `📱 *WhatsApp:* ${lead.phone}\n` +
    `📅 *Horário:* ${lead.meetingDate || "Confirmado no chat"}\n` +
    `🔍 *Diagnóstico:* ${lead.diagnosisNotes || "-"}\n\n` +
    `_Acesse o painel SDR para gerar o Roteiro de Fechamento da Call!_`;

  return sendWhatsAppMessage(settings.notificationPhone, alertText);
}

async function sendViaMetaCloudApi(phone: string, text: string): Promise<boolean> {
  const token = process.env.META_ACCESS_TOKEN;
  const phoneId = process.env.META_PHONE_NUMBER_ID;
  if (!token || !phoneId) return false;

  const res = await fetch(
    `https://graph.facebook.com/v21.0/${phoneId}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: phone,
        type: "text",
        text: { body: text },
      }),
    }
  );
  return res.ok;
}
