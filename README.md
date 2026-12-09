# SafeHer

Personal safety platform connecting protected users, guardians, and volunteers with live location sharing and emergency SOS alerts.

## Setup (No Local MongoDB Installation Required)

SafeHer uses `MONGODB_URI` in `apps/backend/.env` so anyone can run the app against a hosted **MongoDB Atlas** database without installing MongoDB locally. (If no MongoDB server is reachable, the backend automatically falls back to an in-memory store for local testing.)

### 1. Install Dependencies

```bash
pnpm install
```

### 2. Configure Backend Environment

Edit `apps/backend/.env` (or copy `apps/backend/.env.example` to `apps/backend/.env`) and set `MONGODB_URI` to your MongoDB Atlas (or local MongoDB) instance link:

```env
PORT=4000
NODE_ENV=development
MONGODB_URI=mongodb+srv://<username>:<password>@<cluster>.mongodb.net/safeher?retryWrites=true&w=majority
AUTH_SECRET=replace-with-a-long-random-secret
CORS_ORIGIN=*
```

> If your MongoDB Atlas connection string omits a database name (for example `mongodb+srv://...mongodb.net/?retryWrites=true&w=majority`), SafeHer automatically uses the `safeher` database (configurable via `MONGODB_DB_NAME`).

Optional frontend configuration (`apps/web/.env.local`):

```env
NEXT_PUBLIC_API_URL=http://localhost:4000
```

### 3. Run Backend & Web App

```bash
# Terminal 1 - Backend API (http://localhost:4000)
pnpm dev:backend

# Terminal 2 - Web App (http://localhost:3000)
pnpm dev:web
```

### 4. Verify Database Connection

Check `GET http://localhost:4000/api/health` — the `database` field reports whether the backend is connected to MongoDB (`"mode": "mongodb"`) or running in fallback mode (`"mode": "in-memory-fallback"`).

### Local Verification & Testing
- Verified multi-browser SOS emergency broadcast, live GPS tracking, and volunteer alert workflow across Chrome and Firefox.

