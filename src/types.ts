export type FunnelStage =
  | "1_ABORDAGEM"
  | "2_DIAGNOSTICO_DOR"
  | "3_APRESENTACAO_SOLUCAO"
  | "4_AGENDAMENTO"
  | "5_REUNIAO_MARCADA"
  | "PERDIDO";

export type ServiceFocus =
  | "ESTRUTURA_COMPLETA"
  | "CRIACAO_SITE"
  | "GOOGLE_MEU_NEGOCIO"
  | "GESTAO_REDES_SOCIAIS"
  | "ESTRATEGIA_MARKETING";

export interface ChatMessage {
  id: string;
  sender: "agent" | "lead" | "human";
  text: string;
  timestamp: string;
  sentViaWhatsApp?: boolean;
  isFollowUp?: boolean;
}

export interface Lead {
  id: string;
  name: string;
  companyName?: string;
  phone: string; // normalized e.g. "5511999999999"
  whatsappJid?: string; // resolved JID from WhatsApp (suporta @s.whatsapp.net e @lid)
  niche: string; // e.g. "Nutricionista", "Clínica Odontológica", "Advocacia"
  serviceFocus: ServiceFocus;
  diagnosisNotes: string; // e.g. "Achei no Google, não tem site nem Instagram atualizado"
  stage: FunnelStage;
  aiEnabled: boolean;
  meetingDate?: string;
  meetingBriefing?: string;
  followUpCount?: number;
  lastFollowUpAt?: string;
  lastInteractionId?: string;
  messages: ChatMessage[];
  createdAt: string;
  updatedAt: string;
}

export interface AgencySettings {
  consultantName: string;
  agencyName: string;
  notificationPhone?: string; // WhatsApp do consultor para receber alertas de reunião marcada
  availableMeetingSlots: string;
  meetingLink: string;
  servicesDescription: string;
  customRules: string;
  geminiApiKey?: string;
  geminiModel: string;
  humanDelaySeconds: number;
  autoFollowUpHours?: number; // ex: 24h
}

export interface DatabaseSchema {
  settings: AgencySettings;
  leads: Lead[];
}
