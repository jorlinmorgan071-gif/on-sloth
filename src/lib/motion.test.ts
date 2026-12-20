import { describe, expect, it } from "vitest";
import { EASE_PREMIUM, FADE_ONLY, FADE_UP, motionPreset, SPRING_PANEL, SPRING_SNAPPY } from "./motion";

describe("motion language", () => {
  it("uses the signature premium ease", () => {
    expect(EASE_PREMIUM).toEqual([0.22, 1, 0.36, 1]);
  });

  it("defines springs for controls and panels", () => {
    expect(SPRING_SNAPPY.type).toBe("spring");
    expect(Number(SPRING_SNAPPY.stiffness)).toBeGreaterThan(
      Number(SPRING_PANEL.stiffness),
    );
    expect(Number(SPRING_PANEL.stiffness)).toBeGreaterThan(0);
  });

  it("entrances animate GPU-composited properties only", () => {
    for (const preset of [FADE_UP, FADE_ONLY]) {
      for (const key of ["initial", "animate", "exit"] as const) {
        const props = Object.keys(preset[key]);
        expect(props.every((prop) => prop === "opacity" || prop === "y")).toBe(true);
      }
    }
  });

  it("picks the gentle fade under reduced motion", () => {
    expect(motionPreset(true)).toEqual(FADE_ONLY);
    expect(motionPreset(false)).toEqual(FADE_UP);
  });
});
