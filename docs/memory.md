# Project Memory & AI Handoff Document: Project Bash

**Project Name:** Bash

**Architecture Version:** 2.1 (Node.js / Electron Stealth Desktop Architecture)

**Last Updated:** 2026-12-02

**Current Phase:** Phase 3 (Backend WebSocket Gateway & Streaming Transcription) — Milestone 3.4 Complete (Pending Phase 3 Gate Verification & Learning Checkpoint)

**Next Action:** Verify **Phase 3 Ending Conditions** (live `INT`/`YOU` transcript test with Deepgram key, $< 600\text{ ms}$ latency, $30\text{ s}$ pause/resume, server restart auto-reconnect) and answer the **Phase 3 Learning Checkpoint**, then advance to **Phase 4 (Milestone 4.1: Sliding Context Window Manager)**.

> **MANDATORY AI UPDATE PROTOCOL (DEFAULT BEHAVIOR)**
>
> Any AI assistant working on this repository **MUST** read `docs/rules.md` and `docs/memory.md` at the start of every session and **MUST automatically update this file upon completing every minor milestone** (or after any architectural pivot, major bug fix, or blocker discovery) **without waiting for the user to ask**.
>
> Every update must refresh:
>
> 1. `Last Updated`, `Current Phase`, and `Next Action` in the header.
>
> 2. Section 4 (`Immediate Focus & Next Steps`).
>
> 3. Section 5 (`Master Progress Tracker`) checkboxes and status tags.
>
> 4. Section 6 (`File & Workspace Inventory`) for newly created/modified key modules.
>
> 5. Section 7 (`Milestone Completion Log`) with a dated entry and verification summary.

## 1. Fast AI Onboarding: What Is Project Bash?

**Project Bash** is a personal, low-latency, desktop-native AI interview copilot built for **Windows 10/11 (x64)**. It captures bidirectional audio in real time (system output = interviewer, microphone = candidate), streams live audio to a Speech-to-Text engine, and renders concise, scannable bullet-point hints inside a transparent, always-on-top desktop overlay that is programmatically excluded from screen sharing and screen recording.

### Canonical Reference Documents

Always cross-check these files before making structural decisions:

* **`docs/rules.md`** — Universal AI assistant rules, MUST/MUST NOT guardrails, mandatory decision trade-off justifications, behind-the-scenes package/mechanism deep-dives, and automatic `docs/memory.md` update protocol.

* **`docs/bash_prd.md`** — Product requirements, user goals, stealth requirements, and NFRs (v2.1).

* **`docs/architecture.md`** — Full system design, Electron process model, stereo PCM audio pipeline, WebSocket/REST protocols, CAS rate limiter, MongoDB schema, and latency budget.

* **`docs/phases.md`** — Sequential 7-phase roadmap (`Phase 0` through `Phase 6`), split into minor milestones (Core, Third-Party Packages, UI) with explicit Ending Conditions and Learning Checkpoints.

* **`docs/memory.md`** *(this file)* — Single source of truth for current project progress, completed work, active context, and next steps.

### Primary Tech Stack

* **Desktop Client:** Electron (Main + Preload + Renderer), React, TypeScript, Tailwind CSS, Vite, Web Audio API (`AudioWorklet`).

* **Backend Server:** Node.js, TypeScript, Express, WebSockets (`ws`), Zod, Pino.

* **Database:** MongoDB (local Docker for dev; Mongoose / native driver).

* **AI Services:** Deepgram Streaming STT (`nova-2`), Gemini Flash (primary LLM), Groq (secondary failover LLM).

* **Packaging:** `electron-builder` (Windows x64 portable `.exe` / NSIS).

## 2. MVP Definition (v1.0 Scope)

The project is considered **MVP Complete** only when all of the following are verified end-to-end on Windows 10/11:

1. **Invisible Desktop Overlay:** Borderless, transparent, always-on-top, non-focus-stealing, click-through Electron HUD excluded from screen capture (`setContentProtection(true)` $\to$ `WDA_EXCLUDEFROMCAPTURE`) and hidden from Taskbar / `Alt+Tab`, controlled via global hotkeys (`Ctrl+Shift+H/I/Space/X`).

2. **Dual-Channel Audio Capture:** Simultaneous capture of Windows system audio loopback (Channel 0 / Interviewer) and microphone (Channel 1 / Candidate), resampled in an `AudioWorklet` to interleaved $16000\text{ Hz}$, $16\text{-bit}$ signed PCM stereo chunks ($100\text{ ms}$ frames, $64\text{ KB/s}$).

3. **Real-Time Transcription & Hints:** WebSocket streaming to Node.js backend $\to$ Deepgram multichannel STT $\to$ sliding context window ($3\text{--}5\text{ min}$ rolling buffer) $\to$ smart question trigger + manual hotkey override $\to$ streaming LLM hints ($2\text{--}4$ concise bullet points) in under $2.5\text{ s}$ Time-to-First-Hint.

4. **Cost & Concurrency Protection:** Fixed-window rate limiter using atomic Compare-And-Swap (`Atomics.compareExchange`) guarding LLM calls.

5. **Auth, Persistence & Privacy:** JWT-authenticated REST + WebSocket handshake, MongoDB persistence (bucketed `transcript_chunks`, `profiles`, `sessions`, `hints`), OS-encrypted client token storage (`safeStorage`), and an **Ephemeral Mode** toggle (zero DB writes).

6. **Clean Packaging:** Distributable Windows `.exe` built via `electron-builder` with zero API secrets bundled on the client.

### Explicitly Out of Scope for MVP (Post-MVP)

* macOS / Linux support.

* Screen OCR / multimodal screenshot capture.

* Advanced C++ DLL injection / kernel-level anti-cheat evasion.

* Multi-region Redis cluster scaling (single-node atomic CAS is MVP; Redis Lua is future scale).

## 3. Locked Architectural Decisions & Invariants

Do **not** reverse these decisions unless explicitly instructed by the user:

1. **Node/Electron Stack:** Pivoted from Browser Extension $\to$ Tauri/Rust $\to$ **Electron (Node.js/TypeScript)** to keep a unified JS/TS stack while retaining native OS screen-capture exclusion via `win.setContentProtection(true)`.

