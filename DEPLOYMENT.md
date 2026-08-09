# Autonomous AI Creator — Railway Production Deployment Guide

This guide explains how to deploy the **Autonomous AI Creator** on Railway as a long-running Node.js web service with persistent SQLite storage and an autonomous background scheduler.

---

## 🚀 1. Deployment Overview

- **Service Type**: Long-running Web Service
- **Build Command**: `npm run build`
- **Start Command**: `npm run start`
- **Health Check Path**: `/health`
- **Database**: SQLite (`better-sqlite3`) on Railway Persistent Volume

---

## 📦 2. Persistent Volume Configuration

Because Railway containers use an ephemeral filesystem, SQLite data will be lost on container redeployments unless stored on a **Railway Persistent Volume**.

1. In your Railway Service project dashboard, click **+ New** $\rightarrow$ **Volume**.
2. Mount the volume to your service at:
   ```text
   /app/data
   ```
3. Set the `DATABASE_PATH` environment variable in Railway to:
   ```text
   /app/data/creator.db
   ```

*(The application automatically creates the `/app/data` directory if it does not exist and safely runs non-destructive database migrations on startup.)*

---

## 🔑 3. Required Environment Variables

Set the following environment variables in Railway:

| Variable | Recommended Production Value | Description |
| :--- | :--- | :--- |
| `NODE_ENV` | `production` | Set environment mode |
| `PORT` | *(Provided automatically by Railway)* | Port for Express server |
| `DATABASE_PATH` | `/app/data/creator.db` | Persistent SQLite file path |
| `LOG_LEVEL` | `info` | Logging verbosity (`debug` \| `info` \| `warn` \| `error`) |
| `LLM_PROVIDER` | `openai-compatible` | LLM Provider (`openai-compatible` \| `demo` \| `none`) |
| `LLM_BASE_URL` | `https://generativelanguage.googleapis.com/v1beta/openai` | LLM Gateway URL |
| `LLM_MODEL` | `gemini-2.0-flash` | LLM Model name |
| `LLM_API_KEY` | `your_actual_gemini_api_key` | Secret API key for LLM provider |
| `AGENT_CYCLE_INTERVAL_MS` | `3600000` | Default interval between autonomous agent cycles (ms) |
| `AGENT_SCHEDULER_TICK_MS` | `5000` | Scheduler polling interval (ms) |

---

## 🛠️ 4. Deployment Steps

1. **Push Repository to GitHub / Connect Railway**:
   - Create a new project in Railway and select **Deploy from GitHub repo**.
2. **Configure Variables**:
   - Add the variables listed above in the **Variables** tab of your Railway service.
3. **Mount Persistent Volume**:
   - Attach a Railway Volume mounted at `/app/data`.
4. **Deploy Service**:
   - Railway will run `npm run build` (`tsc -p tsconfig.json`) and start the process using `npm run start` (`node dist/index.js`).

---

## 🧪 5. Post-Deployment Verification

1. **Verify Health Endpoint**:
   ```bash
   curl https://your-railway-domain.up.railway.app/health
   ```
   *Expected Response:* `HTTP 200 {"status":"ok","service":"autonomous-ai-creator","uptimeSec":...}`

2. **Verify Autonomous Scheduler & Posts**:
   - Access `https://your-railway-domain.up.railway.app/` in your browser.
   - The UI automatically initializes an agent (`AI Pro` - `Cyber Security`) and displays the live status dashboard.
   - You can also fetch the feed directly via:
     ```bash
     curl "https://your-railway-domain.up.railway.app/api/agent/feed?agentId=<your-agent-id>"
     ```
