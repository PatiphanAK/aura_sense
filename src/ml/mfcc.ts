/**
 * librosa-compatible MFCC + delta + delta-delta feature extraction, ported to
 * run in the browser on raw PCM.
 *
 * This mirrors, step for step, the pipeline the snoring model was trained on
 * (see `_CODE__test (3).ipynb`):
 *
 *   pre_emphasis(0.97)
 *   → STFT (n_fft=512, hop=160, periodic Hann, center pad)
 *   → power spectrum (power=2.0)
 *   → Slaney mel filterbank (n_mels=40, fmin=50, fmax=8000, slaney norm)
 *   → power_to_db (ref=1.0, top_db=80)
 *   → DCT-II ortho, keep first 13 coefficients
 *   → per-coefficient normalisation over time
 *   → stack [mfcc, delta, delta2] → (39, T) → transpose → (T, 39)
 *
 * The HMM was trained on exactly these 39-d frames, so parity here is what makes
 * the ported model actually predict correctly. Anywhere a librosa default is
 * load-bearing it's called out inline.
 */

import { powerSpectrum } from "./fft";

export const SR = 16000;
const N_FFT = 512;
const HOP = 160; // 10 ms at 16 kHz
const N_MELS = 40;
const N_MFCC = 13;
const FMIN = 50;
const FMAX = 8000;
const PRE_EMPHASIS = 0.97;

/** A single feature frame is 39-d; a clip is an array of these (length T). */
export type Frame = Float64Array;

// ── Pre-emphasis ────────────────────────────────────────────────────────────
// y[n] - 0.97*y[n-1], with y[0] kept as-is (matches np.append(y[0], ...)).
function preEmphasis(y: Float64Array): Float64Array {
  const out = new Float64Array(y.length);
  out[0] = y[0] ?? 0;
  for (let i = 1; i < y.length; i++) out[i] = y[i]! - PRE_EMPHASIS * y[i - 1]!;
  return out;
}

// ── Periodic Hann window (scipy get_window('hann', N, fftbins=True)) ──────────
const HANN = (() => {
  const w = new Float64Array(N_FFT);
  for (let n = 0; n < N_FFT; n++) w[n] = 0.5 * (1 - Math.cos((2 * Math.PI * n) / N_FFT));
  return w;
})();

// ── Slaney mel filterbank (librosa.filters.mel, htk=False, norm='slaney') ─────
function hzToMel(hz: number): number {
  const fSp = 200.0 / 3;
  const minLogHz = 1000.0;
  const minLogMel = minLogHz / fSp; // 15.0
  const logstep = Math.log(6.4) / 27.0;
  return hz < minLogHz ? hz / fSp : minLogMel + Math.log(hz / minLogHz) / logstep;
}

function melToHz(mel: number): number {
  const fSp = 200.0 / 3;
  const minLogMel = 15.0;
  const minLogHz = 1000.0;
  const logstep = Math.log(6.4) / 27.0;
  return mel < minLogMel ? fSp * mel : minLogHz * Math.exp(logstep * (mel - minLogMel));
}

/** Rows = mel filters (40), cols = rfft bins (257). Built once at module load. */
const MEL_BASIS = (() => {
  const nBins = N_FFT / 2 + 1; // 257
  const fftFreqs = new Float64Array(nBins);
  for (let i = 0; i < nBins; i++) fftFreqs[i] = (SR / 2) * (i / (nBins - 1));

  // n_mels + 2 mel-spaced band edges, converted back to Hz.
  const melMin = hzToMel(FMIN);
  const melMax = hzToMel(FMAX);
  const melPts = new Float64Array(N_MELS + 2);
  for (let i = 0; i < N_MELS + 2; i++) {
    melPts[i] = melToHz(melMin + ((melMax - melMin) * i) / (N_MELS + 1));
  }

  const fdiff = new Float64Array(N_MELS + 1);
  for (let i = 0; i < N_MELS + 1; i++) fdiff[i] = melPts[i + 1]! - melPts[i]!;

  const basis: Float64Array[] = [];
  for (let i = 0; i < N_MELS; i++) {
    const row = new Float64Array(nBins);
    // Slaney area normalisation: 2 / (f[i+2] - f[i]).
    const enorm = 2.0 / (melPts[i + 2]! - melPts[i]!);
    for (let j = 0; j < nBins; j++) {
      const lower = (fftFreqs[j]! - melPts[i]!) / fdiff[i]!;
      const upper = (melPts[i + 2]! - fftFreqs[j]!) / fdiff[i + 1]!;
      const w = Math.max(0, Math.min(lower, upper));
      row[j] = w * enorm;
    }
    basis.push(row);
  }
  return basis;
})();

