# Deploying MInereal (₹0 Global Multiplayer Setup)

This repository is configured for **100% free (₹0) production deployment** using:
- **Frontend:** GitHub Pages (automated via `.github/workflows/deploy.yml`)
- **Multiplayer Server:** Render Free Web Service (`render.yaml`, `rootDir: server`)
- **Persistent Database:** Turso Free (`@libsql/client`, SQLite-compatible persistent cloud DB)

> Local development continues to use a local SQLite file (`./data/minereal.sqlite`) automatically whenever `TURSO_DATABASE_URL` is unset.

---

## Step 1: Create Your Free Turso Database (₹0, No Credit Card)

1. Sign up at Turso using GitHub (`https://turso.tech`).
2. Create a database (for example, `minereal-world`).
3. Copy your **Database URL** (`libsql://...`) and generate a **Read/Write Auth Token**.
4. Keep both values private (only enter them inside Render's Environment Variables dashboard).

---

## Step 2: Deploy the Multiplayer Backend on Render Free (₹0, No Credit Card)

1. Push this repository to GitHub.
2. In Render (`https://render.com`), choose **New +** &rarr; **Blueprint** (or **Web Service** pointing to `rootDir: server`).
   - Plan: **Free**
   - Root Directory: `server`
   - Build Command: `npm ci && npm run build`
   - Start Command: `npm start`
   - Health Check Path: `/health`
3. Set the backend Environment Variables in Render:
   - `NODE_ENV` = `production`
   - `WORLD_SEED` = `42817`
   - `MAX_PLAYERS` = `100`
   - `CORS_ORIGINS` = `https://<your-github-username>.github.io`
   - `TURSO_DATABASE_URL` = `<your libsql://... URL>`
   - `TURSO_AUTH_TOKEN` = `<your Turso token>`
   - `ADMIN_PASSCODE` = `<strong private passcode for admin flight & WorldEdit>`
4. Deploy and copy your Render HTTPS URL (for example `https://minereal-global-server.onrender.com`).
   - Verify `https://<your-render-app>.onrender.com/health` returns `"status": "ok"` and `"storageMode": "turso"`.

---

## Step 3: Deploy the Frontend on GitHub Pages (₹0)

1. In your GitHub repository, open **Settings** &rarr; **Secrets and variables** &rarr; **Actions** &rarr; **Variables** tab.
2. Add a **New repository variable**:
   - Name: `VITE_MULTIPLAYER_WS_URL`
   - Value: `wss://<your-render-app>.onrender.com`
3. Open **Settings** &rarr; **Pages** &rarr; **Build and deployment** &rarr; **Source** and select **GitHub Actions**.
4. Trigger the **Deploy to GitHub Pages** workflow (or push a commit to `main`) so `.github/workflows/deploy.yml` builds `dist/` with `VITE_MULTIPLAYER_WS_URL` injected.
5. Open `https://<your-github-username>.github.io/<your-repo-name>/` and click **Join Global Multiplayer**.

---

## Free-Tier Limitations to Know

- **Cold Starts:** Render Free sleeps after 15 minutes with no inbound HTTP traffic. The first player joining after idle may wait 30–50 seconds while the server wakes up. Active players send lightweight `/health` keepalive pings while connected to prevent mid-game sleep.
- **Persistent Storage:** All block modifications, player positions/inventories, world clock, and global chat history are persisted in Turso rather than Render's ephemeral local filesystem, so data survives Render sleeps, restarts, and redeploys.