2. **Strict Electron Security:** Always enforce `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, and typed `contextBridge` IPC.

3. **Zero Client Secrets:** Deepgram, Gemini, Groq, and MongoDB credentials live **exclusively** on the Node.js backend.

4. **Stereo Multichannel over Mono Mixing:** Keep System Audio on Channel 0 and Mic on Channel 1 for $100\%$ deterministic speaker attribution in Deepgram without diarization latency.

5. **Learning-First Workflow:** Build **one minor milestone at a time**, justify every decision against its alternatives, explain every new package/mechanism behind the scenes (per `docs/rules.md`), and pass each phase's Learning Checkpoint and Ending Conditions before moving forward.

## 4. Immediate Focus & Next Steps

* **What Has Been Done Until Now:**

  * Completed all 5 pre-development governance and design documents (`bash_prd.md`, `architecture.md`, `phases.md`, `memory.md`, `rules.md`).

  * **Completed Milestone 0.1 (Monorepo & Tooling Setup):** Initialized `pnpm` workspace with `packages/shared`, `apps/desktop`, and `apps/server`. Configured `tsconfig.base.json` and project references (`composite: true`), ESLint 9 + Prettier, root convenience scripts (`typecheck`, `format`, `lint`, `dev:server`).

  * **Completed Milestone 0.2 (Third-Party Packages & Local Infrastructure):** Installed `zod`, `dotenv`, and `tsx`. Created `docker-compose.yml` for local MongoDB 7.0 container. Built fail-fast `env.ts` configuration loader in `apps/server` with Zod validation.

  * **Completed Milestone 0.3 (Shared Protocol Contracts):** Defined strongly typed discriminated unions for WebSocket control frames in `ws-protocol.ts` (with runtime Zod schemas and type guards), Electron IPC channels and signatures in `ipc-channels.ts`, and core domain DTOs (`TranscriptUtterance`, `HintDTO`, `ProfileDTO`, `UserSettings`, `SessionDTO`) in `models.ts`. Verified cross-package consumption in both `apps/server` and `apps/desktop`.

  * **Phase 0 Gate Verified:** All Phase 0 Ending Conditions met.

  * **Completed Milestone 1.1 (Third-Party Packages & Desktop Boilerplate):** Scaffolded `apps/desktop` with `electron`, `vite`, `react`, `react-dom`, `tailwindcss`, `vite-plugin-electron/simple`, `postcss`, and `autoprefixer`. Configured Electron Main process with single-instance lock (`app.requestSingleInstanceLock()`), Preload script with typed `contextBridge`, React 19 root with Tailwind CSS styling, and Vite dev/build workflows. Verified duplicate instance rejection, second-instance IPC focus signaling, clean build artifacts, and passing monorepo-wide typecheck/lint.

  * **Completed Milestone 1.2 (Stealth Overlay BrowserWindow):** Transformed `BrowserWindow` into a frameless, transparent overlay (`frame: false`, `transparent: true`, `hasShadow: false`, `focusable: false`, `skipTaskbar: true`, `resizable: false`, `alwaysOnTop: true, 'screen-saver'`) centered horizontally near the top edge of the primary display. Activated OS-level screen-capture exclusion via `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`), click-through mouse passthrough via `setIgnoreMouseEvents(true, { forward: true })`, and implemented the IPC handler for `IPC_CHANNELS.SET_CLICK_THROUGH`. Updated `index.html`, `index.css`, and `App.tsx` to render transparent glass with a low-glare floating card.

  * **Completed Milestone 1.3 (Secure Preload Bridge, Global Hotkeys & System Tray):** Built dedicated Windows System Tray controller in `electron/tray.ts` generating a 16x16 RGBA in-memory icon with Toggle Visibility, Toggle Interactive, and Quit menus. Registered OS-wide global shortcuts via `globalShortcut` in `electron/main.ts` (`Ctrl+Shift+H` for hide/show, `Ctrl+Shift+I` for click-through toggle, `Ctrl+Shift+Space` for manual trigger, and `Ctrl+Shift+X` for context flush). Exposed typed subscriber APIs on `window.bashAPI` via `preload.ts` (`contextBridge`) with automatic unlistener cleanup. Wired reactive state in `App.tsx` to dynamically flip between `LOCKED (Click-Through)` and `INTERACTIVE (Draggable)` modes, enable window dragging when unlocked (`-webkit-app-region: drag`), and display transient toast notifications on trigger/clear hotkeys. Handled clean teardown (`unregisterAll`, `destroySystemTray`) on `will-quit`.

  * **Completed Milestone 1.4 (UI Milestone: Minimalist Overlay HUD):** Decomposed `App.tsx` into modular, production-ready components: `OverlayHUD.tsx` (floating frosted-glass card, dynamic drag handle region, scan-optimized technical hint layout with bold tags for Approach/Concurrency/Complexity/Edge Cases, and transient hotkey toasts) and `StatusBar.tsx` (live connection dot, project title, dynamic `LOCKED` vs. `INTERACTIVE` badges, and `STEALTH` indicator with explicit no-drag styles). `App.tsx` serves as the clean reactive orchestrator wired to `window.bashAPI`. Verified clean build, format, lint, and typecheck.

  * **UI Refinement (Transparent Dark IDE Theme):** Replaced default bluish `slate-900` palette with neutral dark IDE glass matching editor background (`#181818` / RGB 24, 24, 24 at $90\%$ opacity with `backdrop-blur-md`), dark inner hint container (`#121212/85`), subtle white borders (`border-white/10` and `border-white/5`), neutral gray typography, and crisp white bold tags for distraction-free peripheral readability.

  * **Completed Milestone 2.1 (System Loopback & Microphone Stream Acquisition):** Configured Electron Main process media handlers (`session.defaultSession.setDisplayMediaRequestHandler`) to programmatically grant system loopback audio (`audio: 'loopback'`) from the primary display and auto-approve media permissions (`media`, `display-capture`) without user picker modals. Implemented `apps/desktop/src/audio/capture.ts` (and re-export hub `index.ts`) acquiring the system loopback `MediaStream` (immediately stopping and removing dummy video tracks to eliminate GPU/rendering overhead) and candidate microphone `MediaStream` (with WebRTC DSP constraints: `echoCancellation`, `noiseSuppression`, `autoGainControl`). Implemented `acquireDualAudioStreams()` with parallel resolution, atomic track cleanup on partial rejection, and a unified `stopAll()` lifecycle teardown function. Verified with 7 passing unit tests (`capture.test.ts`), strict monorepo typecheck, format, and production builds.

  * **Completed Milestone 2.2 (Stereo Graph & Custom AudioWorkletProcessor):** Built pure DSP codec and exact rational phase-accumulator resampler in `apps/desktop/src/audio/pcm-codec.ts` (`StereoPcmFrameBuilder`, `float32ToInt16`) converting arbitrary native sample rates (e.g. $48000\text{ Hz}$, $44100\text{ Hz}$) to interleaved $16000\text{ Hz}$ `Int16` stereo (`[L0, R0, L1, R1, ...]`) in exact $100\text{ ms}$ / $6400\text{-byte}$ chunks with RMS level telemetry. Implemented `BashPcmProcessor` in `apps/desktop/src/audio/pcm-worklet.ts` running on the dedicated `AudioWorkletGlobalScope` thread and transferring `ArrayBuffer` chunks zero-copy via `port.postMessage(..., [buffer])`. Implemented `createStereoPcmPipeline()` in `apps/desktop/src/audio/pipeline.ts` connecting `systemStream` (Ch 0) and `micStream` (Ch 1) through `ChannelMergerNode(2)` $\to$ `AudioWorkletNode` $\to$ zero-gain `GainNode` sink (`audioContext.destination`) with clean teardown and reset controls. Added strict ambient types (`audioworklet.d.ts`, `vite-env.d.ts`) and 7 unit tests in `pcm-codec.test.ts`.

  * **Completed Milestone 2.3 (UI Milestone: Dual-Channel Audio Meters & Local 5s `.wav` Loopback Verifier):** Added `SET_OVERLAY_HEIGHT` typed IPC channel across `packages/shared`, `preload.ts`, and `main.ts` paired with a `ResizeObserver` in `OverlayHUD.tsx` so expanding/collapsing drawers dynamically resizes the transparent `BrowserWindow`. Implemented `apps/desktop/src/audio/wav-encoder.ts` (`encodeWavBytes`, `createWavBlob`) writing standard 44-byte RIFF/WAVE PCM16 stereo headers. Built `apps/desktop/src/hooks/useAudioPipeline.ts` managing dual-stream lifecycle, dBFS-scaled RMS meter levels, dev-mode 1s console throughput telemetry, and a 5-second (50-frame) `.wav` recorder with local playback and file download. Updated `StatusBar.tsx` with a collapsible Audio Diagnostics panel displaying independent GPU-composited (`scaleX`) **CH0 SYS** and **CH1 MIC** level meters and dev `.wav` test controls. Verified with 17 unit tests (`capture`, `pcm-codec`, `wav-encoder`), `tsc -b`, `eslint`, `prettier`, and Vite production bundle emitting `dist/assets/pcm-worklet-*.js`.

  * **Completed Milestone 3.1 (Third-Party Packages & Node.js Gateway Scaffold):** Installed `express`, `ws`, `cors`, `pino`, and TypeScript definitions (`@types/express`, `@types/ws`, `@types/cors`) in `apps/server`. Built redacted Pino logger factory (`src/config/logger.ts`), per-connection `SessionController` (`src/gateway/sessionCtrl.ts`) with Zod-validated `ClientWSMessage` dispatch, `SESSION_READY` emission, `PAUSE_AUDIO` server-side audio gating, and unaligned PCM16 guards. Built `createWsGateway` (`src/gateway/wsServer.ts`) attaching `WebSocketServer({ noServer: true })` to `/ws/session`, maintaining a `Map<string, SessionController>` registry, demultiplexing binary vs. JSON frames (`isBinary`), and reaping dead peers via $30\text{ s}$ RFC 6455 `ping`/`pong` heartbeats. Extracted `createBashServer` (`src/app.ts`) exposing `GET /health` + Express middleware and wired graceful `SIGINT`/`SIGTERM` shutdown in `src/index.ts`. Verified with 4 passing integration tests in `test/wsServer.test.ts`, `pnpm typecheck`, `pnpm run lint`, and `pnpm format:check`.

  * **Completed Milestone 3.2 (Client WebSocket Hook & Audio Streaming):** Implemented pure stateful transport `SessionWSClient` (`apps/desktop/src/ws/sessionClient.ts`) and React hook `useSessionWS` (`apps/desktop/src/hooks/useSessionWS.ts`) handling `/ws/session` connections, `SESSION_START` $\to$ `SESSION_READY` handshake, raw binary `ArrayBuffer` PCM16 streaming, `PAUSE_AUDIO` gating (with state sync across reconnects), `bufferedAmount` ($64000\text{-byte}$) backpressure shedding, and exponential backoff reconnection ($500\text{ ms} \to 10\text{ s}$ cap). Wired `useAudioPipeline` (`onPcmFrame` callback ref), `App.tsx` (auto-connect on active audio, `Ctrl+Shift+Space`/`X` WS control dispatch), `StatusBar.tsx` (`Pause Audio`/`Resume Audio` + WS status telemetry), `OverlayHUD.tsx` footer status, and CSP `127.0.0.1` connect origins in `index.html`. Verified with 22 passing desktop unit tests (including 5 new tests in `test/sessionWS.test.ts`), `pnpm typecheck`, `pnpm run lint`, `pnpm format:check`, and `pnpm --filter @bash/desktop build`.

  * **Completed Milestone 3.3 (Third-Party Package Milestone: Deepgram Streaming Bridge):** Installed `@deepgram/sdk` (`^5.21.0`) in `apps/server`. Implemented `DeepgramBridge`, `mapChannelToSpeaker`, and `parseDeepgramResults` in `apps/server/src/ai/deepgram.ts` configured with `nova-2`, `linear16`, $16000\text{ Hz}$, `channels=2`, `multichannel='true'`, `interim_results='true'`, `endpointing=300`, and `utterance_end_ms=1000`. Added bounded pre-open PCM buffering (`20` frames), deterministic speaker mapping (`[0, 2]` $\to$ `interviewer`, `[1, 2]` $\to$ `candidate`), and $8\text{ s}$ `{ type: 'KeepAlive' }` heartbeats during silent/paused intervals. Wired `DeepgramBridge` lifecycle into `SessionController`, `wsServer.ts`, `app.ts`, and `index.ts` so live binary frames forward to Deepgram and parsed transcripts emit `TRANSCRIPT_DELTA` to the client. Verified with 9 passing server tests (`test/deepgram.test.ts` + `test/wsServer.test.ts`), `pnpm typecheck`, `pnpm run lint`, and `pnpm format:check`.

  * **Completed Milestone 3.4 (UI Milestone: Live Transcript Ticker):** Implemented pure rolling transcript buffer (`apps/desktop/src/ws/transcriptBuffer.ts`) managing per-speaker interim replacement (`isFinal: false`), promotion on `isFinal: true`, and a `50`-entry finalized rolling cap. Wired `TRANSCRIPT_DELTA` ingestion and `clearTranscripts` into `useSessionWS.ts`. Updated `StatusBar.tsx` with a live connection status badge (`Disconnected`, `Connecting`, `Live`, `Paused`) and compact mode pills (`LOCKED`/`DRAG`, `STEALTH`), and added a collapsible, auto-scrolling **Live Transcript** ticker drawer in `OverlayHUD.tsx` showing dimmed interim vs. crisp finalized lines tagged `INT` (sky) and `YOU` (emerald), plus gateway error banners. Verified with 24 passing desktop unit tests (including 2 new tests in `test/transcriptBuffer.test.ts`), `pnpm typecheck`, `pnpm run lint`, `pnpm format:check`, and `pnpm --filter @bash/desktop build`.

