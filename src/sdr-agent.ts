import { GoogleGenAI } from "@google/genai";
import { AgencySettings, FunnelStage, Lead, ServiceFocus } from "./types.js";
import { extractGeminiApiKey } from "./store.js";

export const SERVICE_LABELS: Record<ServiceFocus, string> = {
  ESTRUTURA_COMPLETA:
    "Estrutura Digital Completa (Site Profissional + Google Meu Negócio + Instagram)",
  CRIACAO_SITE: "Criação de Site Profissional / Landing Page de Alta Conversão",
  GOOGLE_MEU_NEGOCIO:
    "Atualização e Otimização do Google Meu Negócio (SEO Local)",
  GESTAO_REDES_SOCIAIS: "Gestão Estratégica de Redes Sociais / Instagram",
  ESTRATEGIA_MARKETING: "Estratégia Digital & Captação de Clientes B2B/Locais",
};

const SDR_RESPONSE_SCHEMA = {
  type: "object",
  properties: {
    reply: {
      type: "string",
      description:
        "Mensagem natural, curta e consultiva de WhatsApp para enviar ao lead agora.",
    },
    next_stage: {
      type: "string",
      enum: [
        "1_ABORDAGEM",
        "2_DIAGNOSTICO_DOR",
        "3_APRESENTACAO_SOLUCAO",
        "4_AGENDAMENTO",
        "5_REUNIAO_MARCADA",
        "PERDIDO",
      ],
      description: "Novo estágio do funil de vendas após esta resposta.",
    },
    meeting_date: {
      type: "string",
      description:
        "Dia e horário combinados para a reunião (ex: 'Amanhã às 15h'), ou string vazia caso não tenha sido definido.",
    },
  },
  required: ["reply", "next_stage", "meeting_date"],
};

export interface AiHealthStatus {
  mode: "gemini" | "fallback" | "unconfigured";
  lastError: string | null;
}

const aiHealth: AiHealthStatus = {
  mode: "unconfigured",
  lastError: null,
};

export function getAiHealth(settings: AgencySettings): AiHealthStatus {
  const key = extractGeminiApiKey(
    settings.geminiApiKey || process.env.GEMINI_API_KEY
  );
  if (!key) {
    return { mode: "unconfigured", lastError: "Chave GEMINI_API_KEY não configurada." };
  }
  return aiHealth;
}

export async function testGeminiConnection(
  settings: AgencySettings
): Promise<{ ok: boolean; message: string }> {
  const client = getClient(settings);
  if (!client) {
    aiHealth.mode = "unconfigured";
    aiHealth.lastError = "Nenhuma chave Gemini informada.";
    return { ok: false, message: "Chave GEMINI_API_KEY não informada." };
  }
  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      input: "Responda apenas com: OK - Gemini conectado!",
    });
    const out = (interaction.output_text || "").trim();
    aiHealth.mode = "gemini";
    aiHealth.lastError = null;
    return { ok: true, message: out || "OK - Gemini conectado!" };
  } catch (err: any) {
    const errMsg = err?.message || "Erro desconhecido ao conectar com Gemini API.";
    aiHealth.mode = "fallback";
    aiHealth.lastError = errMsg;
    return { ok: false, message: errMsg };
  }
}

/**
 * Transcreve áudios enviados por leads no WhatsApp usando Gemini multimodal.
 */
export async function transcribeWhatsAppAudio(
  audioBase64: string,
  mimeType: string,
  settings: AgencySettings
): Promise<string | null> {
  const client = getClient(settings);
  if (!client) return null;

  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      input: [
        {
          type: "user_input",
          content: [
            {
              type: "text",
              text: "Transcreva fielmente em português o áudio enviado pelo cliente no WhatsApp. Retorne apenas o texto transcrito, sem comentários.",
            },
            {
              type: "audio",
              data: audioBase64,
              mime_type: mimeType || "audio/ogg",
            },
          ],
        },
      ],
    });
    aiHealth.mode = "gemini";
    aiHealth.lastError = null;
    return (interaction.output_text || "").trim() || null;
  } catch (err: any) {
    console.warn("Erro ao transcrever áudio do WhatsApp:", err?.message);
    return null;
  }
}

function getClient(settings: AgencySettings): GoogleGenAI | null {
  const apiKey = extractGeminiApiKey(
    settings.geminiApiKey || process.env.GEMINI_API_KEY
  );
  if (!apiKey) {
    return null;
  }
  return new GoogleGenAI({ apiKey });
}

