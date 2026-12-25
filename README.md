# Nexus — AI Social & Page Manager

**Nexus** works across **PC (Chrome/Edge Extension)** and **Mobile/PC (Web App)** with **both Manual Copilot and Complete Automate** modes.

## Key Features
- **API Section (Auto-Saved):** Users can paste their own API key (**Google Gemini Free Tier**, **Groq Free Tier**, **OpenAI GPT**, or **Anthropic Claude**) directly into the API key box and it **auto-saves automatically** in their browser — or leave it blank to use your server's hidden `.env` key.
- **Manual Copilot Mode:** Scans YouTube / YouTube Studio, Instagram, LinkedIn, or any webpage; generates titles, descriptions/captions, hashtags, bio rewrites, and comment/DM replies; and autofills them on the page.
- **Complete Automate Mode:** Upload a video/image once, pick target platforms (`YouTube`, `Instagram`, `LinkedIn`) and optional schedule time, and let the Cloud Backend generate metadata and publish/schedule via OAuth.
- **Mobile & PC Web App (`backend/public/`):** Responsive web studio served directly by the backend at `/`.

---

## 1. Deploy Backend on Render
1. Push `e:\extention` to a GitHub repository (`.gitignore` excludes `.env` and `backend/data/`).
2. In Render Dashboard, click **New + → Blueprint** and select your repo (`render.yaml` is pre-configured for `nexus-cloud-backend` in `backend/`).
3. In Render **Environment**, optionally set `GEMINI_API_KEY` (or `GROQ_API_KEY` / `OPENAI_API_KEY` / `ANTHROPIC_API_KEY`) as your server default, plus `NEXUS_ACCESS_TOKEN` if you want private access control.

### Run Locally on PC
```powershell
cd e:\extention\backend
node server.js
```
Open `http://localhost:8787` for the **Nexus Studio Web App**.

## 2. Load the Chrome Extension
1. Open `chrome://extensions` and turn **ON** **Developer mode**.
2. Click **Load unpacked** → select `e:\extention` (or click **↻ Reload** if already loaded).
3. Open **Nexus** from your toolbar, click **API ⚙**, select your provider (e.g. **Google Gemini (Free Tier)**), and paste your API key — it **auto-saves** as you type.
4. *(Optional)* Enter your Render URL in **Cloud Backend URL** and click **Connect**.