* **What We Need to Do Right Now:**

  * Verify **Phase 3 Ending Conditions** with a live `DEEPGRAM_API_KEY` in `apps/server/.env` (confirm `INT` vs. `YOU` separation, $< 600\text{ ms}$ transcript latency, $30\text{ s}$ pause/resume `KeepAlive`, and automatic reconnect after server restart) and complete the **Phase 3 Learning Checkpoint** (*how `interim_results` vs. `is_final` + `endpointing` work before feeding text to an LLM*).
  * Advance to **Phase 4 — Milestone 4.1 (Sliding Context Window Manager, `contextMgr.ts`)**.

* **Active Blockers / Open Decisions:**

  * Confirm primary LLM provider key availability before Phase 4 (Gemini Flash vs. Groq).

## 5. Master Progress Tracker

**Legend:** `[ ]` Pending | `[~]` In Progress | `[x]` Completed

### Pre-Development: Design & Specifications (`Completed`)

* `[x]` **Doc 0.1** — Product Requirements Document (`docs/bash_prd.md` v2.1)

* `[x]` **Doc 0.2** — System Architecture & Design Spec (`docs/architecture.md` v2.1)

* `[x]` **Doc 0.3** — Phased Roadmap & Minor Milestones (`docs/phases.md`)

* `[x]` **Doc 0.4** — Project Memory & AI Handoff Log (`docs/memory.md`)

