import { describe, expect, it } from "vitest";
import {
  firstWords,
  formatBytes,
  formatClock,
  formatDuration,
  formatNumber,
  formatReadingTime,
  formatRelativeTime,
  formatWpm,
} from "./format";

describe("formatClock", () => {
  it("renders mm:ss under an hour", () => {
    expect(formatClock(754_000)).toBe("12:34");
    expect(formatClock(0)).toBe("00:00");
  });

  it("renders h:mm:ss beyond an hour", () => {
    expect(formatClock(3_723_000)).toBe("1:02:03");
  });

  it("handles null (until-finished sessions)", () => {
    expect(formatClock(null)).toBe("--:--");
  });

  it("clamps negatives to zero", () => {
    expect(formatClock(-5_000)).toBe("00:00");
  });
});

describe("formatDuration", () => {
  it("formats seconds, minutes, and hours", () => {
    expect(formatDuration(45_000)).toBe("45s");
    expect(formatDuration(750_000)).toBe("12m 30s");
    expect(formatDuration(600_000)).toBe("10m");
    expect(formatDuration(3_900_000)).toBe("1h 05m");
    expect(formatDuration(10_800_000)).toBe("3h");
  });

  it("handles null as until finished", () => {
    expect(formatDuration(null)).toBe("until finished");
  });
});

describe("formatReadingTime", () => {
  it("sub-minute reading time", () => {
    expect(formatReadingTime(30)).toBe("<1 min read");
  });

  it("rounds to minutes", () => {
    expect(formatReadingTime(240)).toBe("4 min read");
  });
});

describe("formatNumber", () => {
  it("groups thousands", () => {
    expect(formatNumber(1240)).toBe("1,240");
    expect(formatNumber(0)).toBe("0");
  });

  it("handles null and NaN defensively", () => {
    expect(formatNumber(null)).toBe("0");
    expect(formatNumber(Number.NaN)).toBe("0");
  });
});

describe("formatWpm", () => {
  it("rounds to whole words per minute", () => {
    expect(formatWpm(62.4)).toBe("62 wpm");
    expect(formatWpm(0)).toBe("0 wpm");
  });

  it("handles null and non-finite", () => {
    expect(formatWpm(null)).toBe("0 wpm");
    expect(formatWpm(Number.POSITIVE_INFINITY)).toBe("0 wpm");
  });
});

describe("formatBytes", () => {
  it("formats byte sizes", () => {
    expect(formatBytes(500)).toBe("500 B");
    expect(formatBytes(14_541)).toBe("14.2 KB");
    expect(formatBytes(3_145_728)).toBe("3.0 MB");
  });

  it("defends against invalid input", () => {
    expect(formatBytes(-10)).toBe("0 B");
  });
});

describe("formatRelativeTime", () => {
  const now = 1_700_000_000_000;

  it("labels recent moments", () => {
    expect(formatRelativeTime(now - 30_000, now)).toBe("just now");
    expect(formatRelativeTime(now - 5 * 60_000, now)).toBe("5m ago");
    expect(formatRelativeTime(now - 3 * 3_600_000, now)).toBe("3h ago");
    expect(formatRelativeTime(now - 2 * 86_400_000, now)).toBe("2d ago");
  });

  it("never shows the future", () => {
    expect(formatRelativeTime(now + 60_000, now)).toBe("just now");
  });
});

describe("firstWords", () => {
  it("takes the first words of a text", () => {
    expect(firstWords("one two three four five six seven", 4)).toBe("one two three four");
  });

  it("tolerates extra whitespace and empty input", () => {
    expect(firstWords("   hi   there  ", 2)).toBe("hi there");
    expect(firstWords("", 3)).toBe("");
  });
});