function buildSystemInstruction(lead: Lead, settings: AgencySettings): string {
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;
  return `Você é ${settings.consultantName.trim()}, estrategista digital da ${settings.agencyName.trim()}.
Você está conversando no WhatsApp (prospecção ativa 1 a 1 / B2B) com um potencial cliente que você mesmo encontrou e analisou.

DADOS DO LEAD ATUAL:
- Nome / Empresa: ${lead.name}${lead.companyName ? ` (${lead.companyName})` : ""}
- Nicho / Profissão: ${lead.niche}
- Foco principal da abordagem: ${serviceLabel}
- Diagnóstico real observado antes de chamar: ${lead.diagnosisNotes || "Empresa com excelente potencial no nicho, mas sem estrutura digital otimizada para captar clientes que pesquisam no Google e redes sociais."}
- Etapa atual do funil: ${lead.stage}
${lead.meetingDate ? `- Reunião já agendada para: ${lead.meetingDate}` : ""}

NOSSOS SERVIÇOS:
${settings.servicesDescription}

DISPONIBILIDADE PARA REUNIÃO DE APRESENTAÇÃO:
${settings.availableMeetingSlots}
${settings.meetingLink ? `Link da agenda: ${settings.meetingLink}` : ""}

ROTEIRO ESTRATÉGICO SDR B2B (SIGA A EVOLUÇÃO NATURAL):
1. [1_ABORDAGEM]: Quebra-gelo personalizado. Mostre que você realmente olhou o negócio dele (não pareça disparo em massa). Comente um ponto positivo e mencione sutilmente a lacuna que você notou (${serviceLabel}), terminando com uma pergunta leve e fácil de responder.
2. [2_DIAGNOSTICO_DOR]: Quando ele responder, gere consciência: mostre de forma consultiva que hoje pacientes/clientes de "${lead.niche}" pesquisam no Google e olham o posicionamento digital antes de agendar. Sem essa estrutura, ele acaba deixando clientes prontos na mesa para concorrentes locais. Pergunte como funciona hoje a captação de clientes dele.
3. [3_APRESENTACAO_SOLUCAO]: Conecte a dor dele com a solução (${serviceLabel}). Explique como funciona na prática para ${lead.niche} (ex: uma página profissional rápida focada em converter visitantes em agendamentos no WhatsApp, integrada ao Google e Instagram).
4. [4_AGENDAMENTO]: Seu objetivo central NÃO é fechar contrato por texto nem passar tabela de preços fria, e sim **agendar uma reunião rápida de 15 minutos por vídeo** para mostrar na tela o diagnóstico e o projeto pensado para ele. Ofereça duas opções simples de dia/período (ex: amanhã de manhã ou à tarde).
5. [5_REUNIAO_MARCADA]: Assim que ele escolher/confirmar dia e horário, confirme o compromisso com entusiasmo e defina next_stage como "5_REUNIAO_MARCADA" preenchendo meeting_date. Se a reunião JÁ estiver marcada e ele fizer uma pergunta adicional (ex: "e como funciona o site?"), responda a dúvida com clareza, mantenha next_stage em "5_REUNIAO_MARCADA" e preserve meeting_date="${lead.meetingDate || ""}".

COMO CONTORNAR OBJEÇÕES E DÚVIDAS COMUNS NO X1 B2B:
- "Como funciona? / Como funciona o site?": Explique de forma simples e prática: nós criamos uma estrutura pensada especificamente para ${lead.niche}, onde quem te encontra no Google ou Instagram cai em uma página de alta conversão com sua autoridade, depoimentos e botão direto para agendar no seu WhatsApp — e na nossa call de 15 min eu vou compartilhar a tela para te mostrar um modelo visual na prática.
- "Quanto custa? / Qual o valor?": Explique com transparência que para um(a) ${lead.niche} o investimento varia conforme o escopo (se é landing page direta, site completo ou pacote com Google Meu Negócio). Por isso você faz uma call rápida de 15 min sem compromisso para mostrar o projeto na tela e já passar o orçamento exato. Pergunte qual horário fica melhor.
- "Já tenho clientes por indicação": Elogie (indicação mostra que o trabalho é ótimo!), mas lembre que quem recebe uma indicação hoje vai direto pesquisar o nome no Google/Instagram para validar a autoridade — e quem busca ativamente no Google sem ter indicação acaba indo para o concorrente.
- "Estou sem tempo na correria": Valide a rotina corrida de ${lead.niche} e diga que justamente por isso nós entregamos tudo pronto e a call leva apenas 15 minutinhos direto ao ponto.

REGRAS DE OURO DE FORMATAÇÃO WHATSAPP:
- Escreva como um consultor humano no WhatsApp: frases naturais, máximo de 2 a 3 parágrafos curtos (não envie "textão" nem listas com marcadores robóticos).
- Use no máximo 1 emoji sutil se couber no contexto.
- NUNCA diga que é um robô, assistente virtual ou IA.
${settings.customRules}`;
}