* `[x]` **Doc 0.5** — Universal AI Assistant Rules File (`docs/rules.md`)

### Phase 0: Monorepo Foundation & Shared Contracts (`Completed`)

* `[x]` **0.1** — Monorepo & Tooling Setup (`packages/shared`, `apps/desktop`, `apps/server`)

* `[x]` **0.2** — Third-Party Packages & Local Infrastructure (`zod`, `docker-compose.yml` for MongoDB, `env.ts`)

* `[x]` **0.3** — Shared Protocol Contracts (`ws-protocol.ts`, `ipc-channels.ts`, `models.ts`)

* `[x]` **Gate:** Phase 0 Ending Conditions & Learning Checkpoint Verified

### Phase 1: Electron Desktop Shell & Screen-Capture-Excluded Overlay (`Completed`)

* `[x]` **1.1** — Third-Party Packages & Desktop Boilerplate (`electron`, `vite`, `react`, `tailwindcss`)

* `[x]` **1.2** — Stealth Overlay `BrowserWindow` (`setContentProtection(true)`, `skipTaskbar`, `focusable: false`, click-through)

* `[x]` **1.3** — Secure Preload Bridge (`contextBridge`), Global Hotkeys & System Tray

* `[x]` **1.4** — **UI Milestone:** Minimalist Overlay HUD (`OverlayHUD.tsx`, `StatusBar.tsx` with mocked hints)

* `[x]` **Gate:** Phase 1 Ending Conditions (OBS/Meet screen-share invisibility test) & Learning Checkpoint Verified

### Phase 2: Dual-Channel Audio Capture & Signal Processing Pipeline (`In Progress`)

* `[x]` **2.1** — System Audio Loopback (`setDisplayMediaRequestHandler`) & Microphone Acquisition

* `[x]` **2.2** — Stereo `ChannelMergerNode(2)` & `AudioWorkletProcessor` ($16000\text{ Hz}$ `Int16` PCM, $100\text{ ms}$ frames)

* `[x]` **2.3** — **UI Milestone:** Dual-Channel Audio Meters & Local 5s `.wav` Loopback Verifier

* `[~]` **Gate:** Phase 2 Ending Conditions & Learning Checkpoint Verified

### Phase 3: Backend WebSocket Gateway & Streaming Transcription (`In Progress`)

* `[x]` **3.1** — Third-Party Packages (`express`, `ws`, `cors`, `pino`) & Node.js Gateway Scaffold

* `[x]` **3.2** — Client WebSocket Hook (`useSessionWS.ts`), Binary Audio Streaming & Backoff Reconnect

* `[x]` **3.3** — **Third-Party Package Milestone:** Deepgram Streaming Bridge (`nova-2`, multichannel, KeepAlive)

* `[x]` **3.4** — **UI Milestone:** Live Transcript Ticker (`INT` vs. `YOU` labels & status indicator)

* `[~]` **Gate:** Phase 3 Ending Conditions & Learning Checkpoint Verified

### Phase 4: AI Reasoning Pipeline, Context Engine & CAS Rate Limiter (`Pending`)

* `[ ]` **4.1** — Sliding Context Window Manager (`contextMgr.ts`, rolling ring buffer)

* `[ ]` **4.2** — Smart Trigger Engine (`trigger.ts`, manual override + question heuristics + $4\text{ s}$ debounce)

* `[ ]` **4.3** — Fixed-Window CAS Rate Limiter (`rateLimiter.ts`, `Atomics.compareExchange` + concurrency unit tests)

* `[ ]` **4.4** — **Third-Party Package Milestone:** Streaming LLM Client (`@google/genai`, `groq-sdk`, `AbortController`, failover)

* `[ ]` **4.5** — **UI Milestone:** Streaming Hint Card (`react-markdown`, $33\text{ ms}$ throttled flush, latency & quota UI)

* `[ ]` **Gate:** Phase 4 Ending Conditions & Learning Checkpoint Verified

### Phase 5: Authentication, MongoDB Persistence & Review Dashboard (`Pending`)

* `[ ]` **5.1** — Third-Party Packages (`mongoose`, `jsonwebtoken`, `argon2`) & MongoDB Data Layer (Bucket Pattern + Ephemeral Mode)

* `[ ]` **5.2** — Express REST API (`/api/v1`) & Authenticated WebSocket Upgrade Handshake

* `[ ]` **5.3** — Electron Secure Token Storage (`safeStorage` / Windows DPAPI)

* `[ ]` **5.4** — **UI Milestone:** Login/Register, Profile Editor, Settings & Post-Interview Session Review Views

* `[ ]` **Gate:** Phase 5 Ending Conditions & Learning Checkpoint Verified

### Phase 6: Performance Tuning, Resilience & Windows Packaging (`Pending`)

* `[ ]` **6.1** — Pipeline Latency Instrumentation & Electron V8/Memory Hygiene

* `[ ]` **6.2** — Fault Tolerance (Wi-Fi drops, audio device switch, Deepgram reconnect, CSP hardening)

* `[ ]` **6.3** — **Third-Party Package Milestone:** Windows Packaging (`electron-builder`, ASAR verification, end-to-end soak test)