// ── DCT-II, orthonormal (scipy.fft.dct type=2, norm='ortho') ──────────────────
// Precompute the (N_MFCC × N_MELS) cosine matrix incl. ortho scaling.
const DCT = (() => {
  const m = new Float64Array(N_MFCC * N_MELS);
  const s0 = Math.sqrt(1 / (4 * N_MELS));
  const sk = Math.sqrt(1 / (2 * N_MELS));
  for (let k = 0; k < N_MFCC; k++) {
    const scale = 2 * (k === 0 ? s0 : sk);
    for (let n = 0; n < N_MELS; n++) {
      m[k * N_MELS + n] = scale * Math.cos((Math.PI * k * (2 * n + 1)) / (2 * N_MELS));
    }
  }
  return m;
})();

/**
 * Compute the raw 13×T MFCC matrix (before delta/normalisation) as a flat array
 * laid out coefficient-major: mfcc[c*T + t].
 */
function mfccMatrix(yRaw: Float64Array): { data: Float64Array; T: number } {
  const y = preEmphasis(yRaw);

  // center=True: reflect-free constant (zero) padding of n_fft//2 on each side,
  // matching librosa's default pad_mode='constant' since 0.10.
  const pad = N_FFT / 2;
  const padded = new Float64Array(y.length + 2 * pad);
  padded.set(y, pad);

  const T = 1 + Math.floor((padded.length - N_FFT) / HOP);
  const nBins = N_FFT / 2 + 1;

  // First pass: mel spectrogram in dB, kept as 40×T (mel-major) for the DCT.
  // We also track the global max for power_to_db's top_db floor.
  const melDb = new Float64Array(N_MELS * T);
  const frame = new Float64Array(N_FFT);
  let globalMax = -Infinity;

  for (let t = 0; t < T; t++) {
    const start = t * HOP;
    for (let i = 0; i < N_FFT; i++) frame[i] = padded[start + i]! * HANN[i]!;
    const power = powerSpectrum(frame, N_FFT);

    for (let m = 0; m < N_MELS; m++) {
      const row = MEL_BASIS[m]!;
      let acc = 0;
      for (let b = 0; b < nBins; b++) acc += row[b]! * power[b]!;
      // power_to_db: 10*log10(max(S, 1e-10)), ref=1.0.
      const db = 10 * Math.log10(Math.max(acc, 1e-10));
      melDb[m * T + t] = db;
      if (db > globalMax) globalMax = db;
    }
  }

  // top_db=80 floor relative to the global max.
  const floor = globalMax - 80;
  for (let i = 0; i < melDb.length; i++) if (melDb[i]! < floor) melDb[i] = floor;

  // DCT-II ortho across the mel axis, keep first 13 → 13×T.
  const mfcc = new Float64Array(N_MFCC * T);
  for (let t = 0; t < T; t++) {
    for (let k = 0; k < N_MFCC; k++) {
      let acc = 0;
      const base = k * N_MELS;
      for (let m = 0; m < N_MELS; m++) acc += DCT[base + m]! * melDb[m * T + t]!;
      mfcc[k * T + t] = acc;
    }
  }

  // Per-coefficient normalisation over time: (x - mean)/(std + 1e-8).
  for (let k = 0; k < N_MFCC; k++) {
    const base = k * T;
    let mean = 0;
    for (let t = 0; t < T; t++) mean += mfcc[base + t]!;
    mean /= T;
    let variance = 0;
    for (let t = 0; t < T; t++) {
      const d = mfcc[base + t]! - mean;
      variance += d * d;
    }
    const std = Math.sqrt(variance / T) + 1e-8;
    for (let t = 0; t < T; t++) mfcc[base + t] = (mfcc[base + t]! - mean) / std;
  }

  return { data: mfcc, T };
}

// ── Savitzky–Golay delta (librosa.feature.delta, width=9, mode='interp') ──────
// deriv = order, polyorder = order. Interior points use precomputed conv coeffs;
// the 4-sample edges use a local polynomial fit, exactly like scipy.
const SG_WIDTH = 9;
const SG_HALF = 4;

/** Solve a small linear system A x = b (n ≤ 9) via Gaussian elimination. */
function solve(A: number[][], b: number[]): number[] {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]!]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let r = col + 1; r < n; r++) if (Math.abs(M[r]![col]!) > Math.abs(M[piv]![col]!)) piv = r;
    [M[col], M[piv]] = [M[piv]!, M[col]!];
    const d = M[col]![col]!;
    for (let j = col; j <= n; j++) M[col]![j]! /= d;
    for (let r = 0; r < n; r++) {
      if (r === col) continue;
      const f = M[r]![col]!;
      for (let j = col; j <= n; j++) M[r]![j]! -= f * M[col]![j]!;
    }
  }
  return M.map((row) => row[n]!);
}

