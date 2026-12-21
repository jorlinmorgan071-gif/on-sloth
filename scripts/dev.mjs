// `npm run dev` — GhostType Studio, the desktop app, with unmistakable
// startup phases.
//
//   1. Dependencies: auto-installed on first run (no separate npm install
//      needed, and running from the wrong folder cannot break it — the
//      script always resolves the repo root from its own location).
//   2. "Compiling Rust" notice so the silent minutes of a FIRST build are
//      explained instead of looking frozen.
//   3. A big, unmissable banner the moment the app window opens:
//      "GHOSTTYPE IS RUNNING — everything is installed and built".
//
// Raw passthrough still available: `npm run dev:raw` (plain `tauri dev`).

import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createInterface } from "node:readline";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { classifyLine } from "./dev-helpers.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
process.chdir(root);
const isWindows = process.platform === "win32";
const label = "[ghosttype]";

function run(cmd, args, opts = {}) {
  return spawn(cmd, args, {
    stdio: opts.interactive ? "inherit" : ["inherit", "pipe", "pipe"],
    shell: isWindows,
    ...opts.spawn,
  });
}

function bigBanner(lines) {
  const width = Math.max(...lines.map((l) => l.length)) + 4;
  const edge = "=".repeat(width);
  console.log(`\n${edge}`);
  for (const line of lines) {
    console.log(`  ${line}`);
  }
  console.log(`${edge}\n`);
}

// ---------------------------------------------------------------- Phase 1 --
console.log(`${label} GhostType Studio — starting up`);
console.log(`${label} Repo: ${root}`);

if (!existsSync(path.join(root, "node_modules"))) {
  console.log(
    `${label} First run detected: installing dependencies (1–3 minutes, happens only once)…`,
  );
  const installed = spawnSync("npm", ["install"], {
    stdio: "inherit",
    shell: isWindows,
  });
  if (installed.status !== 0) {
    console.error(`${label} [X] npm install failed — read the message above.`);
    process.exit(1);
  }
}
console.log(`${label} [1/3] Dependencies — OK`);

// ---------------------------------------------------------------- Phase 2 --
console.log(
  `${label} [2/3] Starting the Vite dev server and compiling the Rust app…`,
);
console.log(
  `${label}       The FIRST build takes 3–10 minutes (Rust compiles once;`,
);
console.log(`${label}        after that, starting takes seconds).`);

const child = run("npx", ["tauri", "dev"]);

let announcedRunning = false;
let announcedCompiling = false;
let sawFailure = false;
let portBusy = false;

function watch(stream) {
  if (!stream) {
    return;
  }
  const rl = createInterface({ input: stream });
  rl.on("line", (line) => {
    process.stdout.write(`${line}\n`);
    const { milestone, detail } = classifyLine(line);
    if (milestone === "vite-ready") {
      console.log(`${label} [ok] Vite dev server ready — the UI is served.`);
    } else if (milestone === "compiling" && !announcedCompiling) {
      announcedCompiling = true;
      console.log(`${label} [..] Rust is compiling — this is the slow part.`);
    } else if (milestone === "app-running" && !announcedRunning) {
      announcedRunning = true;
      bigBanner([
        "GHOSTTYPE IS RUNNING",
        "The app window just opened — everything is installed and built.",
      ]);
    } else if (milestone === "app-failed" && !sawFailure) {
      sawFailure = true;
      console.log(
        `\n${label} [X] The Rust build failed (first error: ${detail ?? "?"})`,
      );
      console.log(
        `${label}     Most common causes:`,
      );
      console.log(`${label}     - Rust not installed → https://rustup.rs`);
      console.log(
        `${label}     - On Windows: Visual Studio with "Desktop development with C++" missing`,
      );
    } else if (milestone === "port-busy") {
      portBusy = true;
      console.log(
        `${label} [X] The Vite port is already in use — another dev server`,
      );
      console.log(`${label}     is running. Close it (or its terminal) and try again.`);
    }
  });
}

watch(child.stdout);
watch(child.stderr);

child.on("exit", (code) => {
  if (announcedRunning) {
    console.log(`${label} App closed.`);
  } else if (sawFailure || portBusy) {
    console.log(`${label} Start failed — see the [X] notes above.`);
  } else if (code !== 0 && code !== null) {
    console.log(`${label} [X] tauri dev exited with code ${code}.`);
    console.log(`${label}     Check the output above — if it is a Rust error,`);
    console.log(`${label}     install Rust from https://rustup.rs first.`);
  }
  process.exit(code ?? 1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (isWindows) {
      spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { shell: true });
    } else {
      child.kill(signal);
    }
  });
}
