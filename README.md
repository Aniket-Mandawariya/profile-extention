# Nexus — AI Social & Page Manager (Chrome Extension)

**Nexus** runs directly inside your Chrome/Edge browser using **your own Gemini (or Groq/OpenAI/Claude) API key** and **your own logged-in browser sessions** — no account passwords or OAuth tokens are ever sent to any external server.

## Features
- **Auto-Saved API Key in UI:** Paste your own **Google Gemini** (free tier available), **Groq**, **OpenAI**, or **Claude** API key directly in Nexus (`chrome.storage.local`). It auto-saves as you type.
- **Manual Copilot Mode:** Scan YouTube / YouTube Studio, Instagram, LinkedIn, or any webpage; generate titles, captions/descriptions, hashtags, bio rewrites, and comment/DM replies; and 1-click autofill on the page.
- **Complete Automate & Local Schedule (`chrome.alarms`):** Pick your video/image, topic, and target browser tabs (`YouTube Studio`, `Instagram`, `LinkedIn`). Nexus generates metadata with your key, opens/focuses your logged-in tabs in Chrome, attaches media (`<= 15 MB`), fills the composer, and can auto-click Post on LinkedIn.
- **Private Browser Sessions (`Queue` tab):** Manage local automation jobs and focus/open your YouTube Studio, Instagram, and LinkedIn tabs directly in Chrome.

## Load in Chrome / Edge
1. Open `chrome://extensions` and enable **Developer mode**.
2. Click **Load unpacked** → select `e:\extention` (or click **↻ Reload**).
3. Open **Nexus** from your toolbar and paste your **Gemini API key** in the quick input box at the top (or under **API ⚙**).

## Optional Backend API Server (`backend/`)
`backend/` contains only a minimal API-only Node.js server (`/api/health` and `/api/ai/run`, with zero web dashboard UI and zero social OAuth) in case you ever want an optional custom API relay.
