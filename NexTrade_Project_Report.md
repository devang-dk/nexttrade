# NexTrade — Project Report

**Project Title:** NexTrade — A Full-Stack Stock Trading Platform with Real-Time Market Data, CI/CD Automation, and Cloud Deployment  

**Student Name:** Devang Khandelwal  

**Date:** May 2026  

**Repository:** `devang-dk/nexttrade` (GitHub)  

**Document version:** 2.0 (complete technical edition)  

**Purpose:** Comprehensive project report covering architecture, implementation, operations, and delivery — suitable for academic submission and industry review.

---

## Table of Contents

1. [Executive Summary](#1-executive-summary)  
2. [Product Scope & Capabilities](#2-product-scope--capabilities)  
3. [System Evolution (C++ → MERN)](#3-system-evolution-c--→-mern)  
4. [Architecture](#4-architecture)  
5. [Repository Structure](#5-repository-structure)  
6. [Technology Stack](#6-technology-stack)  
7. [Runtime Topology & Ports](#7-runtime-topology--ports)  
8. [Frontend Applications](#8-frontend-applications)  
9. [Backend (Node.js / Express)](#9-backend-nodejs--express)  
10. [Legacy Backend (C++ / Crow)](#10-legacy-backend-c--crow)  
11. [Database Design (MongoDB)](#11-database-design-mongodb)  
12. [Authentication & Authorization](#12-authentication--authorization)  
13. [Market Data & Real-Time Layer](#13-market-data--real-time-layer)  
14. [Trading & Portfolio Engine](#14-trading--portfolio-engine)  
15. [Payments & Transactions](#15-payments--transactions)  
16. [News & Sentiment](#16-news--sentiment)  
17. [REST API Reference (Complete)](#17-rest-api-reference-complete)  
18. [WebSocket / Socket.io Events](#18-websocket--socketio-events)  
19. [Observability (Prometheus & Grafana)](#19-observability-prometheus--grafana)  
20. [Containerization (Docker Compose)](#20-containerization-docker-compose)  
21. [CI/CD (Jenkins)](#21-cicd-jenkins)  
22. [Cloud Infrastructure (AWS + Terraform)](#22-cloud-infrastructure-aws--terraform)  
23. [Environment Variables & Secrets](#23-environment-variables--secrets)  
24. [Local Development Workflows](#24-local-development-workflows)  
25. [Benchmarks & Performance Testing](#25-benchmarks--performance-testing)  
26. [Security Posture](#26-security-posture)  
27. [Known Limitations & Technical Debt](#27-known-limitations--technical-debt)  
28. [Incidents, Bugs Fixed & Lessons Learned](#28-incidents-bugs-fixed--lessons-learned)  
29. [Future Roadmap](#29-future-roadmap)  
30. [Appendix: Related Docs in Repo](#30-appendix-related-docs-in-repo)  
31. [Appendix: References](#31-appendix-references)

---

## 1. Executive Summary

NexTrade is a **paper-trading stock platform** with live market data, portfolio tracking, order execution (market/limit/stop), deposits/withdrawals (mock payment gateway), financial news, multi-market screener, and operational monitoring. The **production path** is:

- **Primary backend:** Node.js 18+ / Express / Mongoose / Socket.io (`server/`)
- **Primary UI:** Static HTML/CSS/JS dark-theme trading interface (`frontend/`), served directly or via Nginx
- **React client:** Thin wrapper iframe to legacy UI on port 8081 (`client/`) — not a separate component library
- **Data store:** MongoDB 7.0
- **Market quotes:** Yahoo Finance via `yahoo-finance2` (no API key); Finnhub used for **news** when `MARKET_API_KEY` is set
- **Deployment:** Docker Compose on AWS EC2, images built/pushed by Jenkins, infra provisioned by Terraform

The project also retains a **legacy C++17 Crow backend** (`backend/`) for reference, local Windows builds, and historical comparison.

**Non-goals (current):** Live brokerage order routing, regulatory compliance (SEC/FINRA), real money movement via Stripe (mock only), horizontal auto-scaling (Compose, not Kubernetes).

---

## 2. Product Scope & Capabilities

| Capability | Description | Status |
|---|---|---|
| User registration / login | Email + password, JWT sessions | ✅ |
| Demo account | Server-side `POST /api/auth/demo` or frontend demo mode | ✅ |
| Google OAuth | ID token verification via `google-auth-library` | ✅ (config-dependent) |
| Phone OTP login | Twilio SMS + OTP collection | ✅ (config-dependent) |
| Live quotes & charts | Yahoo Finance; TradingView Lightweight Charts v4 | ✅ |
| Multi-market screener | US + IN, UK, DE, JP, HK universes | ✅ |
| Exchange session status | Per-market open/pre/after/closed + holidays | ✅ |
| FX to USD | exchangerate-api → Yahoo pair → fallback table | ✅ |
| Paper trading | Buy/sell; market fills immediately; limit/stop pending | ✅ |
| Order cancel | Pending orders only | ✅ |
| Portfolio & P&L | Holdings; summary endpoint; UI enriches with live prices | ✅ |
| Payments | Mock deposit/withdraw with delay simulation | ✅ |
| News | Finnhub market/company news + image proxy | ✅ |
| Metrics | Prometheus `/metrics` on backend | ✅ |
| CI/CD | Jenkins declarative pipeline | ✅ |
| IaC | Terraform VPC/EC2/EIP/SG/key | ✅ |
| Browser-only demo | `DEMO_MODE` in `frontend/assets/js/api.js` | ✅ |

**Default paper balance:** $10,000 USD per new user (User schema default).

**Tracked symbols (WebSocket poll batch in server.js):**  
`AAPL, TSLA, NVDA, MSFT, GOOGL, AMZN, META, NFLX, AMD, DIS`

---

## 3. System Evolution (C++ → MERN)

| Aspect | Legacy (`backend/`) | Current (`server/`) |
|---|---|---|
| Language | C++17 | Node.js (≥18) |
| HTTP | Crow | Express 4.x |
| MongoDB | mongocxx | Mongoose 7 |
| Password hashing | SHA-256 + salt (OpenSSL) | bcryptjs (10 rounds) |
| JWT | jwt-cpp | jsonwebtoken |
| Market data | Yahoo via libcurl | yahoo-finance2 |
| WebSocket | Crow `/ws/prices` | Socket.io |
| Default port | 8080 (`Common.h`) | 10000 (Docker/prod), 8080 (local `start.js`) |
| Build | CMake + vcpkg | npm |

Migration rationale: faster iteration, richer npm ecosystem, simpler Docker/Jenkins builds, aligned with MERN hiring expectations.

---

## 4. Architecture

### 4.1 Logical architecture

```
┌─────────────────────────────────────────────────────────────────┐
│  Clients                                                         │
│  • Static UI (frontend/) — primary UX                            │
│  • React shell (client/) — iframe → :8081                        │
│  • Vercel static deploy (frontend/ + vercel.json rewrites)       │
└────────────────────────────┬────────────────────────────────────┘
                             │ HTTPS/HTTP
                             │ REST /api/*  +  Socket.io
                             ▼
┌─────────────────────────────────────────────────────────────────┐
│  nextrade-server (Express)                                       │
│  Auth · Market · Portfolio · Orders · Payment · News           │
│  JWT middleware · Prometheus metrics · Socket.io hub             │
└──────────────┬──────────────────────────────┬───────────────────┘
               │                              │
               ▼                              ▼
     ┌─────────────────┐           ┌──────────────────────┐
     │ MongoDB 7.0      │           │ External APIs         │
     │ Database: Stock  │           │ Yahoo Finance (quotes)│
     │ (or nextrade)    │           │ Finnhub (news)        │
     └─────────────────┘           │ exchangerate-api (FX) │
                                     │ Twilio (SMS)          │
                                     │ SMTP (email)          │
                                     └──────────────────────┘

┌─────────────────────────────────────────────────────────────────┐
│  Platform layer (Docker Compose on EC2)                          │
│  Nginx (:8081) → proxy /api, /socket.io → server:10000           │
│  Prometheus (:9090) scrapes server /metrics                      │
│  Grafana (:3001) dashboards                                      │
│  Jenkins (:8090/jenkins) build → Docker Hub → SSH deploy         │
└─────────────────────────────────────────────────────────────────┘
```

### 4.2 Nginx reverse proxy (static frontend container)

File: `nginx.conf`

- Serves `frontend/` as static root
- `location /api/` → `http://server:10000`
- `location /socket.io/` → WebSocket upgrade to backend
- Aggressive cache for images/fonts; **no-cache** for JS/CSS (instant deploy visibility)

### 4.3 Network

Docker bridge network: `nextrade-net` (compose project name: `nextrade`).

---

## 5. Repository Structure

```
STOCK/  (NexTrade root)
├── frontend/                 # Primary trading UI (HTML + assets)
│   ├── index.html            # Auth
│   ├── dashboard.html        # Charts, watchlist, orders
│   ├── portfolio.html
│   ├── orders.html
│   ├── payment.html
│   ├── news.html
│   ├── screener.html
│   ├── vercel.json           # SPA-style rewrites for Vercel
│   └── assets/
│       ├── css/main.css
│       └── js/               # api, auth, charts, dashboard, ...
├── client/                   # React 18 shell (iframe legacy UI)
├── server/                   # Express API (production backend)
│   ├── server.js
│   ├── models/
│   ├── routes/
│   ├── middleware/
│   ├── services/
│   ├── Dockerfile
│   └── package.json
├── backend/                  # Legacy C++ Crow backend
│   ├── CMakeLists.txt
│   ├── vcpkg.json
│   ├── include/
│   └── src/
├── benchmarks/               # WS & order latency harnesses
├── monitoring/
│   ├── prometheus/prometheus.yml
│   └── grafana/              # provisioning + nextrade.json dashboard
├── terraform/                # AWS EC2 stack
├── jenkins/Dockerfile        # Custom Jenkins + Docker CLI + Node 18
├── docker-compose.yml
├── Jenkinsfile
├── nginx.conf
├── start.js                  # Interactive MERN setup menu
├── setup.ps1                 # Windows C++ backend bootstrap
├── .env.example
├── README.md
├── NexTrade_Project_Report.md
└── NexTrade_Project_Report.md  (this file)
```

**Docker Hub images (CI):**

- `ronnie75491/nextrade-server:latest` (and `:BUILD_NUMBER`)
- `ronnie75491/nextrade-client:latest`

**Jenkins image:** `stock-jenkins:latest` (local build from `jenkins/Dockerfile`)

---

## 6. Technology Stack

| Layer | Technology | Version / Notes |
|---|---|---|
| UI | HTML5, CSS, Vanilla JS | TradingView Lightweight Charts v4 |
| UI (alt) | React 18 | iframe host only |
| API | Express | 4.18.x |
| Real-time | socket.io / socket.io-client | 4.6.x |
| ODM | Mongoose | 7.x |
| DB | MongoDB | 7.0 (container) |
| Auth | JWT (HS256), bcryptjs | Google OAuth, phone OTP |
| Market data | yahoo-finance2 | Primary quotes/history |
| News | Finnhub REST | Requires `MARKET_API_KEY` |
| Email | Nodemailer | SMTP |
| SMS | Twilio | OTP |
| Metrics | prom-client | Prefix `nextrade_` |
| Containers | Docker, Compose v2 plugin | Multi-stage Dockerfiles |
| CI | Jenkins LTS JDK 21 | Declarative pipeline |
| IaC | Terraform | ≥1.5, AWS provider ~5.0 |
| Cloud | AWS EC2 Ubuntu 22.04 | ap-south-1 default |
| Monitoring | Prometheus 2.52, Grafana 10.4 | 15s scrape |
| Legacy API | C++17, Crow, mongocxx | vcpkg deps |
| Optional | @alpacahq/alpaca-trade-api | Root package.json (future broker) |

---

## 7. Runtime Topology & Ports

| Service | Container name | Host port | Internal | Notes |
|---|---|---|---|---|
| MongoDB | nextrade-mongodb | 27017 | 27017 | Volume `mongodb-data` |
| API | nextrade-server | **10000** | 10000 | Health: `GET /health` |
| React shell | nextrade-client | 3000 | 3000 | `serve` static build |
| Static UI + proxy | nextrade-frontend | **8081** | 80 | Nginx |
| Prometheus | nextrade-prometheus | 9090 | 9090 | 15d TSDB retention |
| Grafana | nextrade-grafana | **3001** | 3000 | Admin from env |
| Jenkins | nexttrade-jenkins | 8090, 50000 | 8080 | Prefix `/jenkins` |

**Port consistency note:** Local dev scripts (`start.js`, legacy README) often use **8080** for the Node server. Docker/production standardizes on **10000**. Nginx on 8081 proxies to 10000 in Compose.

**EC2 URLs pattern:** `http://<Elastic-IP>:<port>` — see Terraform outputs `app_urls`.

---

## 8. Frontend Applications

### 8.1 Static frontend (`frontend/`) — primary

**Pages:**

| File | Purpose |
|---|---|
| `index.html` | Login, register, demo, Google/phone auth hooks |
| `dashboard.html` | Charts, watchlist, order entry |
| `portfolio.html` | Holdings, allocation, P&L |
| `orders.html` | Order history, pending orders |
| `payment.html` | Deposit/withdraw UI |
| `news.html` | Market & symbol news |
| `screener.html` | Multi-market stock screener |

**Key JS modules (`frontend/assets/js/`):**

| Module | Role |
|---|---|
| `api.js` | REST client, demo engine, Socket.io `RealtimeMarketAPI`, scoped localStorage |
| `auth.js` | Session/JWT in localStorage |
| `config.js` | Optional `window.NEXTRADE_API_URL` for Vercel → remote API |
| `charts.js` | Lightweight Charts integration |
| `dashboard.js`, `portfolio.js`, `orders.js`, `payment.js`, `news.js`, `screener.js` | Page logic |
| `shared.js` | Shared UI helpers |

**Configuration:**

- `API_BASE = '/api'` — works with Nginx same-origin proxy (recommended for EC2/Docker)
- `DEMO_MODE` — when `true`, entirely client-side simulation; when `false`, requires backend + MongoDB
- `WS_BASE = window.location.origin` — Socket.io connects same host

**Vercel (`frontend/vercel.json`):**

- Rewrites: `/dashboard` → `dashboard.html`, etc.
- CORS header `*` on `/api/*` (API still hosted elsewhere unless serverless proxy added)

### 8.2 React client (`client/`)

- **Dependencies:** react-router-dom, axios, socket.io-client, recharts (recharts unused in current `App.js`)
- **App.js:** Full-viewport iframe to `http://localhost:8081/index.html` — production must set host or replace with env-based URL
- **Docker:** Multi-stage build → `serve -s build -l 3000`
- **Build arg:** `REACT_APP_API_URL` (injected at build; legacy UI uses relative `/api` when served via Nginx)

---

## 9. Backend (Node.js / Express)

**Entry:** `server/server.js`

**Middleware order:**

1. `cors()` — wide open (tighten via `FRONTEND_URL` in hardened deployments)
2. `express.json()`
3. `express.static('../frontend')` — optional direct static serve when not using Nginx
4. `metricsMiddleware` — Prometheus HTTP histograms/counters

**Route mounts:**

| Prefix | Module |
|---|---|
| `/api/auth` | `routes/auth.js` |
| `/api/market` | `routes/market.js` |
| `/api/portfolio` | `routes/portfolio.js` |
| `/api/orders` | `routes/orders.js` |
| `/api/payment` | `routes/payment.js` |
| `/api/news` | `routes/news.js` |

**Global endpoints:**

- `GET /health` — JSON status, version `1.0.0`
- `GET /metrics` — Prometheus text exposition

**MongoDB connection:**

- URI: `process.env.MONGODB_URI` default `mongodb://localhost:27017/Stock`
- On failure: logs error, continues (“memory mode” message — routes still expect DB for auth/trading)

**Socket.io:**

- CORS origin: `FRONTEND_URL` or `http://localhost:3000`
- Tracks `connectedClients`, per-socket symbol subscriptions
- Calls `marketDataService.initWebSocket` (Yahoo: no-op WS; updates via 30s polling batch)
- Emits `priceUpdate` (from callback) and `priceUpdates` (batch quotes)

**Dockerfile highlights:**

- `node:18-alpine`, non-root user `nextrade`
- Production deps only, `EXPOSE 10000`, wget healthcheck

---

## 10. Legacy Backend (C++ / Crow)

**Build:** CMake ≥3.16, vcpkg packages: crow, mongo-cxx-driver, nlohmann-json, curl, openssl, jwt-cpp, bcrypt.

**Constants (`backend/include/Common.h`):**

- `SERVER_PORT = 8080`, `WS_PORT = 8081`
- `STARTING_BALANCE = 10000`, `JWT_EXPIRY_HOURS = 24`
- DB: `mongodb://localhost:27017/`, database name `nextrade`

**Modules:**

| Component | Files |
|---|---|
| MongoDB pool | `MongoManager.cpp/.h` |
| Auth | `AuthController.cpp/.h` |
| Trading | `TradingController.cpp/.h` |
| Market data | `MarketDataService.cpp/.h` |
| Payments | `PaymentService.cpp/.h` |
| Server bootstrap | `main.cpp` — routes + WebSocket |

**Windows setup:** `setup.ps1` — prerequisites, vcpkg install, CMake Release build, launches `nextrade.exe`.

**Post-build:** Copies `frontend/` into build directory.

---

## 11. Database Design (MongoDB)

**Database name:** `Stock` (Compose/Jenkins sed patches) or `nextrade` (local scripts) — **standardize in deployment**.

### 11.1 Collections & schemas

#### `users`

| Field | Type | Notes |
|---|---|---|
| name | String | Required |
| email | String | Unique, lowercase, regex validated |
| password | String | bcrypt; `select: false`; required if `authProvider === 'local'` |
| authProvider | enum | `local`, `google`, `phone` |
| googleId | String | Sparse unique |
| phone | String | Sparse unique |
| avatar | String | From Google profile |
| balance | Number | Default 10000 |
| createdAt | Date | |

**Indexes:** unique on `email`; sparse unique on `googleId`, `phone`.

#### `portfolios`

| Field | Type |
|---|---|
| userId | ObjectId → User |
| symbol | String |
| shares | Number |
| avgPrice | Number |

**Index:** `{ userId: 1, symbol: 1 }` unique.

#### `orders`

| Field | Type |
|---|---|
| userId | ObjectId |
| symbol | String |
| type | `BUY` \| `SELL` |
| orderType | `market` \| `limit` \| `stop` |
| shares, price, total | Number |
| status | `PENDING` \| `FILLED` \| `CANCELLED` |
| timestamp | Date |

**Index:** `{ userId: 1, timestamp: -1 }`.

#### `transactions`

| Field | Type |
|---|---|
| userId | ObjectId |
| type | `DEPOSIT` \| `WITHDRAWAL` |
| amount | Number |
| status | `PENDING` \| `SUCCESS` \| `FAILED` |
| paymentId, last4 | String |
| timestamp | Date |

**Index:** `{ userId: 1, timestamp: -1 }`.

#### `otps` (phone auth)

| Field | Type |
|---|---|
| phone | String, indexed |
| code | String |
| attempts | Number, max 5 |
| expiresAt | Date, TTL index (10 min) |

---

## 12. Authentication & Authorization

### 12.1 JWT

- **Sign:** `jwt.sign({ id: user._id }, JWT_SECRET, { expiresIn: JWT_EXPIRY })`
- **Verify:** `middleware/auth.js` — `Authorization: Bearer <token>`
- **Default secret fallback:** `nextrade_jwt_secret_change_in_production` (must override in prod)

### 12.2 Auth endpoints (`routes/auth.js`)

| Method | Path | Auth | Description |
|---|---|---|---|
| POST | `/demo` | No | Create/reset demo user `demo@nextrade.com`, balance 10k |
| POST | `/register` | No | name, email, password ≥8; welcome email if enabled |
| POST | `/login` | No | Email/password; blocks Google-only accounts |
| GET | `/google/config` | No | `{ enabled, clientId }` |
| POST | `/google` | No | `credential` ID token |
| GET | `/me` | Yes | Current user JSON |
| POST | `/phone/request-otp` | No | Sends OTP; dev returns `devOtp` if SMS skipped |
| POST | `/phone/verify-otp` | No | Login or signup with name |

### 12.3 Protected routes

Uses `protect` middleware:

- Portfolio, orders, payment: **all routes protected**
- Market routes: **`protect` imported but not applied** — quotes/screener/status are **public** in current code
- News: mixed — `/img` public; Finnhub routes do not use `protect` in current code

**Hardening recommendation:** Apply JWT to sensitive market endpoints if API keys/rate limits are a concern.

---

## 13. Market Data & Real-Time Layer

### 13.1 `marketDataService.js` (Yahoo Finance)

- **Singleton** `yahoo-finance2` with suppressed notices
- **Quote cache TTL:** 30 seconds
- **batchGetQuotes:** chunks of 10, 300ms delay between chunks
- **Historical:** `chart()` for intraday resolutions `1,5,15,30,60`; `historical()` for D/W/M; 5-min hist cache; simulated fallback bars on failure
- **Fallback quotes:** deterministic simulated prices per symbol on Yahoo errors
- **WebSocket stubs:** `initWebSocket` logs only; real-time driven by server polling

### 13.2 Market routes (`routes/market.js`)

| Method | Path | Description |
|---|---|---|
| GET | `/status?market=us\|in\|uk\|de\|jp\|hk` | Session state, countdown, holiday calendar |
| GET | `/quote/:symbol` | Single quote |
| GET | `/quotes?symbols=A,B` | Batch |
| GET | `/history/:symbol?resolution=&from=&to=` | OHLCV bars (unix from/to required) |
| GET | `/search?q=` | Yahoo search, max 8 equities |
| GET | `/movers` | Top 5 by changePercent from popular list |
| GET | `/company/:symbol` | Industry, marketCap, employees |
| GET | `/screener?market=&refresh=true` | Cached 5 min; US universe ~50 names; intl universes in `SCREENER_UNIVERSES` |
| GET | `/exchange-rate/:fromCode` | FX → USD |

**Screener pre-warm:** US cache built 60s after server start.

### 13.3 Real-time delivery

1. **Socket.io** `subscribe` / `unsubscribe` events per client
2. **30s interval:** `batchGetQuotes(trackedSymbols)` → `io.to('prices').emit('priceUpdates', quotes)`  
   *(Note: clients may not join room `prices`; primary broadcast path is `io.emit('priceUpdate')` from Finnhub callback — with Yahoo stub, polling branch matters.)*

---

## 14. Trading & Portfolio Engine

### 14.1 Buy (`POST /api/orders/buy`)

**Body:** `{ symbol, shares, price, orderType }`

- **market:** balance check → deduct → `FILLED` order → update weighted avg cost in portfolio
- **limit/stop:** `PENDING` only (no balance hold — simplification)

### 14.2 Sell (`POST /api/orders/sell`)

- **market:** share check → credit balance → reduce/delete holding → `FILLED`
- **limit/stop:** `PENDING`

### 14.3 History & cancel

- `GET /api/orders/history?status=PENDING|FILLED|CANCELLED`
- `PATCH /api/orders/:id/cancel` — pending only

### 14.4 Portfolio

- `GET /api/portfolio` — enriches with **randomized** demo currentPrice (±1%) — production UI should use market quotes client-side for accurate P&L
- `GET /api/portfolio/summary` — cash, stocks value, total, gainLoss

---

## 15. Payments & Transactions

Mock gateway (`routes/payment.js`):

- **Deposit:** 1800ms simulated processing; increases balance; `Transaction` type `DEPOSIT`, status `SUCCESS`
- **Withdraw:** 1500ms delay; balance check
- **History:** sorted by timestamp desc

Stripe integration: not implemented; architecture reserved in legacy C++ comments and project report.

---

## 16. News & Sentiment

**Provider:** Finnhub (`MARKET_API_KEY`)

| Method | Path | Cache |
|---|---|---|
| GET | `/api/news/img?url=` | Image proxy, 10 min |
| GET | `/api/news/market?category=general\|forex\|crypto\|merger` | 5 min |
| GET | `/api/news/company/:symbol` | 7-day window, 5 min |
| GET | `/api/news/sentiment/:symbol` | Finnhub news-sentiment |

Failed image fetch → 1×1 transparent GIF.

---

## 17. REST API Reference (Complete)

Base URL examples:

- Docker API direct: `http://localhost:10000`
- Via Nginx UI: `http://localhost:8081/api`

### Health & metrics

| Method | Path | Auth |
|---|---|---|
| GET | `/health` | No |
| GET | `/metrics` | No |

### Auth — `/api/auth`

(See §12.2)

### Market — `/api/market`

(See §13.2)

### Portfolio — `/api/portfolio`

| Method | Path | Auth |
|---|---|---|
| GET | `/` | Yes |
| GET | `/summary` | Yes |

### Orders — `/api/orders`

| Method | Path | Auth |
|---|---|---|
| POST | `/buy` | Yes |
| POST | `/sell` | Yes |
| GET | `/history` | Yes |
| PATCH | `/:id/cancel` | Yes |

### Payment — `/api/payment`

| Method | Path | Auth |
|---|---|---|
| POST | `/deposit` | Yes |
| POST | `/withdraw` | Yes |
| GET | `/history` | Yes |

### News — `/api/news`

(See §16)

---

## 18. WebSocket / Socket.io Events

**Connection:** Same origin as UI or `FRONTEND_URL` CORS target.

| Event | Direction | Payload |
|---|---|---|
| `subscribe` | Client → Server | `string` or `string[]` symbols |
| `subscribed` | Server → Client | echo symbols |
| `unsubscribe` | Client → Server | symbols |
| `priceUpdate` | Server → Client | `{ symbol, price, change, changePercent, ... }` |
| `priceUpdates` | Server → Client | batch object/map of quotes |

Legacy C++ path used raw WebSocket `/ws/prices` — not compatible with Socket.io clients.

---

## 19. Observability (Prometheus & Grafana)

### 19.1 Metrics (`middleware/metrics.js`)

| Metric | Type | Labels |
|---|---|---|
| `nextrade_http_requests_total` | Counter | method, route, status_code |
| `nextrade_http_request_duration_ms` | Histogram | method, route, status_code |
| `nextrade_ws_connections_active` | Gauge | (defined; wire-up optional) |
| `nextrade_market_api_calls_total` | Counter | symbol, status |
| Default Node metrics | — | prefix `nextrade_` |

### 19.2 Prometheus config

- Scrape interval: **15s**
- Job `nextrade-server` → `server:10000/metrics`
- TSDB retention: **15 days**
- `--web.enable-lifecycle` for hot reload

### 19.3 Grafana

- Port **3001** (host) → container 3000
- Provisioning: `monitoring/grafana/provisioning/`
- Dashboard: `monitoring/grafana/dashboards/nextrade.json`
  - Request rate by route
  - p95 latency
  - 5xx error rate
  - Process memory / CPU (default metrics)

**Default credentials (compose):** `admin` / `nextrade123` — change via `GRAFANA_ADMIN_PASSWORD`.

---

## 20. Containerization (Docker Compose)

File: `docker-compose.yml`

**Volumes:**

- `mongodb-data`, `prometheus-data`, `grafana-data`, `jenkins-data`

**Server env:** See §23 — all injected from `.env`

**Health dependency chain:** `client` waits for `server` healthy; `prometheus` waits for `server` healthy.

**Commands:**

```bash
cp .env.example .env   # edit secrets
docker compose up -d --build
docker compose logs -f server
docker compose down
docker compose down -v   # destroys DB volume
```

---

## 21. CI/CD (Jenkins)

**File:** `Jenkinsfile` (declarative)

**Trigger:** `pollSCM('H/5 * * * *')` — every ~5 minutes

**Stages:**

1. Checkout  
2. Install (parallel): `server` npm omit dev; `client` npm legacy peer deps  
3. Test (parallel): `npm test --if-present` (optional)  
4. Build Images: tag `ronnie75491/nextrade-server:$BUILD_NUMBER` (+ client)  
5. Push (main/master only): also tag `latest`  
6. Deploy (main/master only): SCP `.env`, sed Mongo URI + JWT expiry, git reset hard, compose pull/up  

**Jenkins credentials (required for full pipeline):**

| ID | Type | Purpose |
|---|---|---|
| dockerhub-credentials | Username/password | Push images |
| deploy-host | Secret text | EC2 Elastic IP |
| deploy-server-ssh-key | SSH private key | PEM from Terraform |
| nextrade-env-file | Secret file | Production `.env` |

**Options:** 30 min timeout, no concurrent builds, keep 10 builds.

**Custom Jenkins image:** Docker CLI + compose plugin + Node 18; mounts `/var/run/docker.sock`; `privileged: true`.

---

## 22. Cloud Infrastructure (AWS + Terraform)

**Path:** `terraform/`

### 22.1 Resources

| Resource | Detail |
|---|---|
| TLS RSA key | 4096-bit → `nextrade-key.pem` local |
| aws_key_pair | `${project_name}-key` |
| VPC | 10.0.0.0/16, DNS enabled |
| Subnet | 10.0.1.0/24 public, AZ `${region}a` |
| IGW + route | 0.0.0.0/0 → IGW |
| Security group | Ingress 22,80,443,3000,3001,8081,9090,10000 |
| EC2 | Ubuntu 22.04 AMI, `instance_type` default t3.micro, 20GB gp3 encrypted |
| EIP | Static public IP |

**Variables (`variables.tf`):**

- `aws_region` default `ap-south-1`
- `instance_type` default `t3.micro`
- `project_name` default `nextrade`
- `dockerhub_user` default `ronnie75491`

**Outputs:** `ec2_public_ip`, `ssh_command`, `app_urls`, Jenkins credential setup text.

### 22.2 Bootstrap (`user-data.sh`)

1. apt update/upgrade  
2. Install Docker CE + compose plugin  
3. `ubuntu` user → docker group  
4. `/opt/nextrade` + placeholder `.env`  
5. Clone `https://github.com/devang-dk/nexttrade.git`  
6. Pre-pull Docker images  

**Deploy target directory on EC2:** `/opt/nextrade`

### 22.3 Workflow

```bash
cd terraform
terraform init
terraform plan
terraform apply
# Configure Jenkins credentials from outputs
# Push to main → pipeline deploys
```

**Security note:** Do not commit `*.pem` keys; rotate if exposed. Restrict SG port 22 to admin IPs in production.

---

## 23. Environment Variables & Secrets

Copy `.env.example` → `.env` at repo root for Compose.

| Variable | Purpose |
|---|---|
| MONGODB_URI | Mongo connection (Atlas or `mongodb://nextrade-mongodb:27017/Stock`) |
| JWT_SECRET | HS256 secret (≥32 chars) |
| JWT_EXPIRY | e.g. `24h`, `7d` (Jenkins patches to 7d on deploy) |
| GOOGLE_CLIENT_ID | Google Sign-In |
| MARKET_API_KEY | Finnhub (news; optional for quotes) |
| FRONTEND_URL | CORS for Socket.io |
| REACT_APP_API_URL | React build-time API base |
| MAIL_ENABLED, MAIL_FROM, SMTP_* | Email |
| SMS_ENABLED, TWILIO_* | Phone OTP |
| GRAFANA_ADMIN_USER/PASSWORD | Grafana login |
| PORT / NODE_ENV | Server (10000, production in container) |

**Never commit:** `.env`, PEM private keys, real API keys. Rotate any keys that appeared in example files.

---

## 24. Local Development Workflows

### 24.1 Fastest demo (no backend)

1. Open `frontend/index.html`  
2. Demo mode OR use backend `/api/auth/demo` from UI  

### 24.2 MERN local

```powershell
docker run -d -p 27017:27017 --name nextrade-mongo mongo:7.0
cd server && copy .env.example .env && npm install && npm run dev
# UI: serve frontend via nginx or open files; set API to http://localhost:8080 if not using proxy
```

Or: `node start.js` interactive menu.

### 24.3 Full stack Docker

```powershell
docker compose up -d --build
# UI: http://localhost:8081
# API: http://localhost:10000
```

### 24.4 Legacy C++ (Windows)

Run `setup.ps1` or manual CMake + vcpkg per `README.md`.

---

## 25. Benchmarks & Performance Testing

**Path:** `benchmarks/`

| Script | npm script | Measures |
|---|---|---|
| `ws-latency.js` | `bench:latency` | Socket.io tick latency p50/p95/p99 |
| `ws-concurrency.js` | `bench:concurrency` | Many concurrent WS clients |
| `order-latency.js` | `bench:orders` | REST order round-trip |

```bash
cd benchmarks && npm install
npm run bench:all
# Example: node ws-latency.js --host localhost --port 10000 --n 500
```

**Reported operational targets (project report, lab conditions):**

| Operation | ~Latency |
|---|---|
| Register | 50ms |
| Login | 30ms |
| Quote | 200ms |
| Portfolio | 40ms |
| Order | 60ms |
| WS UI update | <100ms |

---

## 26. Security Posture

| Control | Implementation |
|---|---|
| Password storage | bcrypt (10 rounds) |
| Transport | HTTPS recommended (not automated — Certbot future) |
| AuthZ | JWT on financial routes |
| OTP brute force | Max 5 attempts, TTL 10 min |
| Container user | Non-root `nextrade` in server/client images |
| EC2 disk | gp3 encrypted |
| Secrets | Env files, Jenkins credentials |
| CORS | Permissive today — restrict to `FRONTEND_URL` |
| Input validation | Basic on auth/orders/payment |
| Image proxy | SSRF risk if abused — validate URL scheme http(s) only |

---

## 27. Known Limitations & Technical Debt

1. **Limit/stop orders** stored as PENDING — no matching engine or price triggers.  
2. **Portfolio API** uses random price jitter — not live mark-to-market.  
3. **Market routes largely public** — rate limiting absent.  
4. **React client** hardcodes `localhost:8081` iframe URL.  
5. **Documentation drift:** `DOCKER_SETUP.md` mentions Redis and port 8080 backend — not in current compose.  
6. **Project report** cites Finnhub for all market data; code uses **Yahoo** for quotes.  
7. **Database name inconsistency:** `Stock` vs `nextrade`.  
8. **C++ and Node** both exist — clarify which is deployed (Node in Docker).  
9. **Alpaca dependency** at repo root unused.  
10. **No automated integration test suite** in CI (tests optional/skip).  
11. **Security group** exposes many ports to 0.0.0.0/0 — tighten for production.  
12. **Socket.io room `prices`** may not match all client subscriptions.

---

## 28. Incidents, Bugs Fixed & Lessons Learned

| Issue | Resolution |
|---|---|
| MongoDB queries used `"id"` instead of `_id` in C++ | Fixed in AuthController (login, getUserById, updateBalance) |
| Jenkins deploy Mongo URI for Windows dev | `sed` patch to `nextrade-mongodb:27017` on EC2 |
| Compose project name collisions | `name: nextrade` in compose file |
| Frontend hardcoded localhost | Relative `/api` + Nginx proxy |
| Finnhub rate limits | Yahoo primary; 30s polling; simulated fallback |
| OTP/SMS on Twilio trial | Dev mode exposes `devOtp` when SMS skipped |

---

## 29. Future Roadmap

1. Alpaca / IBKR live paper trading API (package stub present).  
2. Order matching worker for limit/stop.  
3. 2FA TOTP, email verification, password reset.  
4. Stripe real payments.  
5. Kubernetes (EKS) + HPA.  
6. Let's Encrypt TLS termination (Nginx or ALB).  
7. RBAC admin console.  
8. ML price forecasting module.  
9. React Native mobile client.  
10. Rate limiting (express-rate-limit) + WAF on ALB.

---

## 30. Appendix: Related Docs in Repo

| File | Contents |
|---|---|
| `README.md` | C++-centric quick start + API (legacy ports) |
| `NexTrade_Project_Report.md` | This complete project report |
| `MERN_MIGRATION_COMPLETE.md` | MERN migration notes |
| `MERN_SETUP_GUIDE.md` | Setup steps |
| `MONGODB_AUTHENTICATION_GUIDE.md` | Auth testing guide |
| `IMPLEMENTATION_SUMMARY.md` | MongoDB bugfixes + WebSocket frontend |
| `DOCKER_SETUP.md` | Compose guide (partially outdated) |
| `API_EXAMPLES.md` | curl examples via :8081 proxy |
| `LIVE_STOCK_PRICES_SETUP.md` | Market data setup |
| `CLIENT_IMPLEMENTATION_EXAMPLES.js` | Client integration samples |

---

## 31. Appendix: References

1. Mongoose — https://mongoosejs.com/docs/  
2. Express — https://expressjs.com/  
3. React — https://react.dev/  
4. Socket.io — https://socket.io/docs/  
5. Yahoo Finance (unofficial) — yahoo-finance2 npm  
6. Finnhub — https://finnhub.io/docs/api  
7. JWT — https://jwt.io/  
8. Prometheus — https://prometheus.io/docs/  
9. Grafana — https://grafana.com/docs/  
10. Jenkins Pipeline — https://www.jenkins.io/doc/book/pipeline/syntax/  
11. Terraform AWS — https://registry.terraform.io/providers/hashicorp/aws/latest/docs  
12. Docker Compose — https://docs.docker.com/compose/  
13. TradingView Lightweight Charts — https://tradingview.github.io/lightweight-charts/  
14. Crow C++ — https://crowcpp.org/  
15. AWS EC2 — https://docs.aws.amazon.com/ec2/  

---

## Document metadata

| Field | Value |
|---|---|
| Primary maintainer | Devang Khandelwal |
| Production backend | `server/` (Node.js) |
| Primary UI | `frontend/` (static) |
| Orchestration | Docker Compose |
| CI/CD | Jenkins → Docker Hub → EC2 SSH |
| IaC | Terraform (AWS ap-south-1 default) |
| Observability | Prometheus + Grafana |

*This document was generated from the live repository structure and source code. When code and docs disagree, **source code wins** — update this file after major changes.*