* `[ ]` **Gate:** Phase 6 Ending Conditions (p95 $< 2.5\text{ s}$, 45-min soak test, clean `.exe`) & Learning Checkpoint Verified

## 6. File & Workspace Inventory

### Root Monorepo & Tooling Configuration

* `package.json` — Monorepo root manifest declaring workspace dependencies, `typecheck`, `lint`, and formatting scripts.
* `pnpm-workspace.yaml` — Defines workspace topology (`packages/*`, `apps/*`).
* `docker-compose.yml` — Container definition for local MongoDB 7.0 development (`bash_mongodb`) with healthcheck and volume persistence.
* `tsconfig.base.json` — Shared strict compiler options (`NodeNext`, `composite: true`, `strict: true`).
* `tsconfig.json` — Root project reference coordinator linking all workspace projects for single-command `tsc -b`.
* `eslint.config.mjs` — ESLint 9 Flat Config with TypeScript integration (ignoring build distribution directories `dist/` and `dist-electron/`).
* `.prettierrc.json` & `.prettierignore` — Deterministic formatting rules and exclusions.
* `.gitignore` — Ignore patterns for `node_modules`, build artifacts, `.env` files, and system files.

### Packages & Applications

* `packages/shared/` — Common TypeScript contracts library (`@bash/shared`).
  * `package.json` — Package configuration exporting ES modules and `.d.ts` types (with `zod`).
  * `tsconfig.json` — Project references composite TypeScript configuration (`composite: true`).
  * `src/ws-protocol.ts` — Discriminated unions, Zod schemas, and type guards for all Client and Server WebSocket control messages.
  * `src/ipc-channels.ts` — Typed Electron IPC channel constants, invoke contracts (including `SET_OVERLAY_HEIGHT`), and listener contracts.
  * `src/models.ts` — Domain DTOs (`TranscriptUtterance`, `HintDTO`, `ProfileDTO`, `UserSettings`, `SessionDTO`).
  * `src/index.ts` — Central re-export hub for all contracts and core metadata.
* `apps/server/` — Node.js backend workspace (`@bash/server`).
  * `package.json` — Workspace manifest consuming `@bash/shared: workspace:*`, `@deepgram/sdk`, `express`, `ws`, `cors`, `pino`, `zod`, `dotenv`, `tsx`, and `@types/*` definitions, plus `test` script.
  * `tsconfig.json` — Project references configuration extending root base.
  * `.env.example` — Template defining all required environment variables for development.
  * `src/config/env.ts` — Strict, fail-fast environment loader validating runtime variables with Zod schemas.
  * `src/config/logger.ts` — Structured Pino logger factory (`createLogger`) with secret redaction for tokens, auth headers, and API keys.
  * `src/ai/deepgram.ts` — Deepgram `@deepgram/sdk` v5 streaming bridge (`DeepgramBridge`, `mapChannelToSpeaker`, `parseDeepgramResults`) configuring `nova-2` multichannel PCM16 STT, pre-open audio buffering, and $8\text{ s}$ `KeepAlive` frames.
  * `src/gateway/sessionCtrl.ts` — Per-connection `SessionController` validating `ClientWSMessage` frames via Zod, managing `DeepgramBridge` per session, forwarding binary audio, emitting `SESSION_READY`/`TRANSCRIPT_DELTA`/`ERROR`, and tracking frame stats.
  * `src/gateway/wsServer.ts` — `createWsGateway` mounting `WebSocketServer({ noServer: true })` on `/ws/session` with `Map<string, SessionController>`, `isBinary` frame demultiplexing, and $30\text{ s}$ `ping`/`pong` heartbeat reaping.
  * `src/app.ts` — `createBashServer` assembling Express (`cors`, `express.json`, `GET /health`, 404/500 handlers), `http.Server`, and `createWsGateway` with clean `listen()`/`close()`.
  * `src/index.ts` — Server entry point validating `env`, starting the HTTP/WS server on `env.PORT`, and handling `SIGINT`/`SIGTERM` graceful shutdown.
  * `test/deepgram.test.ts` — Unit test suite verifying channel-to-speaker mapping, interim/final `Results` parsing, `nova-2` multichannel options, pre-open buffer flushing, and $8\text{ s}$ `KeepAlive` heartbeats.
  * `test/wsServer.test.ts` — Integration test suite verifying `/health`, `SESSION_START` $\to$ `SESSION_READY`, binary PCM16 + `PAUSE_AUDIO` gating, `TRANSCRIPT_DELTA` emission via `DeepgramBridge`, invalid JSON/schema errors, upgrade path rejection, and missed-pong socket termination.