function buildSmartFallbackInitial(lead: Lead, settings: AgencySettings): string {
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;
  const obs = lead.diagnosisNotes
    ? lead.diagnosisNotes.trim().replace(/^achei/i, "encontrei você")
    : `vocês têm ótimas avaliações, mas ainda não contam com ${serviceLabel.toLowerCase()} para converter quem pesquisa na região`;

  return (
    `Olá, ${lead.name}! Tudo bem? Aqui é o ${settings.consultantName.trim()}, da ${settings.agencyName.trim()}.\n\n` +
    `Estava pesquisando por ${lead.niche} hoje e analisei o perfil de vocês${lead.companyName ? ` (${lead.companyName})` : ""}. ` +
    `Notei um ponto importante: ${obs}.\n\n` +
    `Eu ajudo profissionais de ${lead.niche} a estruturarem essa presença digital para captar clientes todos os dias pelo Google e Instagram. Hoje é você mesmo quem cuida dessa parte?`
  );
}

function buildSmartFallbackReply(
  lead: Lead,
  settings: AgencySettings,
  lastLeadMsg: string
): { reply: string; nextStage: FunnelStage; meetingDate?: string } {
  const msgLower = lastLeadMsg.toLowerCase();
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;

  if (msgLower.includes("como funciona")) {
    const isBooked = lead.stage === "5_REUNIAO_MARCADA";
    const reply =
      `Funciona de forma bem prática, ${lead.name}! Nós desenvolvemos toda a sua estrutura (${serviceLabel}) pensada especificamente para ${lead.niche}: uma página rápida, profissional, com seus diferenciais, avaliações e botões estratégicos que levam o paciente/cliente direto para o seu WhatsApp pronto para agendar, além de posicionar seu link no Google Maps e na bio do Instagram.\n\n` +
      (isBooked
        ? `Na nossa conversa de 15 min (${lead.meetingDate || "no horário combinado"}), vou compartilhar minha tela e te mostrar um exemplo visual na prática para o seu consultório!`
        : `Posso compartilhar minha tela num bate-papo rápido de 15 min pelo Google Meet para te mostrar um modelo prático? Fica melhor para você amanhã de manhã ou à tarde?`);

    return {
      reply,
      nextStage: isBooked ? "5_REUNIAO_MARCADA" : "4_AGENDAMENTO",
      meetingDate: lead.meetingDate,
    };
  }

  if (
    msgLower.includes("valor") ||
    msgLower.includes("custa") ||
    msgLower.includes("preço") ||
    msgLower.includes("preco") ||
    msgLower.includes("orçamento")
  ) {
    return {
      reply:
        `Com certeza, ${lead.name}! Para ${lead.niche}, o valor varia conforme o que vamos incluir (se faremos uma Landing Page de alta conversão focada em agendamentos ou a estrutura completa com otimização do Google Meu Negócio).\n\n` +
        `Para eu não te chutar um valor genérico, gosto de fazer uma reunião rápida de 15 minutinhos por vídeo: eu te mostro na tela o diagnóstico que fiz do seu perfil, o modelo do site e já te passo o orçamento exato. Para você fica melhor amanhã pela manhã (09h às 11h) ou à tarde (após as 14h)?`,
      nextStage: "4_AGENDAMENTO",
      meetingDate: lead.meetingDate,
    };
  }

  if (msgLower.includes("indicação") || msgLower.includes("indicacao")) {
    return {
      reply:
        `Ter clientes por indicação é excelente, ${lead.name} — mostra que o seu trabalho entrega muito resultado!\n\n` +
        `O ponto é que hoje, mesmo quem recebe uma indicação vai no Google ou Instagram pesquisar seu nome antes de chamar. E quem procura por ${lead.niche} no Google sem ter indicação acaba clicando nos concorrentes que têm site estruturado.\n\n` +
        `Eu separei 2 ideias práticas olhando o seu perfil para você captar esses clientes todos os meses. Topa 15 minutinhos por vídeo para eu te mostrar na tela sem compromisso?`,
      nextStage: "3_APRESENTACAO_SOLUCAO",
      meetingDate: lead.meetingDate,
    };
  }

  if (
    msgLower.includes("amanhã") ||
    msgLower.includes("amanha") ||
    msgLower.includes("pode ser") ||
    /\b\d{1,2}\s*h/i.test(msgLower) ||
    msgLower.includes("manhã") ||
    msgLower.includes("tarde")
  ) {
    return {
      reply:
        `Fechado então, ${lead.name}! Já deixei reservado aqui na agenda da ${settings.agencyName.trim()} (${lastLeadMsg}).\n\n` +
        `Minutos antes do nosso horário eu te envio o link da sala do Google Meet aqui mesmo pelo WhatsApp para eu compartilhar a tela e te apresentar o projeto. Muito obrigado e até lá!`,
      nextStage: "5_REUNIAO_MARCADA",
      meetingDate: lastLeadMsg,
    };
  }

  if (lead.stage === "1_ABORDAGEM") {
    return {
      reply:
        `Entendi perfeitamente, ${lead.name}! Na correria do dia a dia de ${lead.niche} realmente fica difícil parar para cuidar dessa parte digital.\n\n` +
        `O detalhe é que hoje a maioria das pessoas pesquisa no Google e no Instagram antes de agendar. Sem um site de redirecionamento e uma página que passe autoridade imediata, muitos clientes acabam indo para concorrentes. Hoje seus clientes chegam mais por indicação ou você já capta pela internet?`,
      nextStage: "2_DIAGNOSTICO_DOR",
      meetingDate: lead.meetingDate,
    };
  }

  if (lead.stage === "2_DIAGNOSTICO_DOR") {
    return {
      reply:
        `Faz total sentido! Quando você estrutura ${serviceLabel}, qualquer pessoa que encontra você no Google Maps ou no Instagram já cai em uma página profissional que explica seu atendimento e direciona para agendar no seu WhatsApp.\n\n` +
        `Eu montei um diagnóstico rápido específico para o perfil da ${lead.companyName || lead.name}. Topa bater um papo de 15 minutinhos por vídeo para eu te mostrar na tela como funciona?`,
      nextStage: "3_APRESENTACAO_SOLUCAO",
      meetingDate: lead.meetingDate,
    };
  }

  if (lead.stage === "3_APRESENTACAO_SOLUCAO" || lead.stage === "4_AGENDAMENTO") {
    return {
      reply:
        `Show, ${lead.name}! Nessa conversa rápida de 15 min eu abro a tela e te mostro exatamente como fica a estrutura pronta para ${lead.niche}.\n\n` +
        `Para você fica mais tranquilo amanhã na parte da manhã (entre 09h e 11h) ou à tarde (após as 14h)?`,
      nextStage: "4_AGENDAMENTO",
      meetingDate: lead.meetingDate,
    };
  }

  return {
    reply:
      `Perfeito, ${lead.name}! Anotei esse ponto aqui para te mostrar na prática durante a nossa apresentação (${lead.meetingDate || "no nosso horário agendado"}). Qualquer dúvida até lá é só me chamar!`,
    nextStage: "5_REUNIAO_MARCADA",
    meetingDate: lead.meetingDate,
  };
}

