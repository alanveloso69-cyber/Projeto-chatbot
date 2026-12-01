# 🚀 SDR B2B Prospector — Automação de WhatsApp X1 + Gemini AI

Sistema completo de **Prospecção Ativa B2B (X1) no WhatsApp** com **Painel Web CRM**, **Conexão via QR Code (Baileys)** e **Agente SDR Consultivo com IA (`gemini-3.8-flash`)** focado em vender serviços digitais (Criação de Sites, Google Meu Negócio, Gestão de Redes Sociais e Estratégia Digital) e **agendar reuniões de fechamento**.

---

## 🛡️ Segurança para o seu Número Pessoal/Comercial

O sistema possui uma **Trava de Segurança B2B**:
- O robô **NUNCA** responde contatos pessoais, familiares, grupos ou clientes antigos que mandarem mensagem no seu WhatsApp.
- Ele **SÓ atua nos números que você cadastrou na lista de Prospecção X1** do painel e que estejam com o botão **`🤖 IA Ativa`** ligado.
- Se você quiser assumir a conversa pelo celular a qualquer momento, basta clicar em **`Pausar IA`** no painel (e todas as mensagens que você enviar pelo celular também aparecem sincronizadas no painel!).

---

## 🛠️ Como Rodar o Projeto

### 1. Instalar dependências (já instaladas)
```bash
npm install
```

### 2. Iniciar o servidor e o Painel Web
```bash
npm run dev
```

Acesse no navegador:
👉 **[http://localhost:3000](http://localhost:3000)**

---

## 🎯 Fluxo de Uso no Dia a Dia (Prospecção X1)

1. **Configurar sua Agência & Chave Gemini**:
   - No topo do painel, clique em **`⚙️ Configurar Agência & IA`**.
   - Cole sua chave gratuita do Google AI Studio (`GEMINI_API_KEY` em [aistudio.google.com/apikey](https://aistudio.google.com/apikey)), coloque seu nome, nome da sua agência e seus horários disponíveis para reunião.
2. **Conectar o WhatsApp**:
   - Clique no botão **`Conectar WhatsApp (QR Code)`** no topo da tela e escaneie com seu aparelho (igual ao WhatsApp Web).
3. **Prospectar um Lead (X1)**:
   - Encontrou um nutricionista, clínica ou empresa no Google Maps/Instagram que não tem site ou está com o perfil parado?
   - Preencha na coluna da esquerda: **Nome**, **WhatsApp**, **Nicho** (ex: *Nutricionista*), **Foco Principal** (ex: *Estrutura Digital Completa*) e o **Diagnóstico** que você viu.
   - Clique em **`✨ Gerar com IA`** para ver a 1ª mensagem personalizada, ajuste se quiser, e clique em **`🚀 Cadastrar Lead & Enviar 1ª Mensagem`**.
4. **Testar antes no Simulador**:
   - Na coluna da direita, use a aba **`🧪 Simular Resposta do Cliente`** para testar objeções (*"Qual o valor?"*, *"Só atendo por indicação"*, *"Pode ser amanhã às 15h"*) e ver como o Agente SDR conduz a conversa até marcar a reunião!