* `apps/desktop/` — Electron + React desktop workspace (`@bash/desktop`).
  * `package.json` — Desktop workspace manifest configuring Vite, React 19, Tailwind CSS, and `dist-electron/main.js` entry point.
  * `vite.config.ts` — Vite build and dev configuration utilizing `@vitejs/plugin-react` and `vite-plugin-electron/simple`.
  * `tailwind.config.js` & `postcss.config.js` — Utility CSS configuration defining low-glare dark HUD color tokens and PostCSS plugins.
  * `electron/tray.ts` — Dedicated Windows System Tray controller with in-memory 16x16 icon, toggle visibility/interactive menus, and quit action.
  * `electron/main.ts` — Main process entry point enforcing single-instance lock, top-center monitor positioning, `setContentProtection(true)`, `setIgnoreMouseEvents(true, { forward: true })`, programmatic loopback audio request handler (`session.setDisplayMediaRequestHandler`), media permission auto-approval, dynamic `SET_OVERLAY_HEIGHT` resizing, global shortcuts (`Ctrl+Shift+H/I/Space/X`), and system tray lifecycle.
  * `electron/preload.ts` — Typed Preload script exposing `window.bashAPI` with `onInteractiveToggle`, `onManualTrigger`, `onClearContext`, `setClickThrough`, and `setOverlayHeight` via `contextBridge`.
  * `src/main.tsx` — React 19 entry point mounting the root application into `#root`.
  * `src/App.tsx` — Root component orchestrating hotkey event subscriptions, `useSessionWS` + `useAudioPipeline` streaming lifecycle, and passing state to `OverlayHUD`.
  * `src/ws/sessionClient.ts` — Stateful WebSocket client (`SessionWSClient`, `calculateBackoffDelay`) managing `SESSION_START` $\to$ `SESSION_READY`, binary PCM16 streaming, `PAUSE_AUDIO` gating, `bufferedAmount` backpressure shedding, and $500\text{ ms} \to 10\text{ s}$ exponential backoff reconnection.
  * `src/ws/transcriptBuffer.ts` — Immutable rolling transcript state reducer (`applyTranscriptDelta`, `getVisibleTranscriptEntries`) updating per-speaker interim lines in place, promoting finalized lines, and capping history at `50` entries.
  * `src/hooks/useSessionWS.ts` — React hook wrapping `SessionWSClient` and `transcriptBuffer` with lifecycle teardown, connection snapshot state, live `transcripts`, and `triggerHint`/`clearContext`/`clearTranscripts`/`togglePause`/`sendAudioFrame` controls.
  * `src/audio/capture.ts` — Dual-channel audio stream acquisition module acquiring Windows system audio loopback (`getDisplayMedia` with automatic dummy video track disposal) and candidate microphone (`getUserMedia` with WebRTC DSP constraints), with parallel resolution and atomic track cleanup on failure.
  * `src/audio/pcm-codec.ts` — Pure DSP codec (`StereoPcmFrameBuilder`, `float32ToInt16`) performing zero-drift rational downsampling ($48\text{ kHz}/44.1\text{ kHz} \to 16\text{ kHz}$), `Float32` to `Int16` conversion, stereo interleaving, RMS calculation, and exact $100\text{ ms}$ ($6400\text{-byte}$) chunking.
  * `src/audio/pcm-worklet.ts` — Custom `AudioWorkletProcessor` (`bash-pcm-processor`) running on `AudioWorkletGlobalScope` and posting transferable `ArrayBuffer` frames via `port.postMessage`.
  * `src/audio/pipeline.ts` — Web Audio graph orchestrator (`createStereoPcmPipeline`) routing Ch 0/Ch 1 through `ChannelMergerNode(2)` $\to$ `AudioWorkletNode` $\to$ zero-gain `GainNode` sink with clean teardown and reset.
  * `src/audio/wav-encoder.ts` — Pure RIFF/WAVE encoder (`encodeWavBytes`, `createWavBlob`) prepending standard 44-byte stereo PCM16 headers.
  * `src/audio/index.ts` — Re-export barrel for desktop audio capture, DSP codec, pipeline, and WAV encoding APIs.
  * `src/hooks/useAudioPipeline.ts` — React lifecycle hook driving dual-channel capture, downstream `onPcmFrame` forwarding, dBFS meter scaling, dev console throughput logging, and dev-only 5s `.wav` recording/playback.
  * `src/components/StatusBar.tsx` — Micro-status bar displaying live connection status pill (`Disconnected`, `Connecting`, `Live`, `Paused`), collapsible dual-channel RMS meters (`CH0 SYS`, `CH1 MIC`), `Pause Audio`/`Resume Audio`, dev 5s `.wav` verifier controls, mode badges (`LOCKED` vs. `DRAG`), and `STEALTH` indicator with explicit `no-drag` styles.
  * `src/components/OverlayHUD.tsx` — Floating frosted-glass HUD card with dynamic `-webkit-app-region: drag` header, `ResizeObserver` window auto-height sync, hotkey toast & gateway error banners, toggleable Live Transcript ticker (`INT` vs. `YOU` interim/final lines), and peripheral scan-optimized hint bullets.
  * `src/index.css` & `index.html` — Transparent background styling, user-select suppression, and strict CSP (`ws://localhost:*`, `ws://127.0.0.1:*`, `blob:` media).
  * `src/types/audioworklet.d.ts` — Strict ambient TypeScript declarations for `AudioWorkletGlobalScope` (`AudioWorkletProcessor`, `registerProcessor`, `sampleRate`).
  * `src/types/electron.d.ts` — TypeScript ambient declaration attaching typed `bashAPI` to `window`.
  * `src/types/vite-env.d.ts` — Vite client type reference enabling typed `?worker&url` imports.
  * `test/capture.test.ts` — Unit test suite verifying system audio loopback acquisition, video track disposal, WebRTC constraint delegation, parallel dual-stream acquisition, and `stopAll()` track termination.
  * `test/pcm-codec.test.ts` — Unit test suite verifying `float32ToInt16` clamping, $48\text{ kHz}$ and fractional $44.1\text{ kHz}$ resampling with zero drift, strict stereo channel isolation, tone frequency preservation, and `6400`-byte frame boundaries.
  * `test/sessionWS.test.ts` — Unit test suite verifying exponential backoff ($500\text{ ms} \to 10\text{ s}$ cap), `SESSION_START` $\to$ `SESSION_READY` handshake, binary PCM16 streaming, `PAUSE_AUDIO` gating, `bufferedAmount` backpressure drops, and reconnect/disconnect cancellation.
  * `test/transcriptBuffer.test.ts` — Unit test suite verifying per-speaker interim replacement, finalization promotion, blank filtering, and rolling max-entry bounds.
  * `test/wav-encoder.test.ts` — Unit test suite verifying 44-byte RIFF/WAVE header fields, 5-second (`320,044`-byte) buffer sizing, and payload byte order.
  * `tsconfig.json` — Composite TypeScript project references configuration with DOM and React JSX support.

### Documentation Artifacts

* `docs/rules.md` — Universal AI assistant rules, trade-off justification protocol, behind-the-scenes deep-dive rules, and auto-memory enforcement.

* `docs/bash_prd.md` — Product Requirements Document (v2.1).

* `docs/architecture.md` — Full technical architecture & design specification (v2.1).

* `docs/phases.md` — Phased milestones and verification gates.

* `docs/memory.md` — Live project memory & AI handoff state.

## 7. Milestone Completion Log (Chronological)