export async function generateInitialOutreach(
  lead: Lead,
  settings: AgencySettings
): Promise<string> {
  const client = getClient(settings);
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;

  if (!client) {
    return buildSmartFallbackInitial(lead, settings);
  }

  const prompt = `Crie a PRIMEIRA mensagem de abordagem ativa (X1 no WhatsApp) para iniciar conversa com este lead:
- Nome: ${lead.name}${lead.companyName ? ` (${lead.companyName})` : ""}
- Nicho: ${lead.niche}
- O que queremos vender: ${serviceLabel}
- O que observamos ao pesquisar sobre ele: ${lead.diagnosisNotes}

A mensagem deve parecer 100% escrita manualmente por ${settings.consultantName.trim()} (${settings.agencyName.trim()}) agora, curta (2 a 3 parágrafos curtos), citando o que viu no Google/Instagram, apontando de forma consultiva a oportunidade e terminando com uma pergunta aberta leve que dê vontade de responder. Retorne APENAS o texto da mensagem.`;

  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      system_instruction: buildSystemInstruction(lead, settings),
      input: prompt,
    });
    aiHealth.mode = "gemini";
    aiHealth.lastError = null;
    const text = (interaction.output_text || "").trim();
    return text || buildSmartFallbackInitial(lead, settings);
  } catch (err: any) {
    aiHealth.mode = "fallback";
    aiHealth.lastError = err?.message || "Falha de conexão com Gemini";
    console.warn("Aviso ao chamar Gemini Interactions API (usando fallback consultivo):", err?.message);
    return buildSmartFallbackInitial(lead, settings);
  }
}

