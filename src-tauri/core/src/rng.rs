//! A tiny, dependency-free, seedable PRNG.
//!
//! The cadence and mouse-path planners need *deterministic* randomness so that
//! a given session seed always produces the same "human" rhythm — this makes
//! the plans reproducible in unit tests and in checkpoint recovery. We use
//! SplitMix64, which passes the usual statistical smoke tests for this purpose
//! and is 12 lines long.

/// A seedable SplitMix64 random number generator.
#[derive(Debug, Clone)]
pub struct Rng {
    state: u64,
}

impl Rng {
    /// Create a generator from an arbitrary 64-bit seed.
    pub fn new(seed: u64) -> Self {
        Self { state: seed }
    }

    /// Create a generator that varies between runs (time-mixed seed).
    pub fn from_entropy() -> Self {
        let nanos = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0x9E3779B97F4A7C15);
        Self::new(nanos ^ 0xD1B54A32D192ED03)
    }

    /// Next raw 64-bit value.
    pub fn next_u64(&mut self) -> u64 {
        // SplitMix64
        self.state = self.state.wrapping_add(0x9E3779B97F4A7C15);
        let mut z = self.state;
        z = (z ^ (z >> 30)).wrapping_mul(0xBF58476D1CE4E5B9);
        z = (z ^ (z >> 27)).wrapping_mul(0x94D049BB133111EB);
        z ^ (z >> 31)
    }

    /// Uniform f64 in `[0, 1)`.
    pub fn next_f64(&mut self) -> f64 {
        (self.next_u64() >> 11) as f64 / (1u64 << 53) as f64
    }

    /// Uniform f64 in `[lo, hi)`.
    pub fn range(&mut self, lo: f64, hi: f64) -> f64 {
        if hi <= lo {
            return lo;
        }
        lo + self.next_f64() * (hi - lo)
    }

    /// Uniform integer in `[lo, hi]` (inclusive on both ends).
    pub fn int_range(&mut self, lo: usize, hi: usize) -> usize {
        if hi <= lo {
            return lo;
        }
        lo + (self.next_u64() % ((hi - lo + 1) as u64)) as usize
    }

    /// True with probability `p`.
    pub fn chance(&mut self, p: f64) -> bool {
        self.next_f64() < p
    }

    /// Sample a normal distribution via the Box–Muller transform.
    pub fn gaussian(&mut self, mean: f64, std: f64) -> f64 {
        let mut u1 = self.next_f64();
        if u1 < f64::EPSILON {
            u1 = f64::EPSILON;
        }
        let u2 = self.next_f64();
        let mag = (-2.0 * u1.ln()).sqrt();
        mean + std * mag * (std::f64::consts::TAU * u2).cos()
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn same_seed_same_sequence() {
        let mut a = Rng::new(42);
        let mut b = Rng::new(42);
        for _ in 0..64 {
            assert_eq!(a.next_u64(), b.next_u64());
        }
    }

    #[test]
    fn different_seed_different_sequence() {
        let mut a = Rng::new(1);
        let mut b = Rng::new(2);
        let sa: Vec<u64> = (0..8).map(|_| a.next_u64()).collect();
        let sb: Vec<u64> = (0..8).map(|_| b.next_u64()).collect();
        assert_ne!(sa, sb);
    }

    #[test]
    fn range_stays_in_bounds() {
        let mut rng = Rng::new(7);
        for _ in 0..2000 {
            let v = rng.range(5.0, 9.0);
            assert!((5.0..9.0).contains(&v));
        }
    }

    #[test]
    fn int_range_is_inclusive() {
        let mut rng = Rng::new(9);
        let mut seen_low = false;
        let mut seen_high = false;
        for _ in 0..500 {
            let v = rng.int_range(3, 5);
            assert!((3..=5).contains(&v));
            seen_low |= v == 3;
            seen_high |= v == 5;
        }
        assert!(seen_low && seen_high, "inclusive bounds should both occur");
    }

    #[test]
    fn gaussian_mean_is_reasonable() {
        let mut rng = Rng::new(11);
        let n = 20_000;
        let sum: f64 = (0..n).map(|_| rng.gaussian(100.0, 5.0)).sum();
        let mean = sum / n as f64;
        assert!((98.0..=102.0).contains(&mean), "mean was {mean}");
    }

    #[test]
    fn chance_never_fires_when_p_zero() {
        let mut rng = Rng::new(3);
        for _ in 0..100 {
            assert!(!rng.chance(0.0));
        }
    }
}