| Date | Phase / Milestone | Summary of Work Completed | Verification Status | 
| ----- | ----- | ----- | ----- | 
| `2026-11-22` | `Doc 0.1` | Drafted `docs/bash_prd.md` and finalized pivot to Node.js / Electron stealth desktop architecture (v2.1). | Approved by user | 
| `2026-11-22` | `Doc 0.2` | Created comprehensive `docs/architecture.md` covering Electron IPC/stealth, stereo PCM16 pipeline, WS/REST contracts, CAS rate limiter, MongoDB schema, and latency budget. | Approved by user | 
| `2026-11-22` | `Doc 0.3` | Created `docs/phases.md` breaking the build into Phases 0–6 with minor Core, Third-Party Package, and UI milestones plus ending conditions. | Approved by user | 
| `2026-11-22` | `Doc 0.4` | Created `docs/memory.md` to track project progress, MVP scope, invariants, and automated AI handoff state. | Approved by user | 
| `2026-11-22` | `Doc 0.5` | Created `docs/rules.md` defining universal MUST/MUST NOT guardrails, mandatory alternative comparisons, behind-the-scenes package/mechanism deep-dives, and default `docs/memory.md` auto-updates. | Completed & logged | 
| `2026-11-22` | `Phase 0 / 0.1` | Initialized pnpm monorepo workspace (`packages/shared`, `apps/desktop`, `apps/server`), shared TypeScript configuration with project references (`composite: true`), ESLint 9 + Prettier, and root convenience scripts (`typecheck`, `lint`, `format`). | Verified clean (`pnpm typecheck`, `pnpm run lint`, `pnpm format:check`, runtime imports passed with code 0) | 
| `2026-11-22` | `Phase 0 / 0.2` | Installed core utility packages (`zod`, `dotenv`, `tsx`), created `docker-compose.yml` for local MongoDB 7.0 container with health checks, and built fail-fast Zod-validated `env.ts` loader in `apps/server`. | Verified clean (missing env throws human-readable validation error; valid env boots cleanly with code 0) | 
| `2026-11-22` | `Phase 0 / 0.3` | Implemented shared protocol contracts in `packages/shared`: `ws-protocol.ts` (discriminated union message types + Zod schemas + type guards), `ipc-channels.ts` (Electron IPC contracts), and `models.ts` (domain DTOs). Verified cross-package consumption in `apps/server` and `apps/desktop`. | Verified clean (`tsc -b`, `eslint .`, `prettier`, and runtime message handler tests passed with code 0) | 
| `2026-11-22` | `Phase 0 Gate` | Verified all Phase 0 Ending Conditions across monorepo typechecks, cross-package imports, and Zod fail-fast validation. | Phase 0 Complete |
| `2026-11-22` | `Phase 1 / 1.1` | Scaffolded `apps/desktop` with Electron, Vite, React 19, and Tailwind CSS. Implemented single-instance lock (`app.requestSingleInstanceLock()`), Preload contextBridge, and React overlay component. | Verified clean: automated single-instance lock test (duplicate instance rejected, primary focused, code 0), build artifacts generated, and monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with code 0. |
| `2026-11-22` | `Phase 1 / 1.2` | Transformed `BrowserWindow` into frameless, transparent overlay with `setContentProtection(true)` (`WDA_EXCLUDEFROMCAPTURE`), click-through passthrough (`setIgnoreMouseEvents`), `focusable: false`, and `skipTaskbar: true`. Updated `App.tsx` and CSS for glass rendering with floating HUD card. | Verified clean: automated Electron launch test passed with `alwaysOnTop = true`, stealth overlay verified, build artifacts generated, and monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with code 0. |
| `2026-11-22` | `Phase 1 / 1.3` | Built Windows System Tray controller (`electron/tray.ts`), registered global shortcuts (`Ctrl+Shift+H/I/Space/X`), exposed typed listener bridge (`preload.ts`), and wired interactive drag vs click-through mode in `App.tsx` with hotkey toast feedback. | Verified clean: automated launch test verified shortcut registration and tray creation, build passed, and monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with code 0. |
| `2026-11-22` | `Phase 1 / 1.4` | Decomposed UI into `OverlayHUD.tsx` and `StatusBar.tsx`. Built scan-optimized technical hint layout with peripheral contrast hierarchy, dynamic `-webkit-app-region: drag` header, and transient toast feedback. | Verified clean: production build compiled, monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with 0 errors. Phase 1 ready for gate review. |
| `2026-11-22` | `Phase 1 / UI Polish` | Updated HUD palette to transparent dark IDE theme matching user editor (`#181818` / RGB 24, 24, 24 with backdrop blur), removing all bluish slate tones in favor of neutral dark glass and crisp white accents. | Verified clean: production build compiled, monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with 0 errors. |
| `2026-11-23` | `Phase 2 / 2.1` | Implemented dual-channel audio stream acquisition in `apps/desktop/src/audio/capture.ts` (system loopback via `getDisplayMedia` + mic via `getUserMedia`) and configured Electron Main `setDisplayMediaRequestHandler` for zero-prompt loopback capture. | Verified clean: 7 automated unit tests passed in `capture.test.ts` (code 0), production build compiled, monorepo `pnpm format`, `pnpm lint`, and `pnpm typecheck` passed with 0 errors. |
| `2026-12-01` | `Phase 2 / 2.2` | Implemented stereo DSP codec (`pcm-codec.ts`), `BashPcmProcessor` (`pcm-worklet.ts`), and `createStereoPcmPipeline` (`pipeline.ts`) using `ChannelMergerNode(2)`, exact rational downsampling to $16000\text{ Hz}$, interleaved `Int16` $100\text{ ms}$ ($6400\text{-byte}$) frames, and zero-copy transferable `MessagePort` delivery. | Verified clean: 14 unit tests (`capture.test.ts` + `pcm-codec.test.ts`) passed, `pnpm typecheck`, `pnpm lint`, `pnpm format`, and `@bash/desktop` Vite production build passed with 0 errors. |
| `2026-12-01` | `Phase 2 / 2.3` | Built collapsible dual-channel audio RMS meters (`CH0 SYS`, `CH1 MIC`) and dev-only 5s `.wav` loopback verifier (`wav-encoder.ts`, `useAudioPipeline.ts`, `StatusBar.tsx`) plus `SET_OVERLAY_HEIGHT` auto-sizing in `OverlayHUD.tsx` and `main.ts`. | Verified clean: 17 unit tests (`capture`, `pcm-codec`, `wav-encoder`) passed, `pnpm typecheck`, `pnpm lint`, `pnpm format`, and Vite production build (including `pcm-worklet` bundle) passed with 0 errors. |
| `2026-12-02` | `Phase 3 / 3.1` | Installed `express`, `ws`, `cors`, `pino` (+ `@types/*`) in `apps/server`. Implemented `createLogger`, `SessionController`, `createWsGateway` (`/ws/session`, binary/JSON demux, `ping`/`pong` heartbeats), `createBashServer` (`GET /health`), and graceful shutdown in `src/index.ts`. | Verified clean: 4 integration tests passed (`apps/server/test/wsServer.test.ts`), `pnpm typecheck`, `pnpm run lint`, and `pnpm format:check` passed with 0 errors. |
| `2026-12-02` | `Phase 3 / 3.2` | Implemented `SessionWSClient` (`src/ws/sessionClient.ts`) and `useSessionWS` (`src/hooks/useSessionWS.ts`) with `/ws/session` handshake, binary PCM16 streaming, `PAUSE_AUDIO` gating, `bufferedAmount` backpressure drops, and $500\text{ ms} \to 10\text{ s}$ exponential backoff reconnect; wired into `useAudioPipeline`, `App.tsx`, `StatusBar.tsx`, and `OverlayHUD.tsx`. | Verified clean: 22 desktop unit tests passed (including 5 in `test/sessionWS.test.ts`), `pnpm typecheck`, `pnpm run lint`, `pnpm format:check`, and `pnpm --filter @bash/desktop build` passed with 0 errors. |
| `2026-12-02` | `Phase 3 / 3.3` | Installed `@deepgram/sdk` (`^5.21.0`) in `apps/server`. Implemented `DeepgramBridge` (`src/ai/deepgram.ts`) with `nova-2`, `linear16`, $16000\text{ Hz}$, 2-channel multichannel, deterministic `[0, 2]`/`[1, 2]` speaker mapping, pre-open audio buffering, and $8\text{ s}$ `KeepAlive` frames; wired into `SessionController`, `wsServer.ts`, `app.ts`, and `index.ts`. | Verified clean: 9 server tests passed (`test/deepgram.test.ts` + `test/wsServer.test.ts`), `pnpm typecheck`, `pnpm run lint`, and `pnpm format:check` passed with 0 errors. |
| `2026-12-02` | `Phase 3 / 3.4` | Built rolling transcript reducer (`src/ws/transcriptBuffer.ts`), wired `TRANSCRIPT_DELTA` state into `useSessionWS.ts`, added live connection status pills (`Disconnected`, `Connecting`, `Live`, `Paused`) in `StatusBar.tsx`, and built toggleable Live Transcript ticker (`INT` vs. `YOU` interim/final lines) in `OverlayHUD.tsx`. | Verified clean: 24 desktop unit tests passed (including 2 in `test/transcriptBuffer.test.ts`), `pnpm typecheck`, `pnpm run lint`, `pnpm format:check`, and `pnpm --filter @bash/desktop build` passed with 0 errors. |