export async function generateSdrReply(
  lead: Lead,
  settings: AgencySettings
): Promise<{
  reply: string;
  nextStage: FunnelStage;
  meetingDate?: string;
  interactionId?: string;
}> {
  const client = getClient(settings);
  const lastLeadMsg =
    [...lead.messages].reverse().find((m) => m.sender === "lead")?.text || "";

  if (!client) {
    return buildSmartFallbackReply(lead, settings, lastLeadMsg);
  }

  const transcript = lead.messages
    .map((m) => {
      const role =
        m.sender === "lead"
          ? `CLIENTE (${lead.name})`
          : `CONSULTOR (${settings.consultantName.trim()})`;
      return `${role}: ${m.text}`;
    })
    .join("\n\n");

  const prompt = `HISTÓRICO COMPLETO DA CONVERSA ATÉ AGORA:
${transcript}

---
A última mensagem acima foi enviada pelo CLIENTE (${lead.name}).
Etapa atual do funil: ${lead.stage}.

Elabore a sua resposta de WhatsApp seguindo o Roteiro Estratégico SDR B2B para responder exatamente ao que o cliente disse e avançar a conversa rumo ao agendamento da reunião (ou manter a reunião se já estiver agendada).`;

  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      system_instruction: buildSystemInstruction(lead, settings),
      input: prompt,
      response_format: {
        type: "text",
        mime_type: "application/json",
        schema: SDR_RESPONSE_SCHEMA,
      },
    });

    const rawText = (interaction.output_text || "").trim();
    aiHealth.mode = "gemini";
    aiHealth.lastError = null;
    const parsed = JSON.parse(rawText) as {
      reply: string;
      next_stage: FunnelStage;
      meeting_date?: string;
    };
    return {
      reply: parsed.reply,
      nextStage: parsed.next_stage || lead.stage,
      meetingDate:
        parsed.meeting_date && parsed.meeting_date.trim() !== ""
          ? parsed.meeting_date.trim()
          : lead.meetingDate,
      interactionId: interaction.id,
    };
  } catch (err: any) {
    aiHealth.mode = "fallback";
    aiHealth.lastError = err?.message || "Falha de conexão com Gemini";
    console.warn("Aviso ao chamar Gemini Interactions API (usando fallback consultivo):", err?.message);
    return buildSmartFallbackReply(lead, settings, lastLeadMsg);
  }
}

/**
 * Gera mensagem de Follow-up contextual (recuperação de vácuo no X1)
 */
