# Deploying MInereal (GitHub Pages + Ezonic + Turso Setup)

This repository is configured for zero-cost global multiplayer deployment using:
- **Frontend:** GitHub Pages (automated via `.github/workflows/deploy.yml`, Vite build with relative `./` base)
- **Multiplayer Server:** Standalone Colyseus 0.18 TypeScript backend in `/server` hosted on **Ezonic** (Node.js 22.23.4)
- **Persistent Database:** Turso (`@libsql/client`, SQLite-compatible cloud database)

> Local development automatically uses a local WAL SQLite file (`server/data/minereal.sqlite`) whenever `TURSO_DATABASE_URL` is unset and `NODE_ENV` is not `production`.

---

## Step 1: Create Your Turso Database

1. Sign up at Turso (`https://turso.tech`) and create a database (for example, `minereal-world`).
2. Copy your **Database URL** (`libsql://...`) and generate a **Read/Write Auth Token**.
3. Keep both values private — configure them only in Ezonic environment variables.

---

## Step 2: Deploy the Multiplayer Backend on Ezonic (Node.js 22.23.4)

1. Push this repository to GitHub (never commit `.env`, `node_modules/`, or `dist/`).
2. In Ezonic, point your server to this repository (either working directory `/server` or repository root):
   - **Recommended Build / Install Command:**
     ```bash
     npm --prefix server ci --include=dev && npm --prefix server run build
     ```
   - **Recommended Start Command:**
     ```bash
     node server/dist/index.js
     ```
   - **Fallback Root Startup (if Ezonic runs `node index.js` from repo root):**
     Root `/index.js` automatically installs `./server` dependencies and compiles `server/dist/index.js` if missing, then starts the Colyseus server on `0.0.0.0:${SERVER_PORT || PORT || 2567}`.
3. Configure Ezonic Environment Variables:
   - `NODE_ENV` = `production`
   - `SERVER_PORT` = provided automatically by Ezonic (or set `PORT` if custom)
   - `HOST` = `0.0.0.0`
   - `WORLD_SEED` = `42817`
   - `MAX_PLAYERS` = `100`
   - `CORS_ORIGINS` = `https://<your-github-username>.github.io`
   - `TURSO_DATABASE_URL` = `<your libsql://... URL>`
   - `TURSO_AUTH_TOKEN` = `<your Turso token>`
   - `ADMIN_PASSCODE` = `<strong private passcode for admin flight & WorldEdit>`
4. Verify your public endpoint:
   - `GET https://<your-ezonic-endpoint>/health` returns `"status": "ok"`, `"worldId": "main_public_world"`, `"storageMode": "turso"`, and `"worldSeed": 42817`.
   - `GET https://<your-ezonic-endpoint>/api/world/info` returns room metadata (`roomName: "global_world"`, `roomId: "main_public_world"`).

---

## Step 3: Deploy the Frontend on GitHub Pages

1. In your GitHub repository, open **Settings** &rarr; **Secrets and variables** &rarr; **Actions** &rarr; **Variables** tab.
2. Add a **New repository variable**:
   - Name: `VITE_MULTIPLAYER_WS_URL`
   - Value: `wss://<your-ezonic-endpoint>` (for example `wss://play.yourdomain.com`)
3. Open **Settings** &rarr; **Pages** &rarr; **Build and deployment** &rarr; **Source** and select **GitHub Actions**.
4. Run the **Deploy to GitHub Pages** workflow (`.github/workflows/deploy.yml`).
5. Open `https://<your-github-username>.github.io/<your-repo-name>/` and click **Join Global Multiplayer**.

---

## Operational Notes

- **Production Database Guard:** When `NODE_ENV=production`, the server requires both `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN` and refuses to fall back silently to ephemeral local SQLite.
- **Keepalive & Reconnection:** The client wakes idle servers via `/health` and automatically upgrades `http://`/`ws://` URLs to `wss://` when served from HTTPS GitHub Pages.
