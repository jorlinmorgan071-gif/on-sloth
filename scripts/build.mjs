// `npm run build:app` — the desktop installer, with unmistakable phases:
// a "compiling Rust" notice for the silent FIRST build minutes (5–15),
// and a final banner listing the exact installer files produced
// (.msi / .exe on Windows, .dmg on macOS, .AppImage/.deb on Linux).
//
// Raw passthrough: `npm run tauri build`.

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { classifyLine } from "./dev-helpers.mjs";

const label = "[ghosttype]";

console.log(`${label} Building the GhostType Studio installer`);
console.log(
  `${label} The FIRST build takes 5–15 minutes (Rust release profile);`,
);
console.log(`${label} later builds are much faster.`);

const child = spawn("npx", ["tauri", "build"], {
  stdio: ["inherit", "pipe", "pipe"],
  shell: process.platform === "win32",
});

const artifacts = [];
let announcedCompiling = false;
let sawFailure = false;
let bundled = false;

function watch(stream) {
  if (!stream) {
    return;
  }
  const rl = createInterface({ input: stream });
  rl.on("line", (line) => {
    process.stdout.write(`${line}\n`);
    const { milestone, detail } = classifyLine(line);
    if (milestone === "compiling" && !announcedCompiling) {
      announcedCompiling = true;
      console.log(`${label} [..] Rust is compiling in release mode — the slow part.`);
    } else if (milestone === "app-failed" && !sawFailure) {
      sawFailure = true;
      console.log(`\n${label} [X] The build failed (first error: ${detail ?? "?"})`);
    } else if (milestone === "bundle-finished") {
      bundled = true;
    } else if (milestone === "artifact" && detail) {
      if (!artifacts.includes(detail)) {
        artifacts.push(detail);
      }
    }
  });
}

watch(child.stdout);
watch(child.stderr);

child.on("exit", (code) => {
  if (code === 0 && !sawFailure) {
    const width = 56;
    console.log(`\n${"=".repeat(width)}`);
    console.log("  BUILD COMPLETE — your installers are ready:");
    for (const artifact of artifacts) {
      console.log(`    ${artifact}`);
    }
    if (!artifacts.length) {
      console.log(`    ${label} (look under src-tauri/target/release/bundle/)`);
    }
    console.log(`${"=".repeat(width)}\n`);
  } else {
    console.log(`${label} Build did not finish — see the [X] notes above.`);
  }
  process.exit(code ?? 1);
});

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => child.kill(signal));
}
