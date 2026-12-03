import fs from "fs";
import path from "path";
import { AgencySettings, ChatMessage, DatabaseSchema, FunnelStage, Lead } from "./types.js";

const BASE_STORAGE_DIR = process.env.STORAGE_DIR
  ? path.resolve(process.env.STORAGE_DIR)
  : process.cwd();
const DATA_DIR = path.join(BASE_STORAGE_DIR, "data");
const DB_FILE = path.join(DATA_DIR, "db.json");

/**
 * Se o usuário colar o comando `curl` inteiro do Google AI Studio, extrai apenas a chave da API.
 */
export function extractGeminiApiKey(raw?: string): string {
  if (!raw) return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";

  // Caso tenha colado um comando curl com -H 'X-goog-api-key: ...'
  const headerMatch = trimmed.match(/X-goog-api-key:\s*([^\s'"\\]+)/i);
  if (headerMatch && headerMatch[1]) {
    return headerMatch[1].trim();
  }

  // Caso tenha colado uma URL com ?key=...
  const queryMatch = trimmed.match(/[?&]key=([^\s&'"\\]+)/i);
  if (queryMatch && queryMatch[1]) {
    return queryMatch[1].trim();
  }

  // Caso tenha colado texto contendo uma chave AIza...
  const aizaMatch = trimmed.match(/(AIza[0-9A-Za-z_-]{20,})/);
  if (aizaMatch && aizaMatch[1]) {
    return aizaMatch[1].trim();
  }

  return trimmed;
}

const DEFAULT_SETTINGS: AgencySettings = {
  consultantName: "Alan",
  agencyName: "Klyon Digital",
  availableMeetingSlots:
    "Segunda a Sexta, das 09h às 11h30 ou das 14h às 17h30 (reunião online rápida de 15 a 20 minutos pelo Google Meet)",
  meetingLink: "",
  servicesDescription:
    "1. Criação de Sites Profissionais e Landing Pages de Alta Conversão\n" +
    "2. Atualização e Otimização de Google Meu Negócio (SEO Local para aparecer no topo das buscas)\n" +
    "3. Gestão Estratégica de Redes Sociais (Instagram profissional que gera autoridade)\n" +
    "4. Estratégia Digital para Empresas B2B/Locais (captação previsível de clientes)",
  customRules:
    "- Nunca passe preço fechado por mensagem antes da reunião (explique que o orçamento depende do escopo exato que será desenhado nos 15 min de diagnóstico gratuito).\n" +
    "- Seja direto, humano e consultivo. Escreva mensagens curtas como no WhatsApp (1 a 3 parágrafos curtos, sem textos gigantes).\n" +
    "- Sempre termine sua resposta com uma pergunta estratégica que conduza o cliente para o próximo passo ou para confirmar o horário da reunião.",
  geminiApiKey: extractGeminiApiKey(process.env.GEMINI_API_KEY || ""),
  geminiModel: process.env.GEMINI_MODEL || "gemini-3.8-flash",
  humanDelaySeconds: 3,
};

function ensureDb(): DatabaseSchema {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  if (!fs.existsSync(DB_FILE)) {
    const initial: DatabaseSchema = {
      settings: DEFAULT_SETTINGS,
      leads: [],
    };
    fs.writeFileSync(DB_FILE, JSON.stringify(initial, null, 2), "utf-8");
    return initial;
  }
  try {
    const raw = fs.readFileSync(DB_FILE, "utf-8");
    const parsed = JSON.parse(raw) as Partial<DatabaseSchema>;
    const cleanKey = extractGeminiApiKey(
      parsed.settings?.geminiApiKey || process.env.GEMINI_API_KEY || ""
    );
    return {
      settings: {
        ...DEFAULT_SETTINGS,
        ...(parsed.settings || {}),
        geminiApiKey: cleanKey,
      },
      leads: Array.isArray(parsed.leads) ? parsed.leads : [],
    };
  } catch {
    return { settings: DEFAULT_SETTINGS, leads: [] };
  }
}

function saveDb(db: DatabaseSchema): void {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), "utf-8");
  fs.renameSync(tmpFile, DB_FILE);
}

export function normalizePhone(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.length === 10 || digits.length === 11) {
    return `55${digits}`;
  }
  return digits;
}

export function isSameBrazilPhone(phoneA: string, phoneB: string): boolean {
  const a = normalizePhone(phoneA);
  const b = normalizePhone(phoneB);
  if (!a || !b) return false;
  if (a === b) return true;

  if (a.startsWith("55") && b.startsWith("55") && a.length >= 12 && b.length >= 12) {
    const dddA = a.slice(2, 4);
    const dddB = b.slice(2, 4);
    const last8A = a.slice(-8);
    const last8B = b.slice(-8);
    return dddA === dddB && last8A === last8B;
  }
  return false;
}

export const store = {
  getSettings(): AgencySettings {
    return ensureDb().settings;
  },

  updateSettings(partial: Partial<AgencySettings>): AgencySettings {
    const db = ensureDb();
    if (partial.geminiApiKey !== undefined) {
      partial.geminiApiKey = extractGeminiApiKey(partial.geminiApiKey);
    }
    db.settings = { ...db.settings, ...partial };
    saveDb(db);
    return db.settings;
  },

  getLeads(): Lead[] {
    const db = ensureDb();
    return db.leads.sort(
      (a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()
    );
  },

  getLeadById(id: string): Lead | undefined {
    return ensureDb().leads.find((l) => l.id === id);
  },

  getLeadByPhone(phoneOrJid: string, altJid?: string): Lead | undefined {
    const leads = ensureDb().leads;
    const candidates = [phoneOrJid, altJid].filter(Boolean) as string[];
    for (const raw of candidates) {
      // 1. Tenta match exato pelo whatsappJid salvo (suporta @lid e @s.whatsapp.net)
      const byJid = leads.find((l) => l.whatsappJid && l.whatsappJid === raw);
      if (byJid) return byJid;
      // 2. Tenta match por número normalizado brasileiro (com ou sem 9º dígito)
      const clean = raw.split("@")[0].split(":")[0];
      const byPhone = leads.find((l) => isSameBrazilPhone(l.phone, clean));
      if (byPhone) return byPhone;
    }
    return undefined;
  },

  createOrUpdateLead(
    data: Omit<Lead, "id" | "createdAt" | "updatedAt" | "messages" | "stage"> & {
      stage?: FunnelStage;
    }
  ): Lead {
    const db = ensureDb();
    const normalized = normalizePhone(data.phone);
    const existing = db.leads.find((l) => isSameBrazilPhone(l.phone, normalized));
    const now = new Date().toISOString();

    if (existing) {
      existing.name = data.name;
      existing.companyName = data.companyName;
      existing.phone = normalized;
      existing.niche = data.niche;
      existing.serviceFocus = data.serviceFocus;
      existing.diagnosisNotes = data.diagnosisNotes;
      existing.aiEnabled = data.aiEnabled;
      if (data.stage) existing.stage = data.stage;
      existing.updatedAt = now;
      saveDb(db);
      return existing;
    }

    const newLead: Lead = {
      id: `lead_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      name: data.name,
      companyName: data.companyName || "",
      phone: normalized,
      niche: data.niche,
      serviceFocus: data.serviceFocus,
      diagnosisNotes: data.diagnosisNotes,
      stage: data.stage || "1_ABORDAGEM",
      aiEnabled: data.aiEnabled ?? true,
      messages: [],
      createdAt: now,
      updatedAt: now,
    };

    db.leads.push(newLead);
    saveDb(db);
    return newLead;
  },

  updateLead(id: string, patch: Partial<Lead>): Lead | undefined {
    const db = ensureDb();
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) return undefined;
    Object.assign(lead, patch, { updatedAt: new Date().toISOString() });
    saveDb(db);
    return lead;
  },

  resetLeadConversation(id: string, initialMessage?: string): Lead | undefined {
    const db = ensureDb();
    const lead = db.leads.find((l) => l.id === id);
    if (!lead) return undefined;
    const now = new Date().toISOString();
    lead.stage = "1_ABORDAGEM";
    lead.meetingDate = undefined;
    lead.lastInteractionId = undefined;
    lead.messages = initialMessage
      ? [
          {
            id: `msg_${Date.now()}_init`,
            sender: "agent",
            text: initialMessage,
            sentViaWhatsApp: false,
            timestamp: now,
          },
        ]
      : [];
    lead.updatedAt = now;
    saveDb(db);
    return lead;
  },

  deleteLead(id: string): boolean {
    const db = ensureDb();
    const initialLen = db.leads.length;
    db.leads = db.leads.filter((l) => l.id !== id);
    if (db.leads.length !== initialLen) {
      saveDb(db);
      return true;
    }
    return false;
  },

  addMessage(
    leadId: string,
    msg: Omit<ChatMessage, "id" | "timestamp">,
    stageUpdate?: FunnelStage,
    meetingDate?: string,
    lastInteractionId?: string
  ): Lead | undefined {
    const db = ensureDb();
    const lead = db.leads.find((l) => l.id === leadId);
    if (!lead) return undefined;

    const now = new Date().toISOString();
    lead.messages.push({
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      sender: msg.sender,
      text: msg.text,
      sentViaWhatsApp: msg.sentViaWhatsApp,
      timestamp: now,
    });

    if (stageUpdate) {
      lead.stage = stageUpdate;
    }
    if (meetingDate !== undefined) {
      lead.meetingDate = meetingDate || undefined;
    }
    if (lastInteractionId) {
      lead.lastInteractionId = lastInteractionId;
    }
    lead.updatedAt = now;
    saveDb(db);
    return lead;
  },
};
