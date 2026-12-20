//! Natural mouse motion planning.
//!
//! Raw `move_mouse(x, y)` jumps read as unmistakably robotic. This module plans
//! a hand-drawn arc between two points: a cubic Bézier with slightly jittered
//! control points, an ease-in-out speed profile (fast in the middle, slow at
//! the ends), and an occasional small overshoot with a correcting settle — the
//! way a real hand lands on a target.

use crate::rng::Rng;
use serde::{Deserialize, Serialize};

/// A 2D point.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
pub struct Point {
    pub x: f64,
    pub y: f64,
}

impl Point {
    pub fn new(x: f64, y: f64) -> Self {
        Self { x, y }
    }
}

/// One planned mouse move.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MouseStep {
    pub x: i32,
    pub y: i32,
    pub delay_ms: u32,
}

fn cubic_bezier(p0: Point, p1: Point, p2: Point, p3: Point, t: f64) -> Point {
    let u = 1.0 - t;
    let a = u * u * u;
    let b = 3.0 * u * u * t;
    let c = 3.0 * u * t * t;
    let d = t * t * t;
    Point {
        x: a * p0.x + b * p1.x + c * p2.x + d * p3.x,
        y: a * p0.y + b * p1.y + c * p2.y + d * p3.y,
    }
}

fn ease_in_out(t: f64) -> f64 {
    if t < 0.5 {
        2.0 * t * t
    } else {
        1.0 - (-2.0 * t + 2.0).powi(2) / 2.0
    }
}

/// Plan a natural-looking mouse path from `from` to `to`.
///
/// The arc bows off the straight line by a jittered amount, the cursor eases
/// in and out of the motion, and roughly a third of the time the hand
/// overshoots the target slightly before settling back onto it — a classic
/// human aiming signature.
pub fn plan_path(from: (f64, f64), to: (f64, f64), seed: u64) -> Vec<MouseStep> {
    let mut rng = Rng::new(seed);
    let start = Point::new(from.0, from.1);
    let end = Point::new(to.0, to.1);

    let dx = end.x - start.x;
    let dy = end.y - start.y;
    let dist = (dx * dx + dy * dy).sqrt();
    if dist < 1.5 {
        return vec![MouseStep {
            x: end.x as i32,
            y: end.y as i32,
            delay_ms: 8,
        }];
    }

    // Occasionally overshoot the target, then correct back.
    let overshoot = rng.chance(0.35);
    let target = if overshoot {
        let mag = rng.range(3.0, 9.0);
        let len = dist.max(1.0);
        Point::new(end.x + dx / len * mag, end.y + dy / len * mag)
    } else {
        end
    };

    // Control points bow perpendicular to the travel direction.
    let perpendicular = Point::new(-dy / dist, dx / dist);
    let bow = dist * rng.range(0.08, 0.22);
    let p1 = Point::new(start.x + dx * 0.25, start.y + dy * 0.25);
    let p1 = Point::new(p1.x + perpendicular.x * bow, p1.y + perpendicular.y * bow);
    let p2 = Point::new(start.x + dx * 0.75, start.y + dy * 0.75);
    let p2 = Point::new(p2.x - perpendicular.x * bow, p2.y - perpendicular.y * bow);

    // Steps scale with distance; cap for very long travels.
    let steps = ((dist / 6.0) as usize).clamp(12, 60);
    // Total travel time: roughly 0.7 px per ms, clamped to a human range.
    let total_ms = (dist / 0.7).clamp(120.0, 1500.0);

    let mut out = Vec::with_capacity(steps + 1);
    for i in 1..=steps {
        let t = i as f64 / steps as f64;
        let eased = ease_in_out(t);
        let p = cubic_bezier(start, p1, p2, target, eased);
        // The final step lands exactly on target; earlier steps carry a
        // small hand-tremor jitter.
        let jitter = if i == steps {
            0.0
        } else {
            rng.gaussian(0.0, 0.6)
        };
        out.push(MouseStep {
            x: (p.x + jitter) as i32,
            y: p.y as i32,
            delay_ms: (total_ms / steps as f64).clamp(4.0, 60.0) as u32,
        });
    }
    if overshoot {
        // Settle back from the overshoot point onto the real target.
        out.push(MouseStep {
            x: end.x as i32,
            y: end.y as i32,
            delay_ms: rng.range(30.0, 90.0) as u32,
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn path_lands_exactly_on_target() {
        for seed in 0..10u64 {
            let steps = plan_path((120.0, 340.0), (880.0, 460.0), seed);
            let last = steps.last().unwrap();
            assert_eq!(last.x, 880);
            assert_eq!(last.y, 460);
        }
    }

    #[test]
    fn path_starts_near_the_origin() {
        let steps = plan_path((100.0, 100.0), (700.0, 500.0), 42);
        let first = steps.first().unwrap();
        assert!((first.x - 100).abs() <= 8, "first step {first:?}");
        assert!((first.y - 100).abs() <= 8, "first step {first:?}");
    }

    #[test]
    fn tiny_moves_collapse_to_one_step() {
        let steps = plan_path((500.0, 500.0), (501.0, 500.5), 3);
        assert_eq!(steps.len(), 1);
        assert_eq!(steps[0].x, 501);
    }

    #[test]
    fn steps_have_positive_delay_and_move_toward_target() {
        let steps = plan_path((0.0, 0.0), (1200.0, 300.0), 9);
        assert!(steps.len() >= 12 && steps.len() <= 61);
        for s in &steps {
            assert!(s.delay_ms >= 4 && s.delay_ms <= 60);
        }
        // The x coordinate must progress monotonically toward the target,
        // allowing tiny jitter of 2px (from the gaussian noise).
        let mut prev_x = 0;
        for s in &steps {
            assert!(
                s.x >= prev_x - 2,
                "path went backwards: {prev_x} -> {}",
                s.x
            );
            prev_x = s.x;
        }
        // Overall the path actually travels.
        assert!(steps.last().unwrap().x - steps.first().unwrap().x > 900);
    }

    #[test]
    fn deterministic_for_same_seed() {
        let a = plan_path((10.0, 10.0), (400.0, 300.0), 77);
        let b = plan_path((10.0, 10.0), (400.0, 300.0), 77);
        assert_eq!(a, b);
        let c = plan_path((10.0, 10.0), (400.0, 300.0), 78);
        assert_ne!(a, c);
    }
}
