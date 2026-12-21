# GhostType Studio

![CI](https://github.com/jorlinmorgan071-gif/on-sloth/actions/workflows/ci.yml/badge.svg)

**An AI-powered live desktop collaborator.** GhostType Studio ingests text, PDFs
and images of text, analyzes and humanizes them, and then *visibly does the
work in real time* inside Microsoft Word and Microsoft Excel — natural mouse
movement, burst-and-pause human typing rhythm, occasional self-corrections —
while a hardware-level safety interrupt freezes the bot the instant you touch
anything.

Local-first: your content, session history and checkpoints live in a local
SQLite database, your API keys live in the OS keychain, and the only network
traffic is direct calls to the AI provider *you* configure.

---

## Feature tour

| | |
|---|---|
| **Chat-first setup** | Paste text, drag a PDF or drop a screenshot. GhostType replies with a concise summary (length, tone, structure, topic) and a rewrite plan, then asks for its three setup choices before touching anything. |
| **Real-machine choreography** | Every session starts on a **new blank document** (Ctrl+N — never yesterday's draft) with the window **maximized** so the work is the first thing on screen; the target app is re-focused at every pass and after every resume, and the cursor keeps gliding naturally between chunks instead of parking once. **Double-tap anywhere** (or Ctrl+Shift+Space) stops the session outright with a notification; a single touch still just freezes it. Starting a new session always cleanly replaces the old one — "redo it" simply works, even if the previous worker crashed. |
| **Target app & mode** | Microsoft **Word** (live document rewriting, headings, bold, auto-scroll), Microsoft **Excel** (structured values, real dynamic formulas — SUM / AVERAGE / VLOOKUP / percentages — bold headers, column auto-fit) or Microsoft **PowerPoint** (prose typed into the active text box, chunk by chunk — LibreOffice Impress as fallback). |
| **Session duration** | 15 minutes, 1 hour, 3 hours, or *until finished*. |
| **Loop behavior** | Stop when complete · Repeat the work from the start until the timer runs out · Endless refine (keep rewriting, deleting and improving the active draft). |
| **Voice / humanize style** | Casual, Academic, Punchy, Storyteller — or **Style Clone** from a writing sample you drop in (statistical fingerprint: sentence length, contractions, punctuation rhythm). |
| **Speed gears** | Cinematic (~50–80 WPM real-time), Fast-forward (~5×), Instant finish (writes remaining text directly). |
| **Large-document engine** | 100,000+ word documents split into overlapping semantic chunks with a living style & terminology sheet, so chapter 40 matches chapter 1. |
| **Hardware-level safety interrupt** | OS-level global input hooks: the millisecond you move the mouse, click, scroll or press any key, the bot freezes mid-action, checkpoints and releases control. **Double-tap anywhere** or the **Ctrl+Shift+Space** hotkey (or the bold Stop button in the HUD) stops the session outright — with a notification. Pressing Resume brings it back from the checkpoint, re-focuses the document and the cursor keeps moving from there on. |
| **Checkpoint recovery** | Cursor position, chunk index, character offset, cell reference, remaining timer and the style sheet are snapshotted continuously — resume seamlessly after a pause, crash or restart. |
| **Pluggable AI hub (BYO key)** | OpenAI, Anthropic, Google Gemini, OpenRouter, or local endpoints (Ollama, LM Studio, any OpenAI-compatible server). Per-role models (analysis / humanizing / OCR / spreadsheet) with an automatic fallback model. One-click connection test. Keys are stored in the OS keychain, never in plain files. |
| **Two-window choreography** | Setup mode is a spacious chat workspace; the moment a session starts the window morphs into a compact always-on-top glass HUD pill (status orb, live WPM, word/cell counter, timer ring, pause/resume, speed switcher, stop). |
| **Premium welcome** | A slow, luxury-pace showcase slideshow (Embla): 8-second auto-advance, crossfade + subtle Ken Burns drift, progress pills, keyboard/swipe navigation, pause on hover — with a typewriter hero and a one-click sample essay. |
| **Humanizer skill** | The [blader/humanizer](https://github.com/blader/humanizer) editorial rulebook (MIT) is integrated everywhere text is written: the live session prompts (Rust), the Studio pipeline, and a deterministic local refiner. Five presets — Natural, Humanized, Executive, Concise, Warm — control how strongly it applies. |
| **Document Studio** | The "Make It Appealing" workspace: paste or drop `.txt` / `.md` / `.docx`, choose a preset and a luxury theme (Obsidian Executive, Minimal Clean, Academic Presentation, Modern Brief), and enhance into a polished document with an AI-signal meter, live themed preview, before/after compare, version history and re-runs. One-click copy + Markdown / print-ready HTML / DOCX exports. |
| **AI Composer** | The Studio's Compose mode drafts **brand-new documents from a brief** — memo, announcement, meeting agenda, project update, email or a slide-by-slide presentation outline. Online, the provider drafts it under the humanizer rulebook; offline (or when the daily AI budget is spent) a deterministic scaffold builder assembles the same structure with your facts placed and guidance for what to add. One click then types the result live into Word, Excel or PowerPoint. |
| **AI skills** | One-click skills over the current draft — Summarize, Proofread, Outline, Tighten — each with an online provider path and an offline local implementation, also available as custom-action steps. |
| **Custom actions & background tasks** | Build reusable multi-step workflows (run a prompt, compose a document, run a skill, polish the draft, switch preset, navigate) with a step editor; the built-in task runner executes them in the background with live status (`queued → running → completed/failed`), progress, persistent logs, pause/cancel/retry, and toast notifications. |
| **Notification sounds & guardrails** | Two selectable sound templates curated from the user's uploaded WAV pack (Classic chimes / Playful jingles) with per-event tones, volume control, quiet hours, and a Preview button. Logical guardrails everywhere: daily AI-request and word budgets (tunable in Settings), draft and brief size caps, a short task queue, an 8-hour session cap, 30-document history, and 8192-token request limits — each with a clear message instead of a silent drop. |
| **Browser preview** | The production web build runs outside the desktop shell too: a full in-browser mirror of the IPC surface (localStorage-backed, local pipelines) makes the app explorable — and E2E-testable — in any browser. |

## How it works

```
┌────────────────────────────  GhostType Studio  ────────────────────────────┐
│                                                                             │
│  UI shell (React + TS + Tailwind)                                           │
│  ├── Chat-first setup: dropzone, analysis cards, setup chips, composer      │
│  └── Active mode: floating glass HUD (status orb, WPM, timer ring)          │
│                                                                             │
│  Orchestration & session conductor (Rust)                                   │
│  ├── loop modes + timer · pass choreography · checkpoint-on-every-step      │
│  └── events → session://status / progress / log / interrupted / error       │
│                                                                             │
│  Chunking & humanization pipeline (ghosttype-core)                         │
│  ├── overlapping semantic chunks (sentence-safe, heading-aware)             │
│  ├── living style sheet (key terms, tone rules, voice fingerprint)         │
│  ├── human cadence planner (bursts, pauses, backspaces) + local fallback    │
│  └── spreadsheet planner (typed columns, SUM/AVERAGE/%, VLOOKUP)             │
│                                                                             │
│  AI provider adapter layer (BYO key, OS keychain)                           │
│  ├── OpenAI-compatible · Anthropic Messages · Gemini generateContent        │
│  ├── retries + rate-limit backoff + fallback model                          │
│  └── vision/OCR over images                                                 │
│                                                                             │
│  Ingestion: text · PDF (pdf-extract) · images (vision OCR)                  │
│                                                                             │
│  Word / Excel drivers (enigo)                    Global input hook (rdev)   │
│  ├── typing with cadence                         ├── user input → freeze   │
│  ├── native shortcut maps per app                ├── emergency hotkey stop │
│  └── natural mouse paths (Bézier + easing)        └── self-input filtering  │
│                                                                             │
│  Local storage: SQLite (sessions, checkpoints, settings, profiles)          │
└─────────────────────────────────────────────────────────────────────────────┘
```

### Self vs. user input (the interesting part)

The global hook sees every input event — including the bot's own synthetic
keystrokes. GhostType marks its injections with an atomic flag plus a short
tail-grace window (45 ms) so its own input never triggers a false freeze,
while *any* physical input during an active session freezes the bot instantly.
The emergency hotkey (Ctrl+Shift+Space) works even mid-injection. This is a
best-effort distinction and documented as such: extremely fast input during
the tail-grace window may be attributed to the bot.

## Stack

| Layer | Choice |
|---|---|
| Shell | [Tauri 2](https://tauri.app) (Rust backend + system webview) |
| UI | React 19, TypeScript, Tailwind CSS v4 |
| Components | **Kokonut UI** (particle button, magnet button, gradient button, smooth tabs, switch button, typewriter title — vendored from the registry into `src/components/kokonutui/`) · shadcn/ui-style primitives (Radix UI) · Magic UI-style shimmer button & border beam |
| Motion & smoothness | **Motion** (`motion/react`) for springs, layout morphs and scroll-synced effects · **Lenis** smooth scrolling driven by Motion's frame loop · **Embla Carousel** (+ autoplay) for the showcase slideshow · Lucide icons |
| Documents & E2E | **mammoth** (lazy — DOCX ingestion) · **docx** (lazy — DOCX export) · **@playwright/test** with a human-like cursor (eased bezier paths, press duration, typing cadence) |
| State & input | Zustand · React Dropzone |
| Input control & hooks | enigo (typing/mouse) · rdev (OS-level global input hook) |
| Parsing | pdf-extract (PDFs) · vision-model OCR (images) |
| AI adapters | reqwest (blocking, rustls) — OpenAI / Anthropic / Gemini / OpenRouter / Ollama / LM Studio / custom |
| Secrets & storage | keyring (OS keychain) · rusqlite (bundled SQLite) |
| Tests | `cargo test` (Rust) · Vitest + Testing Library (frontend) |

## Getting started

### First run on your PC (from the GitHub ZIP, Windows)

> **If `npm install` says "Could not read package.json"** — you are one
> folder too high. Windows' "Extract All" unpacks GitHub's ZIP into
> `on-sloth-main\on-sloth-main\` (a folder inside a folder). The inner
> one — the one that contains `package.json` and `setup.bat` — is the real
> project:
>
> ```bat
> cd "C:\Users\jorli\Downloads\on-sloth-main\on-sloth-main"
> setup.bat
> npm run dev
> ```

From inside that folder, `setup.bat` does everything with clear progress:
it checks **Node.js** and **Rust** (and says exactly what to install if one
is missing), runs `npm install`, and prints **SETUP COMPLETE**. Then:

- **`npm run dev`** — start the desktop app. You always know where you are:
  - `[1/3] Dependencies — OK`
  - `[2/3] Starting the Vite dev server and compiling the Rust app…`
    (first build takes 3–10 minutes, later starts are seconds)
  - A big **`GHOSTTYPE IS RUNNING`** banner the moment the app window
    opens — that is the "everything is installed and built" signal.
  - If something fails, `[X]` lines explain the most likely cause (missing
    Rust, missing "Desktop development with C++" in Visual Studio, or a
    port already in use).
- **`npm run build:app`** — build the installer; ends with
  **BUILD COMPLETE** and the exact `.msi`/`.exe` file path.
- **`npm run dev:web`** — browser-only preview (no Rust, no typing).

### Prerequisites

- **Node.js ≥ 22.12** and npm
- **Rust** (stable, via [rustup](https://rustup.rs))
- Platform extras:
  - **Windows** — WebView2 (pre-installed on Windows 10/11); Microsoft Office
    for the real targets.
  - **macOS** — Xcode Command Line Tools (`xcode-select --install`).
  - **Linux** — the Tauri + input stack:
    ```bash
    sudo apt-get install -y libwebkit2gtk-4.1-dev build-essential curl wget \
      file libxdo-dev libssl-dev libayatana-appindicator3-dev librsvg2-dev \
      libxtst-dev libx11-dev
    ```
- **Microsoft Word / Excel** for the real targets — on Linux (or when Office
  is missing) GhostType automatically falls back to LibreOffice
  Writer/Calc with its own shortcut map.

### Run in development

```bash
npm run dev
```

Phased output with a `GHOSTTYPE IS RUNNING` banner when the window opens
(see "First run on your PC" above). Dependencies auto-install on first
run. Raw passthrough without the banners: `npm run dev:raw` (plain
`tauri dev`); browser-only preview: `npm run dev:web`.

### Build a release binary

```bash
npm run build:app
```

Ends with **BUILD COMPLETE** and the installer paths. Installers land in
`src-tauri/target/release/bundle/`.

### Tests, lint and typecheck

```bash
npm test               # Vitest (frontend unit + component tests)
npm run e2e            # Playwright against the production build (build first)
npm run lint           # ESLint
npm run typecheck      # tsc --noEmit
cd src-tauri
cargo test             # Rust unit tests (engine + shell logic)
cargo clippy --all-targets -- -D warnings
cargo fmt --all -- --check
```

CI runs the same pipeline on every push (see
[the workflow](.github/workflows/ci.yml)).

## Permissions & accessibility

GhostType drives real input events, so the OS needs to trust it:

| OS | What to enable | How |
|---|---|---|
| **macOS** | Accessibility + Input Monitoring | System Settings → Privacy & Security → Accessibility, add your terminal and the app; also *Input Monitoring* for the global hook. The first `tauri dev` run usually prompts. |
| **Windows** | Nothing special | SendInput and low-level hooks work without elevation. Some AV products flag synthetic input — allowlist the app if a session can't type. |
| **Linux (X11)** | Nothing special | Works over plain X11. Wayland: global hooks are not supported yet — run the session under XWayland/Xorg. |

**Word on ethics:** this is a tool for writing into *your own* documents on
*your own* machine, with your own keys, with an instant hardware interrupt and
full local logging. It is not designed to evade anyone's bot detection or to
automate systems you don't control.

## Configuration

Everything lives in **Settings** (sidebar):

1. **Pick a provider** — OpenAI, Anthropic, Gemini, OpenRouter, Ollama, LM
   Studio, or a custom OpenAI-compatible endpoint.
2. **Paste the API key** — it is written straight to the OS keychain
   (Windows Credential Manager / macOS Keychain / Secret Service) and never
   touches disk in plain text.
3. **Assign models per role** — analysis, humanizing, OCR/vision and
   spreadsheet design can each use a different model; set a fallback model
   for automatic failover. *Test connection* verifies everything in one click.
4. Or use **Local mode** (no provider): heuristic analysis and a rule-based
   humanizer still run the full visible pipeline, fully offline.

## Troubleshooting

| Symptom | Fix |
|---|---|
| "Microsoft Word doesn't seem to be installed" | Install Office, or let GhostType fall back to LibreOffice (`soffice` on PATH). |
| The bot pauses the moment it starts typing | On macOS grant Accessibility/Input Monitoring to both the terminal and the app. On Linux confirm you're on X11, not Wayland. |
| "The OS keychain is unavailable" | Linux: install and unlock gnome-keyring (Secret Service). macOS: allow keychain access when prompted. |
| "openai rejected the API key" | Re-save the key in Settings; check the provider dashboard for quota/billing. |
| Rate-limit pauses mid-session | Expected: GhostType backs off and retries automatically; a fallback model (Settings) takes over if the primary hard-fails. |
| OCR says "Connect an AI provider" | Local mode can't read images — configure any provider with a vision-capable OCR model. |
| Headless Linux CI/dev box | `cargo test` and the web pipeline run headless; live automation needs a display. |

## Project layout

```
├── src/                        # React frontend
│   ├── components/
│   │   ├── ui/                 # shadcn/ui-style primitives (Radix)
│   │   ├── kokonut/            # animated card, status orb, prompt input
│   │   ├── magic/              # shimmer button, border beam
│   │   ├── chat/               # panel, analysis card, setup chips, dropzone pill
│   │   ├── hud/                # floating pill: orb, timer ring, WPM sparkline
│   │   ├── settings/           # provider hub drawer
│   │   └── sidebar/            # session history, theme, settings
│   ├── stores/                 # Zustand: session, chat, settings
│   ├── lib/                    # backend bridge, formatting, sparkline math
│   └── hooks/                  # live session event wiring
├── src-tauri/
│   ├── core/                   # ghosttype-core — the pure engine (unit-tested)
│   │   └── src/                #   chunking · cadence · mousepath · style
│   │                           #   providers · prompts · excel · word_plan
│   │                           #   checkpoints · store · session logic
│   └── src/                    # the Tauri shell
│       ├── interrupt.rs        #   global input hook (rdev) + flags
│       ├── input.rs            #   interrupt-aware enigo executor
│       ├── session.rs          #   session conductor (passes, resume)
│       ├── commands.rs         #   the IPC surface
│       ├── appfocus.rs         #   platform app launching (Office → LibreOffice)
│       ├── keychain.rs         #   OS keychain for API keys
│       └── state.rs / types.rs #   shared state and IPC types
└── .github/workflows/ci.yml    # web + rust pipelines
```

## License

MIT — see [LICENSE](LICENSE).
