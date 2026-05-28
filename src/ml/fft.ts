/**
 * Minimal radix-2 Cooley–Tukey FFT, just enough for our MFCC front end.
 *
 * We only ever transform real-valued, power-of-two frames (n_fft = 512), so a
 * compact in-place complex FFT is plenty — no need to pull in a DSP dependency.
 */

/** Precomputed bit-reversal + twiddle tables for one transform size. */
class FFTPlan {
  readonly n: number;
  private readonly rev: Uint32Array;
  private readonly cos: Float64Array;
  private readonly sin: Float64Array;

  constructor(n: number) {
    if ((n & (n - 1)) !== 0) throw new Error(`FFT size must be power of two, got ${n}`);
    this.n = n;

    // Bit-reversal permutation indices.
    const bits = Math.log2(n);
    this.rev = new Uint32Array(n);
    for (let i = 0; i < n; i++) {
      let x = i;
      let r = 0;
      for (let b = 0; b < bits; b++) {
        r = (r << 1) | (x & 1);
        x >>= 1;
      }
      this.rev[i] = r;
    }

    // Twiddle factors for the largest stage; sub-stages index into these.
    this.cos = new Float64Array(n / 2);
    this.sin = new Float64Array(n / 2);
    for (let i = 0; i < n / 2; i++) {
      const ang = (-2 * Math.PI * i) / n;
      this.cos[i] = Math.cos(ang);
      this.sin[i] = Math.sin(ang);
    }
  }

  /** In-place complex FFT. `re`/`im` are length-n and mutated in place. */
  transform(re: Float64Array, im: Float64Array): void {
    const { n, rev, cos, sin } = this;

    for (let i = 0; i < n; i++) {
      const j = rev[i]!;
      if (j > i) {
        const tr = re[i]!;
        re[i] = re[j]!;
        re[j] = tr;
        const ti = im[i]!;
        im[i] = im[j]!;
        im[j] = ti;
      }
    }

    for (let len = 2; len <= n; len <<= 1) {
      const half = len >> 1;
      const step = n / len;
      for (let i = 0; i < n; i += len) {
        for (let k = 0, idx = 0; k < half; k++, idx += step) {
          const wr = cos[idx]!;
          const wi = sin[idx]!;
          const a = i + k;
          const b = a + half;
          const xr = re[b]!;
          const xi = im[b]!;
          const tr = xr * wr - xi * wi;
          const ti = xr * wi + xi * wr;
          re[b] = re[a]! - tr;
          im[b] = im[a]! - ti;
          re[a] = re[a]! + tr;
          im[a] = im[a]! + ti;
        }
      }
    }
  }
}

const planCache = new Map<number, FFTPlan>();

function getPlan(n: number): FFTPlan {
  let plan = planCache.get(n);
  if (!plan) {
    plan = new FFTPlan(n);
    planCache.set(n, plan);
  }
  return plan;
}

/**
 * Real FFT → power spectrum of the first `n/2 + 1` bins.
 *
 * `frame` is a length-`n` real signal (already windowed). Returns |X|² per bin,
 * matching librosa's `melspectrogram(power=2.0)` magnitude convention.
 */
export function powerSpectrum(frame: Float64Array, n: number): Float64Array {
  const plan = getPlan(n);
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  re.set(frame);
  plan.transform(re, im);

  const bins = n / 2 + 1;
  const out = new Float64Array(bins);
  for (let i = 0; i < bins; i++) {
    out[i] = re[i]! * re[i]! + im[i]! * im[i]!;
  }
  return out;
}
