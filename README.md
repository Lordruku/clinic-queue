# ClinicQueue — Production Electronic Queue Management System

[![Node.js](https://img.shields.io/badge/Node.js-%E2%89%A522.12-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![Fastify](https://img.shields.io/badge/Fastify-5.6-000000?logo=fastify&logoColor=white)](https://fastify.dev/)
[![React](https://img.shields.io/badge/React-19.2-61DAFB?logo=react&logoColor=111)](https://react.dev/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![SQLite WAL](https://img.shields.io/badge/SQLite-WAL%20%2B%20ACID-003B57?logo=sqlite&logoColor=white)](https://www.sqlite.org/wal.html)
[![WebSocket](https://img.shields.io/badge/Realtime-WebSocket-0EA5E9)](https://developer.mozilla.org/en-US/docs/Web/API/WebSockets_API)
[![i18n](https://img.shields.io/badge/i18n-EN%20%7C%20%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87%20(HK)%20%7C%20RU-10B981)](#multi-language-localization-en--%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-hk--ru)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)

> **Interactive Showcase:** [https://lordruku.github.io/clinic-queue/](https://lordruku.github.io/clinic-queue/)

**ClinicQueue** is a full-stack, zero-cloud, single-process electronic queue management system built for high-throughput outpatient clinics and medical centers. Originally engineered and deployed in daily clinical operations, this public portfolio edition ships with clean English demo medical center data, full **English / Traditional Chinese (Hong Kong `zh-HK`) / Russian** localization, an interactive thermal receipt engine, and a native C# `.NET 8` Windows WebView2 kiosk host.

---

## Production Impact

Deployed in live outpatient clinic operations to eliminate lobby bottlenecks between rapid document/lab visits and 15–30 minute physician intakes:

| Operational Metric | Before Deployment | After ClinicQueue | Improvement |
| --- | ---: | ---: | ---: |
| **Average Patient Waiting Time** | 30 min | **15 min** | **-50%** |
| **Average Window Service Time** | 5 min | **3 min** | **-40%** |
| **Concurrent Burst Integrity** | — | 300 concurrent requests / **0 duplicate tickets** | 100% ACID |
| **Automated Verification Suite** | — | **60 / 60** unit, HTTP, WS & race-condition tests passing | 0 failures |

---

## Visual Showcase

### 1. Visitor Kiosk — English (`en`) & Hong Kong Traditional Chinese (`zh-HK`)

Large-target touchscreen interface with configurable branching reason trees, inactivity auto-reset, anti-pinch-zoom guards, and silent receipt printing.

| Visitor Kiosk (`?lang=en`) | Visitor Kiosk — Hong Kong Traditional Chinese (`?lang=zh-HK`) |
| :---: | :---: |
| ![Visitor Kiosk in English](docs/assets/01-kiosk-en.png) | ![Visitor Kiosk in Traditional Chinese (HK)](docs/assets/02-kiosk-zh-hk.png) |

### 2. Public Lobby TV Display — English (`en`) & Hong Kong Traditional Chinese (`zh-HK`)

Dual-window call cards with real-time WebSocket updates, View Transitions animations, Web Audio chimes, tri-lingual Web Speech API announcements (`en-US`, `zh-HK`, `ru-RU`), wake-lock keep-awake loop, and 7 switchable layouts.

| Public TV Display (`?lang=en`) | Public TV Display — Hong Kong Traditional Chinese (`?lang=zh-HK`) |
| :---: | :---: |
| ![Public TV Display in English](docs/assets/03-display-en.png) | ![Public TV Display in Traditional Chinese (HK)](docs/assets/04-display-zh-hk.png) |

### 3. Operator Console & Reception Desk

Authenticated staff console with exclusive window leases + 20s heartbeats, atomic **Complete & Call Next** continuous flow (`Enter` shortcut), live shift KPIs, FIFO-bypass audit prompts, and assisted Reception Desk ticketing with optional VIP priority boost (`+10`).

| Operator Console (`/operator`) | Reception Desk (`/desk`) |
| :---: | :---: |
| ![Operator Console](docs/assets/05-operator-en.png) | ![Reception Desk](docs/assets/08-desk-en.png) |

### 4. Admin Control Center — Reason Tree Builder & Clinic Analytics

Zero-downtime configuration of the kiosk tree with live button previews, per-service base priority weights, window-to-service routing, role capabilities, receipt layout preview + ruler calibration, audit logs, and CSV throughput exports.

| Visit Reason Tree Builder (`/admin?section=reasons`) | Clinic Analytics & CSV Export (`/admin?section=stats`) |
| :---: | :---: |
| ![Admin Reason Tree Builder](docs/assets/06-admin-tree-en.png) | ![Admin Analytics](docs/assets/07-admin-analytics-en.png) |

---

## System Architecture

```mermaid
flowchart LR
  subgraph Panels["5 Real-Time Browser Panels (React 19 + Vite SPA)"]
    K["/kiosk<br/>Visitor Touch Kiosk<br/>(Browser or C# WebView2)"]
    D["/display<br/>Lobby TV Board<br/>(Chime + Speech API)"]
    O["/operator<br/>Operator Console<br/>(Lease + Continuous Flow)"]
    R["/desk<br/>Reception Desk<br/>(Assisted + VIP Boost)"]
    A["/admin<br/>Admin & Analytics<br/>(Tree, Routing, CSV, Audit)"]
  end

  subgraph Core["Single Node.js Process (Fastify 5 + TypeScript)"]
    API["REST API<br/>CSRF + Session Cookies<br/>Rate Limiter + Idempotency"]
    WS["WebSocket Hub<br/>State Snapshots +<br/>lastEventId Journal Replay"]
    Q["Queue Domain Service<br/>Weighted Priority + Aging<br/>No-Show Timer + Day Rollover"]
    P["PrintService<br/>Sequential Job Queue<br/>(Mock / System / ESC-POS)"]
  end

  subgraph Storage["Local Persistence"]
    DB[("SQLite (WAL Mode)<br/>BEGIN IMMEDIATE ACID<br/>Partial UNIQUE Window Lock<br/>Transactional events Table")]
  end

  K & D & O & R & A <-->|"HTTP JSON + WS"| API
  K & D & O & R & A <-->|"Push Events"| WS
  API --> Q
  API --> P
  Q -->|"Atomic TX"| DB
  P --> DB
  DB -->|"Committed Envelopes"| WS
```

### Five Browser Panels

| Route | Panel | Primary Responsibilities |
| --- | --- | --- |
| `/kiosk` | **Visitor Kiosk** | Branching category/service navigation, confirmation prompt, ticket issuance with `Idempotency-Key`, live position/ETA, silent printing, inactivity reset. |
| `/display` | **Public TV Display** | Dual active call cards, "Get Ready" queue preview, 7 board layouts, Web Audio chime + SpeechSynthesis in `en-US` / `zh-HK` / `ru-RU`, disconnect stale watchdog. |
| `/operator` | **Operator Console** | Session-bound window leases, `Enter`-driven continuous flow (`complete-and-call-next`), recall cooldown/limits, no-show handling, live shift throughput card. |
| `/admin` | **Admin & Analytics** | Visual reason-tree builder with cycle protection, service priority weights, window-to-service routing, RBAC, receipt designer + calibration ruler, daily stats CSV, 7-day audit trail. |
| `/desk` | **Reception Desk** | Staff-assisted ticket issuance for walk-ins, optional VIP priority (`+10`, gated by `desk.priority` capability), server-side print job status tracking. |

---

## Engineering Highlights

### 1. Weighted Priority + Anti-Starvation Aging Scheduler
Clinics face a classic scheduling conflict: 30-minute comprehensive check-ups clog windows while 3-minute certificate or lab-result pickups pile up behind them — yet strict priority queues starve long visits. ClinicQueue solves this with a single deterministic SQLite scoring formula inside `BEGIN IMMEDIATE` transactions (`src/server/services/queue.ts`):

```sql
ORDER BY (
  t.priority                                               -- Manual VIP boost (0 or +10)
  + s.base_priority                                        -- Service tier weight (0..100, e.g. Express = 30, Check-up = 0)
  + MIN(50, MAX(0, (? - t.queue_entered_at) / 60000.0 * 2)) -- Anti-starvation aging (+2 pts/min waited, capped at +50)
) DESC, t.queue_entered_at ASC, t.created_at ASC, t.rowid ASC
```

- **Fast-track throughput**: Fresh express tickets (`base_priority: 30`) jump ahead of newly arrived 30-minute intakes (`base_priority: 0`).
- **Guaranteed fairness**: After waiting 15 minutes, a long-visit ticket accumulates `+30` aging points and overtakes newly arriving express tickets; aging caps at `+50` so urgent VIP cases still retain deterministic precedence.
- **ETA Simulation**: Real-time wait estimates simulate active operator window leases and 7-day rolling actual service durations (`finished_at - serving_at`) rather than naive queue length.

### 2. Chrome Silent Kiosk Printing & Thermal Roll Orientation Fix
Thermal receipt printers (80 mm / 58 mm rolls) frequently fail under browser `--kiosk-printing`: hidden `0×0` iframes print blank sheets, estimated heights spill onto a second sheet, and Chromium auto-rotates short receipts (`80 mm × 55 mm`, where width > height) into landscape mode, slicing text in half.

ClinicQueue eliminates these failure modes across both browser (`src/web/print.ts`, `src/shared/receipt.ts`) and native desktop (`src/desktop/ReceiptPrinting.cs`, `Program.cs`):
- **Real-width isolated iframe**: Renders the receipt at exact roll width (`80mm` or `58mm`), awaits `document.fonts.ready`, measures actual DOM height (`px → mm + 2mm` feed margin), and rewrites `@page { size: 80mm <height>mm; margin: 0; }` before printing.
- **Native `.NET 8` WebView2 Kiosk Host**: Provides a fullscreen, lock-down Windows shell with a dedicated hidden print `WebView2` invoking `CoreWebView2.PrintAsync` with `Portrait` orientation locked and custom physical `PageWidth`/`PageHeight` matching CSS dimensions — completely eliminating browser print dialogs and rotation bugs.
- **Three Paper-Saving Templates + Ruler Calibration**: Switch between `Standard` (~120 mm), `Compact` (~75 mm, `-38%` paper), and `Ultra-Eco` (~40 mm, `-67%` paper), verified with a printable millimeter calibration ruler.
- **Pluggable Server Drivers**: `PrintDriver` interface supports `mock`, OS spooler (`system`, injection-safe PowerShell/CUPS `lpr` with full UTF-8 / CJK support), and direct raw `escpos` (TCP:9100 / USB serial with CP866 encoding for Latin/Cyrillic, cash-drawer/LED pulse `ESC p`, and auto-cut `GS V`; for Traditional Chinese `zh-HK` thermal slips, use the `system` OS spooler or `browser` / WebView2 silent print path). Switching drivers in Admin Settings reloads the active driver at runtime without restarting.

### 3. Single-Process SQLite WAL + Transactional WebSocket Sync
- **Zero-ops deployment**: A single Node.js process serves HTTP REST, WebSocket push, static React assets, background timers (no-show timeout + business-day rollover), and SQLite in WAL mode — zero Redis, RabbitMQ, or external database required.
- **True database-level invariants**: A partial unique index `CREATE UNIQUE INDEX ux_tickets_active_window ON tickets(window_id) WHERE status IN ('called','serving')` guarantees no window can ever hold two active tickets, proven under multi-worker SQLite contention tests.
- **Lossless real-time replay**: Domain events are inserted into the `events` table inside the **same SQLite transaction** as ticket state transitions, then broadcast over WebSocket. Reconnecting clients send `lastEventId` to replay missed events or receive `resync.required`.
- **Idempotency & Security**: Ticket issuance, call-next, and print endpoints enforce `Idempotency-Key` with SHA-256 payload verification (replaying identical requests safely and rejecting payload mismatches with `409 IDEMPOTENCY_MISMATCH`), alongside `HttpOnly` session cookies, CSRF tokens, Origin checks, scrypt password hashing, and scoped rate limiting.

### Multi-Language Localization (`EN` | `繁體中文 (HK)` | `RU`)
- Instant tri-lingual switching across all 5 browser panels, printed thermal receipts, calibration sheets, and lobby TV Web Speech API voice announcements (`en-US`, `zh-HK`, `ru-RU`).
- Accessible `EN | 繁體 | RU` switcher persisted in `localStorage` (`clinicqueue_lang`) and deep-linkable via URL query parameter (e.g., `/kiosk?lang=zh-HK`, `/display?lang=en`, `/operator?lang=ru`).
- Default English demo seed data automatically localizes into authentic Hong Kong Traditional Chinese medical terminology (e.g., `初次診症檢查`, `抽血及化驗`, `醫生證明書`, `請前往 2 號櫃檯`) and Russian, while custom admin-created services pass through unmodified.

---

## Quick Start

### Prerequisites
- **Node.js `>= 22.12`** (LTS recommended) and `npm`

### Run Production Build Locally

```bash
git clone https://github.com/Lordruku/clinic-queue.git
cd clinic-queue
cp .env.example .env          # optional: customize PORT / DATA_DIR / BOOTSTRAP_ADMIN_PASSWORD / PRINT_DRIVER
npm install
npm run build                 # compiles server (tsc) + SPA (vite) + verifies dist assets
npm start                     # loads .env (if present) and launches single process on http://localhost:3000
```

Open **`http://localhost:3000`** to access the Hub and launch any of the 5 panels:
- Kiosk: `http://localhost:3000/kiosk` (try `?lang=zh-HK` or `?lang=ru`)
- Lobby TV Display: `http://localhost:3000/display`
- Operator Console: `http://localhost:3000/operator`
- Admin & Analytics: `http://localhost:3000/admin`
- Reception Desk: `http://localhost:3000/desk`

### Development Mode (Hot Reload)

```bash
# Terminal 1 — TypeScript server compiler in watch mode
npm run dev:server
# Terminal 2 — Auto-restarting Node.js server runtime (loads .env)
npm run dev:run
# Terminal 3 — Vite SPA dev server (proxies /api, /print, /health, /ws -> :3000)
npm run dev:web
```

### Local Demo Credentials

On first startup against an empty `DATA_DIR`, the server automatically runs SQLite migrations and seeds the following **local-only demo accounts** (always change passwords before any production use):

| Username | Password | Role | Assigned Window / Capabilities |
| --- | --- | --- | --- |
| `admin` | `admin123` *(or `BOOTSTRAP_ADMIN_PASSWORD`)* | `admin` | Full system access + any window override |
| `operator1` | `operator123` | `operator` | Window 1 (`General Intake`) |
| `operator2` | `operator123` | `operator` | Window 2 (`Express & Certificates`) |
| `desk1` | `desk123` | `operator` | Reception Desk (`desk.issue`, `desk.priority`) |

---

## Testing & Verification

```bash
npm run check     # Strict TypeScript type-checking (server + web)
npm test          # 60 automated domain, HTTP, WebSocket, print, security & multi-worker race tests
npm run build     # Full production compile + dist JS syntax & asset integrity verification
node scripts/loadtest/run.mjs  # Optional: 150-visitor wave + 300-request burst stress test
```

---

## Project Structure

```text
clinic-queue/
├── src/
│   ├── server/
│   │   ├── db/            # SQLite WAL connection, lockfile recovery, migrations, demo catalog seed
│   │   ├── printing/      # PrintService queue + PrintDriver implementations (mock, system, escpos)
│   │   ├── realtime/      # WebSocket hub, snapshot builders, lastEventId journal replay
│   │   ├── routes/        # Fastify routes (auth, public, queue, admin, print, favicon)
│   │   ├── security/      # scrypt password hashing, HttpOnly sessions, CSRF validation
│   │   └── services/      # Queue domain, weighted aging scheduler, window leases, operator stats
│   ├── web/
│   │   ├── panels/        # 5 React panels: Kiosk, Display, Operator, Admin, Desk
│   │   ├── components/    # Receipt renderer, ErrorBoundary
│   │   ├── api/           # Typed HTTP client, WebSocket reconnect hook, TV keepAwake
│   │   ├── i18n.tsx       # React i18n provider & accessible EN | 繁體 | RU switcher
│   │   └── print.ts       # Isolated real-width iframe & native WebView2 receipt print engine
│   ├── shared/            # Shared DTOs, WS type guards, receipt layout, tri-lingual dictionary
│   ├── desktop/           # C# .NET 8 Windows WebView2 fullscreen kiosk & silent PrintAsync host
│   └── tests/             # 60 node:test domain, HTTP, WebSocket, print, security, and concurrency tests
├── scripts/               # Build verification & load-testing harness
├── docs/                  # GitHub Pages showcase website (index.html, styles.css, assets/)
└── .env.example           # Environment configuration template
```

---

## Author & Contact

**Dmitrii Alekhin**
- Email: [DmitryAlekhinUS@gmail.com](mailto:DmitryAlekhinUS@gmail.com)
- License: [MIT](LICENSE)
