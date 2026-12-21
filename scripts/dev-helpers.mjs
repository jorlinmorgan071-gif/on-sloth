// Pure milestone detection for `tauri dev` / `tauri build` console output.
//
// The dev/build wrappers (dev.mjs, build.mjs) pipe the CLI output through
// these helpers so they can print unmistakable "phase done" banners: deps
// ready, Vite ready, Rust compiling, APP RUNNING, build failed, installer
// ready. Kept side-effect free so it is unit-tested in
// scripts/dev-helpers.test.mjs.

/** Strip ANSI color/cursor codes and carriage returns from a CLI line. */
export function cleanLine(raw) {
  return raw
    .replace(/\u001b\[[0-9;]*[a-zA-Z]/g, "")
    .replace(/\r/g, "")
    .trimEnd();
}

/**
 * Classify one line of tauri/cargo/vite output.
 *
 * @returns {{milestone: string|null, detail?: string}}
 *   milestone is one of:
 *   - "vite-ready"     the Vite dev server is up (UI is being served)
 *   - "compiling"      Rust compilation is in progress
 *   - "app-running"    the desktop app binary just launched
 *   - "app-failed"     a Rust compile/build error appeared
 *   - "port-busy"      the Vite port is already taken
 *   - "bundle-finished" tauri finished bundling the installers
 *   - "artifact"       a concrete installer file path (in `detail`)
 */
export function classifyLine(raw) {
  const line = cleanLine(raw);
  if (!line) {
    return { milestone: null };
  }

  // Vite: "VITE v6.0.7  ready in 412 ms" (ANSI-stripped, possibly glued)
  if (/VITE v\S+\s*ready in/i.test(line)) {
    return { milestone: "vite-ready" };
  }

  // Vite strictPort failure: "Port 5173 is already in use"
  if (/Port \d+ is already in use/.test(line)) {
    return { milestone: "port-busy" };
  }

  // Cargo: the app binary launches — "Running `target\debug\app.exe`".
  // (Build-script executions print a path containing "build"; skip those.)
  const running = /^ *Running `target[/\\]debug[/\\]([^`]+)`/.exec(line);
  if (running && !running[1].includes("build")) {
    return { milestone: "app-running", detail: running[1] };
  }

  // Cargo errors: "error[E0308]: mismatched types", "error: could not compile".
  // tauri-cli errors: "Error failed to run 'cargo metadata'…" (no colon).
  if (
    /^ *error(\[E\d+\])?:/i.test(line) ||
    /^ *Error \S/.test(line) ||
    /error: could not compile/i.test(line)
  ) {
    return { milestone: "app-failed", detail: line.trim() };
  }

  // Cargo is compiling (we only use the first one to print a notice).
  if (/^ *Compiling /i.test(line)) {
    return { milestone: "compiling" };
  }

  // Tauri bundling: "Finished 2 bundles at:" / "Finished 1 bundle at:"
  if (/Finished \d+ bundles? at:?/i.test(line)) {
    return { milestone: "bundle-finished" };
  }

  // A concrete installer artifact path.
  const artifact = /[\w./\\:-]*\.(msi|exe|dmg|AppImage|deb|rpm)\b/i.exec(line);
  if (artifact) {
    return { milestone: "artifact", detail: artifact[0] };
  }

  return { milestone: null };
}

/** True when the milestone means the program reached "fully running". */
export function isRunning(milestone) {
  return milestone === "app-running";
}
