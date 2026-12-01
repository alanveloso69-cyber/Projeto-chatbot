# ☁️ Guia de Hospedagem Gratuita (Render.com / Railway)

Este projeto já está 100% preparado para subir na nuvem com **Tela de Login protegida por senha**, **`Dockerfile` otimizado**, **`render.yaml`** e rota **`/health`**!

---

## Opção 1 — Render.com (100% Grátis, sem cartão)

### Passo 1: Subir o código no GitHub
1. Crie um repositório **privado** no [GitHub](https://github.com/new) (ex: `klyon-whatsapp-sdr`).
2. Na pasta do projeto (`C:\Users\alanb\.gemini\antigravity\scratch\whatsapp-sdr-b2b`), rode:
   ```bash
   git init
   git add .
   git commit -m "Agente SDR B2B Klyon Digital"
   git branch -M main
   git remote add origin https://github.com/SEU_USUARIO/klyon-whatsapp-sdr.git
   git push -u origin main
   ```
   *(O arquivo `.gitignore` já protege seu `.env`, seus leads e sua sessão do WhatsApp para não vazarem no GitHub!)*

### Passo 2: Criar o Serviço no Render.com
1. Acesse [dashboard.render.com](https://dashboard.render.com) e faça login com sua conta GitHub.
2. Clique em **New +** &rarr; **Blueprint** (ou **Web Service**).
3. Selecione o repositório `klyon-whatsapp-sdr`.
4. O Render vai ler o arquivo `render.yaml` automaticamente e pedir apenas 2 variáveis de ambiente:
   * `PANEL_PASSWORD`: Escolha uma senha forte para entrar no seu painel na internet (ex: `Klyon2026!`).
   * `GEMINI_API_KEY`: Cole sua chave do Google AI Studio (`AIzaSy...`).
5. Clique em **Apply / Deploy** e aguarde ~2 minutos!
6. Você receberá um link seguro HTTPS (ex: `https://klyon-whatsapp-sdr-b2b.onrender.com`).

### Passo 3: Manter o Bot Acordado 24/7 no Plano Grátis (UptimeRobot)
No plano gratuito, o Render hiberna após 15 minutos sem receber requisições HTTP. Para evitar isso:
1. Crie uma conta gratuita em [uptimerobot.com](https://uptimerobot.com).
2. Clique em **Add New Monitor** &rarr; **HTTP(s)**.
3. Coloque a URL do seu healthcheck: `https://SEU-LINK.onrender.com/health`
4. Intervalo: **5 minutes**. Pronto! O UptimeRobot mantém o servidor acordado.

---

## Opção 2 — Railway.app (Recomendado se quiser Disco Persistente)

No **Railway.app** você ganha crédito inicial grátis e pode adicionar um **Volume** para nunca perder a sessão do WhatsApp nem os leads em reinicializações:
1. Acesse [railway.app](https://railway.app) &rarr; **New Project** &rarr; **Deploy from GitHub repo**.
2. Em **Variables**, adicione:
   * `PANEL_PASSWORD` = sua senha do painel
   * `GEMINI_API_KEY` = sua chave Gemini
   * `STORAGE_DIR` = `/data`
3. Na aba **Volumes**, clique em **Add Volume** e defina o Mount Path como `/data`.
4. Em **Settings &rarr; Networking**, clique em **Generate Domain** para pegar sua URL HTTPS!