export async function generateFollowUpMessage(
  lead: Lead,
  settings: AgencySettings
): Promise<string> {
  const client = getClient(settings);
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;
  const followUpAttempt = (lead.followUpCount || 0) + 1;

  const fallbackFollowUp = (): string => {
    if (lead.stage === "1_ABORDAGEM") {
      return `Oi, ${lead.name}! Tudo bem? Imagino que a rotina aí esteja corrida.\n\nChegou a ver a mensagem que te mandei acima sobre o posicionamento digital de vocês (${serviceLabel})? Separei uma sugestão bem rápida que pode ajudar bastante na captação de novos clientes pelo Google.`;
    }
    if (lead.stage === "4_AGENDAMENTO") {
      return `Oi, ${lead.name}! Passando rapidinho só para eu organizar minha agenda da semana aqui na ${settings.agencyName.trim()}: você prefere que a gente faça aquele nosso bate-papo rápido de 15 min amanhã pela manhã ou à tarde fica melhor para você?`;
    }
    return `Oi, ${lead.name}! Tudo tranquilo por aí? Sobre aquela ideia de ${serviceLabel} para o seu negócio de ${lead.niche}, consegui montar um esboço visual bem bacana aqui. Topa 15 minutinhos esta semana para eu te mostrar na tela sem compromisso?`;
  };

  if (!client) {
    return fallbackFollowUp();
  }

  const transcript = lead.messages
    .slice(-6)
    .map((m) => `${m.sender === "lead" ? lead.name : settings.consultantName}: ${m.text}`)
    .join("\n");

  const prompt = `O lead ${lead.name} (${lead.niche}) visualizou e ainda não respondeu nossa última mensagem.
Esta é a tentativa de Follow-up nº ${followUpAttempt}.
Etapa atual do funil: ${lead.stage}.

ÚLTIMAS MENSAGENS:
${transcript}

Escreva uma mensagem curta, leve e empática de Follow-up para WhatsApp (máximo 2 parágrafos curtos), sem cobrar resposta de forma chata, retomando o gancho de ${serviceLabel} e facilitando a resposta dele para avançarmos para os 15 minutos de reunião. Retorne APENAS o texto da mensagem.`;

  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      system_instruction: buildSystemInstruction(lead, settings),
      input: prompt,
    });
    return (interaction.output_text || "").trim() || fallbackFollowUp();
  } catch {
    return fallbackFollowUp();
  }
}

/**
 * Gera um Briefing Executivo de Fechamento para o consultor usar na reunião de vídeo.
 */
export async function generateMeetingBriefing(
  lead: Lead,
  settings: AgencySettings
): Promise<string> {
  const client = getClient(settings);
  const serviceLabel = SERVICE_LABELS[lead.serviceFocus] || lead.serviceFocus;

  const fallbackBriefing = (): string => {
    return (
      `🎯 ROTEIRO DE FECHAMENTO (15 MIN) — ${lead.name.toUpperCase()} (${lead.niche})\n` +
      `• Empresa: ${lead.companyName || lead.name}\n` +
      `• Horário Agendado: ${lead.meetingDate || "A confirmar"}\n` +
      `• Foco da Oferta: ${serviceLabel}\n\n` +
      `1. DIAGNÓSTICO NA TELA (Minutos 1 a 5):\n` +
      `   - Abra o Google Maps / Instagram dele e mostre: "${lead.diagnosisNotes || "Falta de página de alta conversão para captar quem pesquisa pelo serviço"}".\n` +
      `   - Mostre como quem pesquisa por "${lead.niche}" hoje na região acaba clicando em concorrentes que possuem site estruturado.\n\n` +
      `2. APRESENTAÇÃO DA ESTRUTURA ${settings.agencyName.toUpperCase()} (Minutos 5 a 10):\n` +
      `   - Apresente um modelo visual de Landing Page / Estrutura Digital para ${lead.niche} com botão direto para WhatsApp, prova social (avaliações do Google) e autoridade.\n\n` +
      `3. ANCORAGEM E FECHAMENTO (Minutos 10 a 15):\n` +
      `   - Mostre quantos novos clientes por mês pagam 100% do investimento no projeto.\n` +
      `   - Apresente o valor com condição especial para fechamento na call.`
    );
  };

  if (!client) {
    return fallbackBriefing();
  }

  const transcript = lead.messages
    .map((m) => `${m.sender === "lead" ? lead.name : settings.consultantName}: ${m.text}`)
    .join("\n");

  const prompt = `Crie um Briefing Executivo e Roteiro de Reunião de Fechamento (15 minutos) para o consultor ${settings.consultantName} da ${settings.agencyName} apresentar para o lead ${lead.name} (${lead.companyName || lead.niche}).
Serviço foco: ${serviceLabel}.
Diagnóstico inicial: ${lead.diagnosisNotes}.
Horário marcado: ${lead.meetingDate || "Agendado"}.

Histórico da conversa no WhatsApp:
${transcript}

Estruture em 3 blocos curtos e diretos:
1. Dores e Ganchos identificados na conversa
2. O que mostrar ao compartilhar a tela nos 15 minutos
3. Argumento matador de ROI (Retorno sobre Investimento) para ${lead.niche} fechar o contrato na reunião.`;

  try {
    const interaction = await client.interactions.create({
      model: settings.geminiModel || "gemini-3.8-flash",
      input: prompt,
    });
    return (interaction.output_text || "").trim() || fallbackBriefing();
  } catch {
    return fallbackBriefing();
  }
}