/** Savitzky–Golay convolution coefficients for the interior (pos = halflen). */
function savgolCoeffs(width: number, polyorder: number, deriv: number): number[] {
  const half = (width - 1) / 2;
  // Vandermonde A[i][j] = x_j^i, x_j ∈ [-half .. half].
  const A: number[][] = [];
  for (let i = 0; i <= polyorder; i++) {
    const row: number[] = [];
    for (let j = 0; j < width; j++) row.push((j - half) ** i);
    A.push(row);
  }
  const y = new Array(polyorder + 1).fill(0);
  let fact = 1;
  for (let i = 2; i <= deriv; i++) fact *= i;
  y[deriv] = fact; // delta = 1.0
  // Least-squares solve via normal equations (A Aᵀ)·? — here A is (p+1)×width,
  // we want min-norm solution of A·c = y → c = Aᵀ (A Aᵀ)⁻¹ y.
  const AAt: number[][] = [];
  for (let i = 0; i <= polyorder; i++) {
    const row: number[] = [];
    for (let k = 0; k <= polyorder; k++) {
      let s = 0;
      for (let j = 0; j < width; j++) s += A[i]![j]! * A[k]![j]!;
      row.push(s);
    }
    AAt.push(row);
  }
  const lambda = solve(AAt, y);
  const c = new Array(width).fill(0);
  for (let j = 0; j < width; j++) {
    let s = 0;
    for (let i = 0; i <= polyorder; i++) s += A[i]![j]! * lambda[i]!;
    c[j] = s;
  }
  return c;
}

/** Fit poly of `order` to (0..8, vals) and evaluate its `deriv`-th derivative at x. */
function edgeFit(vals: number[], order: number, deriv: number, x: number): number {
  // Vandermonde least squares for coefficients a0..a_order.
  const A: number[][] = [];
  const b: number[] = [];
  for (let i = 0; i <= order; i++) {
    const row: number[] = [];
    for (let k = 0; k <= order; k++) {
      let s = 0;
      for (let j = 0; j < vals.length; j++) s += j ** i * j ** k;
      row.push(s);
    }
    A.push(row);
    let sb = 0;
    for (let j = 0; j < vals.length; j++) sb += j ** i * vals[j]!;
    b.push(sb);
  }
  const a = solve(A, b); // a[k] is coefficient of x^k
  // deriv-th derivative: sum_{k>=deriv} a[k] * k!/(k-deriv)! * x^(k-deriv).
  let acc = 0;
  for (let k = deriv; k <= order; k++) {
    let f = 1;
    for (let m = 0; m < deriv; m++) f *= k - m;
    acc += a[k]! * f * x ** (k - deriv);
  }
  return acc;
}

const SG_COEFFS_1 = savgolCoeffs(SG_WIDTH, 1, 1);
const SG_COEFFS_2 = savgolCoeffs(SG_WIDTH, 2, 2);

/** Compute the delta of one coefficient row (length T) for the given order. */
function deltaRow(row: Float64Array, order: number): Float64Array {
  const T = row.length;
  const out = new Float64Array(T);
  const coeffs = order === 1 ? SG_COEFFS_1 : SG_COEFFS_2;

  // Interior: straight correlation with the SG coefficients.
  for (let i = SG_HALF; i < T - SG_HALF; i++) {
    let acc = 0;
    for (let j = 0; j < SG_WIDTH; j++) acc += coeffs[j]! * row[i + j - SG_HALF]!;
    out[i] = acc;
  }

  // Edges (mode='interp'): local polynomial fit over the first/last 9 samples.
  if (T >= SG_WIDTH) {
    const left = Array.from(row.subarray(0, SG_WIDTH));
    for (let i = 0; i < SG_HALF; i++) out[i] = edgeFit(left, order, order, i);
    const right = Array.from(row.subarray(T - SG_WIDTH, T));
    for (let i = T - SG_HALF; i < T; i++) {
      out[i] = edgeFit(right, order, order, i - (T - SG_WIDTH));
    }
  } else {
    // Pathologically short clip: fall back to a flat fit over what we have.
    const all = Array.from(row);
    for (let i = 0; i < T; i++) out[i] = edgeFit(all, Math.min(order, T - 1), order, i);
  }
  return out;
}

/**
 * Turn ~1 s of raw PCM (16 kHz, mono, Float32/Float64) into a (T, 39) sequence
 * of feature frames the HMM can score. Returns `[]` if the clip is too short to
 * frame.
 */
export function extractSequence(pcm: Float32Array | Float64Array): Frame[] {
  if (pcm.length < N_FFT) return [];
  const y = pcm instanceof Float64Array ? pcm : Float64Array.from(pcm);

  const { data: mfcc, T } = mfccMatrix(y);
  if (T < 2) return [];

  // delta / delta2 per coefficient row.
  const delta = new Float64Array(N_MFCC * T);
  const delta2 = new Float64Array(N_MFCC * T);
  for (let k = 0; k < N_MFCC; k++) {
    const row = mfcc.subarray(k * T, k * T + T) as Float64Array;
    delta.set(deltaRow(row, 1), k * T);
    delta2.set(deltaRow(row, 2), k * T);
  }

  // Assemble (T, 39): [mfcc(13), delta(13), delta2(13)] per frame.
  const frames: Frame[] = new Array(T);
  for (let t = 0; t < T; t++) {
    const f = new Float64Array(39);
    for (let k = 0; k < N_MFCC; k++) {
      f[k] = mfcc[k * T + t]!;
      f[N_MFCC + k] = delta[k * T + t]!;
      f[2 * N_MFCC + k] = delta2[k * T + t]!;
    }
    frames[t] = f;
  }
  return frames;
}