## 8. Known Issues, Gotchas & Environment Notes

* **Windows & pnpm Installations:** Per sandbox policy, pnpm commands that alter packages (`pnpm install`, `pnpm add`) should be run with elevated bypass permissions on Windows to handle hard-link creation cleanly, while verification scripts (`typecheck`, `lint`, `format`) run securely within the sandbox.
* **pnpm v11 Build Script Approvals:** Modern pnpm enforces security checks on packages that execute build scripts (`esbuild` post-install). Running `pnpm approve-builds --all` registers permanent approval for trusted dependencies.
* **Prettier Markdown Safety:** Excluded `docs/` and `*.md` from formatting checks in `.prettierignore` to protect LaTeX math formulas (`KaTeX`) and markdown tables from unintended line-wrapping mutations.
* **`ELECTRON_RUN_AS_NODE` Gotcha:** When executing Electron test commands from IDE-spawned terminal sessions, `ELECTRON_RUN_AS_NODE=1` is inherited from the IDE's environment, causing `electron.exe` to strip all Electron APIs and run as pure Node.js. Child test processes must delete `ELECTRON_RUN_AS_NODE` from `process.env` to run in native Electron app mode.
* **Electron CommonJS vs ESM Main Entry:** Inside Node.js, `electron`'s npm stub exports an executable path rather than native framework APIs. Compiling the Electron Main process as CommonJS (`formats: ["cjs"]` via `vite-plugin-electron/simple`) allows Electron's internal `Module._load` hook to provide native `app`, `BrowserWindow`, and `shell` APIs seamlessly.
* **Windows GUI Headless Execution:** Windows GUI applications require an interactive desktop window station (`WinSta0\Default`) to create HWNDs. Running automated Electron launch tests requires running outside the restricted sandbox (`BypassSandbox: true`) with `--no-sandbox` and `--disable-gpu` flags.
* **Chromium Single-Instance Lockfile Isolation in Automated Tests:** When running automated Electron tests in CI or sandbox commands, passing `--user-data-dir` avoids permissions conflicts on `%APPDATA%` and guarantees clean test isolation.
* **Windows Notification Area (Tray) Headless Handling:** Windows `Shell_NotifyIconW` gracefully warns if running in non-interactive / headless CI environments; wrapping `tray.ts` with error guards prevents headless test runner crashes while fully activating on user desktop sessions.
* **Non-Client Drag Trapping (`-webkit-app-region: drag`):** Child interactive buttons and pills inside a draggable header must explicitly declare `-webkit-app-region: no-drag`, otherwise Windows Win32 `WM_NCHITTEST` consumes the mouse click for window movement rather than dispatching React onClick events.
* **`Promise.all` Partial Rejection Resource Leaks:** When acquiring dual streams concurrently, `[s1, s2] = await Promise.all([p1, p2])` immediately throws if `p2` rejects without assigning the resolved `s1` to any variable, leaking active tracks. Attaching `.then(stream => { s1 = stream; })` handlers before `Promise.all` guarantees acquired hardware tracks are always tracked and cleanly terminated if a companion stream fails.
* **Node.js 22 `globalThis.navigator` Property Descriptor:** In Node.js 22+, `globalThis.navigator` is defined as a non-writable/getter property. Polyfilling or mocking `navigator` in unit tests requires `Object.defineProperty(globalThis, 'navigator', { value: ..., configurable: true, writable: true })`.
* **PowerShell 5.1 Command Chaining:** PowerShell 5.1 does not support POSIX `&&` statement separators. Multi-step command pipelines should use `; if ($?) { ... }` or independent steps.
* **AudioWorklet Module Isolation (`pcm-worklet.ts`):** Renderer code (`pipeline.ts`) must never import runtime values from `pcm-worklet.ts` (only its `?worker&url` asset path), because `pcm-worklet.ts` extends `AudioWorkletProcessor` and calls `registerProcessor()`, which only exist in `AudioWorkletGlobalScope`. Shared constants (`BASH_PCM_PROCESSOR_NAME`) and message types live in `pcm-codec.ts`.
* **Rational Phase Accumulation vs. Float Resampling:** Fractional float phase accumulators drift by `1e-12` on $44100 \to 16000\text{ Hz}$ over 16,000 samples (missing the 10th frame per second). Using integer step/limit arithmetic (`step = targetSampleRate`, `limit = inputSampleRate`) guarantees zero drift over multi-hour sessions.
* **CSP `media-src` for `.wav` Blob Playback:** `index.html` enforces `default-src 'self'`, which blocks `new Audio(blobUrl)` with `NotSupportedError: Failed to load because no supported source was found` unless `media-src 'self' blob:` is explicitly permitted.
* **Windows Sandbox Loopback Port Binding:** Running server HTTP/WebSocket integration tests inside the restricted sandbox triggers `connect EACCES 127.0.0.1:<port>`. Server integration tests binding local TCP ports must run with `BypassSandbox: true`.
* **RFC 6455 `Sec-WebSocket-Key` Length in Raw Socket Tests:** `ws` strictly validates `Sec-WebSocket-Key` as a base64-encoded 16-byte nonce (`24` chars ending in `==`); non-16-byte keys fail upgrade with HTTP `400`.
