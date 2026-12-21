// Unit tests for the tauri-output milestone classifier used by the dev and
// build wrappers. Real-world lines come from cargo / vite / tauri-cli
// console output on Windows and Linux.
import { describe, expect, it } from "vitest";
import { classifyLine, cleanLine, isRunning } from "./dev-helpers.mjs";

describe("cleanLine", () => {
  it("strips ANSI color codes, carriage returns and trailing space", () => {
    const raw = "\u001b[2m\u001b[32m    Running `target/debug/app`\u001b[39m\r\n";
    expect(cleanLine(raw)).toBe("    Running `target/debug/app`");
  });
});

describe("classifyLine", () => {
  it("detects the Vite dev server becoming ready", () => {
    const line = "  \u001b[32mVITE v6.0.7\u001b[2m\u001b[32mready in 412 ms\u001b[39m";
    expect(classifyLine(line).milestone).toBe("vite-ready");
  });

  it("detects the app binary launching on Windows", () => {
    expect(classifyLine("    Running `target\\debug\\ghosttype-studio.exe`").milestone).toBe(
      "app-running",
    );
  });

  it("detects the app binary launching on macOS/Linux", () => {
    expect(classifyLine("    Running `target/debug/ghosttype-studio`").milestone).toBe(
      "app-running",
    );
  });

  it("ignores build-script executions that also print Running", () => {
    const line = "     Running `target\\debug\\build\\serde-abc\\build-script-build`";
    expect(classifyLine(line).milestone).toBeNull();
  });

  it("detects compile errors with and without codes", () => {
    expect(classifyLine("error[E0308]: mismatched types").milestone).toBe("app-failed");
    const msg = "error: could not compile `ghosttype-studio` (lib) due to 2 errors";
    expect(classifyLine(msg).milestone).toBe("app-failed");
  });

  it("detects tauri-cli errors like a missing Rust toolchain", () => {
    const line = "Error failed to run 'cargo metadata' command to get workspace directory";
    expect(classifyLine(line).milestone).toBe("app-failed");
  });

  it("still treats a busy port as port-busy, not a generic error", () => {
    expect(classifyLine("Error: Port 5173 is already in use").milestone).toBe("port-busy");
  });

  it("detects a busy Vite port", () => {
    expect(classifyLine("Error: Port 5173 is already in use").milestone).toBe("port-busy");
  });

  it("detects cargo compiling (used for the first-Rust-compile notice)", () => {
    expect(classifyLine("   Compiling ghosttype-studio v0.1.0").milestone).toBe("compiling");
    expect(classifyLine("   Compiling serde v1.0.210").milestone).toBe("compiling");
  });

  it("detects finished bundles and concrete installer paths", () => {
    expect(classifyLine("    Finished 1 bundle at:").milestone).toBe("bundle-finished");
    expect(classifyLine("    Finished 2 bundles at:").milestone).toBe("bundle-finished");
    const msi = classifyLine(
      "        C:\\Users\\jorli\\on-sloth\\src-tauri\\target\\release\\bundle\\msi\\ghosttype-studio_0.1.0_x64_en-US.msi",
    );
    expect(msi.milestone).toBe("artifact");
    expect(msi.detail?.endsWith("ghosttype-studio_0.1.0_x64_en-US.msi")).toBe(true);
  });

  it("detects NSIS setup executables", () => {
    const exe = classifyLine(
      "  target/release/bundle/nsis/ghosttype-studio_0.1.0_x64-setup.exe",
    );
    expect(exe.milestone).toBe("artifact");
    expect(exe.detail).toBe(
      "target/release/bundle/nsis/ghosttype-studio_0.1.0_x64-setup.exe",
    );
  });

  it("returns null for ordinary build noise", () => {
    expect(
      classifyLine("    Blocking waiting for file lock on build directory").milestone,
    ).toBeNull();
  });
});

describe("isRunning", () => {
  it("only treats app-running as fully running", () => {
    expect(isRunning("app-running")).toBe(true);
    expect(isRunning("vite-ready")).toBe(false);
    expect(isRunning(null)).toBe(false);
  });
});
