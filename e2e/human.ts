/**
 * Human-like interaction helpers for the E2E suite.
 *
 * The cursor moves along eased cubic-bezier paths with jitter and slight
 * overshoot, clicks have press duration, typing has per-key cadence with
 * natural pauses — nothing teleports. Assertions still use Playwright's
 * auto-retrying `expect` for stability.
 */
import type { Locator, Page } from "@playwright/test";

const rand = (min: number, max: number) => min + Math.random() * (max - min);

const easeInOutCubic = (t: number) =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;

interface Point {
  x: number;
  y: number;
}

/** One control-point pair for a cubic bezier between two points. */
function controlPoints(from: Point, to: Point): [Point, Point] {
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  // Perpendicular bow: the path curves like a wrist move, not a ruler.
  const bow = rand(-0.18, 0.18);
  return [
    { x: from.x + dx * 0.3 - dy * bow, y: from.y + dy * 0.3 + dx * bow },
    { x: from.x + dx * 0.7 - dy * bow, y: from.y + dy * 0.7 + dx * bow },
  ];
}

function bezier(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const u = 1 - t;
  return {
    x: u * u * u * p0.x + 3 * u * u * t * p1.x + 3 * u * t * t * p2.x + t * t * t * p3.x,
    y: u * u * u * p0.y + 3 * u * u * t * p1.y + 3 * u * t * t * p2.y + t * t * t * p3.y,
  };
}

/** Last known cursor position (module-level, per worker). */
let cursor: Point = { x: 400, y: 300 };

/**
 * Move the cursor to a point along an eased path. `steps` are spaced on the
 * eased timeline so the motion decelerates into the target, with a small
 * overshoot-and-settle at the end.
 */
export async function humanMove(
  page: Page,
  target: Point,
  opts: { steps?: number; settle?: boolean } = {},
): Promise<void> {
  const steps = opts.steps ?? Math.round(rand(22, 38));
  const [c1, c2] = controlPoints(cursor, target);
  const overshoot = opts.settle === false ? 0 : rand(1, 5);
  const beyond: Point = {
    x: target.x + (target.x - cursor.x > 0 ? overshoot : -overshoot),
    y: target.y + (target.y - cursor.y > 0 ? overshoot : -overshoot),
  };
  const [o1, o2] = controlPoints(target, beyond);

  for (let i = 1; i <= steps; i += 1) {
    const t = i / steps;
    const eased = easeInOutCubic(t);
    const point = bezier(cursor, c1, c2, target, eased);
    // ±1px hand jitter, never at the final step.
    const jitter = i === steps ? 0 : rand(-1, 1);
    await page.mouse.move(point.x + jitter, point.y + jitter);
    await page.waitForTimeout(rand(4, 11));
  }
  // Settle back from the overshoot.
  for (let i = 1; i <= 4; i += 1) {
    const t = i / 4;
    const point = bezier(target, o1, o2, beyond, 1 - t * 0.12);
    await page.mouse.move(point.x, point.y);
    await page.waitForTimeout(rand(8, 18));
  }
  await page.mouse.move(target.x, target.y);
  cursor = target;
}

/**
 * Bring the target into the viewport like a user scrolling to find it,
 * then aim — re-aiming while the page is still settling (layout
 * animations, auto-scrolls). A person corrects for a moving target; so
 * does this.
 */
async function aimStable(page: Page, locator: Locator): Promise<Point> {
  let last: Point | null = null;
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await locator.scrollIntoViewIfNeeded();
    await page.waitForTimeout(attempt === 0 ? 320 : 160);
    const before = await locator.boundingBox();
    if (!before) throw new Error("Element has no bounding box to aim at.");
    last = {
      x: before.x + before.width * rand(0.35, 0.65),
      y: before.y + before.height * rand(0.3, 0.7),
    };
    const settled = await locator.boundingBox();
    if (
      settled &&
      Math.abs(settled.x - before.x) < 8 &&
      Math.abs(settled.y - before.y) < 8
    ) {
      return last;
    }
  }
  return last!;
}

/** Hover like a person: move, drift a little, pause. */
export async function humanHover(page: Page, locator: Locator): Promise<void> {
  await locator.waitFor({ state: "visible" });
  const target = await aimStable(page, locator);
  await humanMove(page, target);
  await page.waitForTimeout(rand(90, 240));
  // A tiny in-element drift while "reading".
  await humanMove(page, {
    x: target.x + rand(-6, 6),
    y: target.y + rand(-4, 4),
  }, { settle: false });
}

/** Click with a natural approach, press duration and post-click dwell. */
export async function humanClick(
  page: Page,
  locator: Locator,
  opts: { hoverFirst?: boolean } = {},
): Promise<void> {
  await locator.waitFor({ state: "visible" });
  if (opts.hoverFirst !== false) await humanHover(page, locator);
  let target = await aimStable(page, locator);
  for (let attempt = 0; attempt < 3; attempt += 1) {
    await humanMove(page, target);
    // If the target moved while the cursor traveled, re-aim once more —
    // exactly what a real user does with a shifting button.
    const box = await locator.boundingBox();
    const inside =
      box &&
      target.x >= box.x + 12 &&
      target.x <= box.x + box.width - 12 &&
      target.y >= box.y + 6 &&
      target.y <= box.y + box.height - 6;
    if (!box || inside) {
      break;
    }
    target = {
      x: box.x + box.width * rand(0.35, 0.65),
      y: box.y + box.height * rand(0.3, 0.7),
    };
    await page.waitForTimeout(160);
  }
  await page.waitForTimeout(rand(40, 130));
  await page.mouse.down();
  await page.waitForTimeout(rand(45, 105));
  await page.mouse.up();
  await page.waitForTimeout(rand(60, 160));
}

/** Type with human cadence: per-key delay, pauses at punctuation and typos. */
export async function humanType(
  page: Page,
  locator: Locator,
  text: string,
): Promise<void> {
  await humanClick(page, locator);
  for (const char of text) {
    await page.keyboard.type(char, { delay: rand(28, 96) });
    if (".!?".includes(char)) await page.waitForTimeout(rand(150, 380));
    else if (char === " ") await page.waitForTimeout(rand(20, 90));
    if (Math.random() < 0.015) await page.waitForTimeout(rand(200, 420));
  }
}

/** Type into an already-focused element (no click first). */
export async function humanTypeFocused(
  page: Page,
  text: string,
): Promise<void> {
  for (const char of text) {
    await page.keyboard.type(char, { delay: rand(24, 80) });
    if (".!?".includes(char)) await page.waitForTimeout(rand(120, 260));
  }
}

/** Scroll with a wheel in small bursts, like a real hand. */
export async function humanScroll(
  page: Page,
  deltaY: number,
): Promise<void> {
  const direction = Math.sign(deltaY);
  let remaining = Math.abs(deltaY);
  while (remaining > 0) {
    const step = Math.min(remaining, rand(60, 160));
    await page.mouse.wheel(0, step * direction);
    remaining -= step;
    await page.waitForTimeout(rand(30, 90));
  }
}

export { rand as randomBetween };
