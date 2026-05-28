/**
 * Diagonal-covariance Gaussian HMM — the browser counterpart of hmmlearn's
 * `GaussianHMM(covariance_type="diag")` used to train the snoring model.
 *
 * Two things matter for this app:
 *   1. `score()` — log P(sequence | model), used to pick the more likely class.
 *   2. `partialFit()` — one (or a few) Baum-Welch iterations with warm start,
 *      which is how the notebook does "online" learning and how we self-update
 *      the model from the microphone at runtime.
 *
 * Everything is done in log-space with a numerically stable log-sum-exp so long
 * overnight sequences don't underflow.
 */

import type { Frame } from "./mfcc";

const LOG_2PI = Math.log(2 * Math.PI);
// Floors applied only when *learning* (Baum-Welch M-step), to stop variances
// collapsing or probabilities pinning to a state. Loaded weights are used as-is
// for scoring so we stay faithful to the trained hmmlearn model (which keeps
// genuine zero start/transition probabilities and sub-1e-3 variances).
const MIN_VAR = 1e-3; // mirrors hmmlearn's min_covar default
const MIN_PROB = 1e-8;
const TINY_VAR = 1e-12; // guard against division by zero only

export interface HmmParams {
  /** P(initial state) — length n_components. */
  startprob: number[];
  /** Transition matrix — n_components × n_components. */
  transmat: number[][];
  /** State means — n_components × n_features. */
  means: number[][];
  /**
   * Per-state variances — n_components × n_features. Accepts either the
   * diagonal vector form or hmmlearn's exported full diagonal matrices
   * (n_features × n_features); the constructor extracts the diagonal.
   */
  covars: number[][] | number[][][];
}

function logSumExp(values: Float64Array): number {
  let max = -Infinity;
  for (const v of values) if (v > max) max = v;
  if (max === -Infinity) return -Infinity;
  let sum = 0;
  for (const v of values) sum += Math.exp(v - max);
  return max + Math.log(sum);
}

export class GaussianHMM {
  readonly nStates: number;
  readonly nFeatures: number;

  startLog: Float64Array; // log start probabilities
  transLog: Float64Array[]; // log transition rows
  means: Float64Array[];
  vars: Float64Array[];

  // Cached per-state Gaussian normaliser: -0.5 * Σ_d (log 2π + log var_d).
  private gaussNorm: Float64Array;

  constructor(p: HmmParams) {
    this.nStates = p.startprob.length;
    this.nFeatures = p.means[0]!.length;

    // Preserve the trained values verbatim — log(0) → -Infinity is correct for
    // impossible starts/transitions and log-sum-exp handles it.
    this.startLog = Float64Array.from(p.startprob, (x) => (x > 0 ? Math.log(x) : -Infinity));
    this.transLog = p.transmat.map((row) =>
      Float64Array.from(row, (x) => (x > 0 ? Math.log(x) : -Infinity)),
    );
    this.means = p.means.map((m) => Float64Array.from(m));
    this.vars = p.covars.map((c) => {
      // Either a diagonal vector or a full matrix whose diagonal we want.
      const diag = Array.isArray(c[0])
        ? (c as number[][]).map((row, i) => row[i]!)
        : (c as number[]);
      return Float64Array.from(diag, (v) => Math.max(v, TINY_VAR));
    });

    this.gaussNorm = new Float64Array(this.nStates);
    this.recomputeNorms();
  }

  private recomputeNorms(): void {
    for (let s = 0; s < this.nStates; s++) {
      let acc = 0;
      const vs = this.vars[s]!;
      for (let d = 0; d < this.nFeatures; d++) acc += LOG_2PI + Math.log(vs[d]!);
      this.gaussNorm[s] = -0.5 * acc;
    }
  }

  /** log N(x | state s) for a diagonal Gaussian. */
  private logEmission(x: Frame, s: number): number {
    const mean = this.means[s]!;
    const vs = this.vars[s]!;
    let acc = 0;
    for (let d = 0; d < this.nFeatures; d++) {
      const diff = x[d]! - mean[d]!;
      acc += (diff * diff) / vs[d]!;
    }
    return this.gaussNorm[s]! - 0.5 * acc;
  }

  /** B[t][s] = log emission of frame t under state s. */
  private emissionMatrix(seq: Frame[]): Float64Array[] {
    const T = seq.length;
    const B: Float64Array[] = new Array(T);
    for (let t = 0; t < T; t++) {
      const row = new Float64Array(this.nStates);
      for (let s = 0; s < this.nStates; s++) row[s] = this.logEmission(seq[t]!, s);
      B[t] = row;
    }
    return B;
  }

  /** Log forward pass; returns { alpha, logLik }. */
  private forward(B: Float64Array[]): { alpha: Float64Array[]; logLik: number } {
    const T = B.length;
    const N = this.nStates;
    const alpha: Float64Array[] = new Array(T);

    alpha[0] = new Float64Array(N);
    for (let s = 0; s < N; s++) alpha[0]![s] = this.startLog[s]! + B[0]![s]!;

    const tmp = new Float64Array(N);
    for (let t = 1; t < T; t++) {
      const cur = new Float64Array(N);
      const prev = alpha[t - 1]!;
      for (let s = 0; s < N; s++) {
        for (let i = 0; i < N; i++) tmp[i] = prev[i]! + this.transLog[i]![s]!;
        cur[s] = logSumExp(tmp) + B[t]![s]!;
      }
      alpha[t] = cur;
    }
    return { alpha, logLik: logSumExp(alpha[T - 1]!) };
  }

  /** log P(seq | model). Returns -Infinity for empty input. */
  score(seq: Frame[]): number {
    if (seq.length === 0) return -Infinity;
    return this.forward(this.emissionMatrix(seq)).logLik;
  }

  /** Log backward pass. */
  private backward(B: Float64Array[]): Float64Array[] {
    const T = B.length;
    const N = this.nStates;
    const beta: Float64Array[] = new Array(T);
    beta[T - 1] = new Float64Array(N); // log 1 = 0

    const tmp = new Float64Array(N);
    for (let t = T - 2; t >= 0; t--) {
      const cur = new Float64Array(N);
      const next = beta[t + 1]!;
      for (let i = 0; i < N; i++) {
        for (let s = 0; s < N; s++) tmp[s] = this.transLog[i]![s]! + B[t + 1]![s]! + next[s]!;
        cur[i] = logSumExp(tmp);
      }
      beta[t] = cur;
    }
    return beta;
  }

  /**
   * One or more Baum-Welch (EM) iterations over a batch of sequences, updating
   * params in place from their current values (warm start). This is the online
   * learning step: feed freshly observed clips of a class to nudge that class's
   * HMM toward them.
   *
   * `nIter` defaults to a small number, matching the notebook's incremental
   * approach (few iters per batch). Returns the mean log-likelihood of the last
   * iteration so callers can monitor convergence.
   */
  partialFit(sequences: Frame[][], nIter = 3): number {
    const N = this.nStates;
    const D = this.nFeatures;
    const seqs = sequences.filter((s) => s.length >= 2);
    if (seqs.length === 0) return -Infinity;

    let lastLogLik = -Infinity;

    for (let iter = 0; iter < nIter; iter++) {
      // Accumulators across all sequences in the batch.
      const startAcc = new Float64Array(N);
      const transNum: Float64Array[] = Array.from({ length: N }, () => new Float64Array(N));
      const transDen = new Float64Array(N);
      const meanNum: Float64Array[] = Array.from({ length: N }, () => new Float64Array(D));
      const varNum: Float64Array[] = Array.from({ length: N }, () => new Float64Array(D));
      const gammaSum = new Float64Array(N); // Σ_t γ, used for mean/var denom
      let totalLogLik = 0;

      for (const seq of seqs) {
        const T = seq.length;
        const B = this.emissionMatrix(seq);
        const { alpha, logLik } = this.forward(B);
        if (!isFinite(logLik)) continue;
        const beta = this.backward(B);
        totalLogLik += logLik;

        // γ_t(s) = α_t(s) + β_t(s) − logLik  (posterior over states).
        const gamma: Float64Array[] = new Array(T);
        for (let t = 0; t < T; t++) {
          const g = new Float64Array(N);
          for (let s = 0; s < N; s++) g[s] = Math.exp(alpha[t]![s]! + beta[t]![s]! - logLik);
          gamma[t] = g;
        }

        // Start counts.
        for (let s = 0; s < N; s++) startAcc[s]! += gamma[0]![s]!;

        // ξ accumulation for transitions.
        for (let t = 0; t < T - 1; t++) {
          for (let i = 0; i < N; i++) {
            for (let j = 0; j < N; j++) {
              const xi = Math.exp(
                alpha[t]![i]! + this.transLog[i]![j]! + B[t + 1]![j]! + beta[t + 1]![j]! - logLik,
              );
              transNum[i]![j]! += xi;
              transDen[i]! += xi;
            }
          }
        }

        // Mean / variance sufficient statistics.
        for (let t = 0; t < T; t++) {
          const x = seq[t]!;
          for (let s = 0; s < N; s++) {
            const g = gamma[t]![s]!;
            gammaSum[s]! += g;
            const mn = meanNum[s]!;
            const vn = varNum[s]!;
            for (let d = 0; d < D; d++) {
              mn[d]! += g * x[d]!;
              vn[d]! += g * x[d]! * x[d]!;
            }
          }
        }
      }

      lastLogLik = totalLogLik / seqs.length;

      // ── M-step: write back updated parameters ──────────────────────────────
      let startTot = 0;
      for (let s = 0; s < N; s++) startTot += startAcc[s]!;
      if (startTot > 0) {
        for (let s = 0; s < N; s++) {
          this.startLog[s] = Math.log(Math.max(startAcc[s]! / startTot, MIN_PROB));
        }
      }

      for (let i = 0; i < N; i++) {
        if (transDen[i]! > 0) {
          for (let j = 0; j < N; j++) {
            this.transLog[i]![j] = Math.log(Math.max(transNum[i]![j]! / transDen[i]!, MIN_PROB));
          }
        }
      }

      for (let s = 0; s < N; s++) {
        const denom = gammaSum[s]!;
        if (denom <= 0) continue;
        const mean = this.means[s]!;
        const vs = this.vars[s]!;
        const mn = meanNum[s]!;
        const vn = varNum[s]!;
        for (let d = 0; d < D; d++) {
          const mu = mn[d]! / denom;
          mean[d] = mu;
          vs[d] = Math.max(vn[d]! / denom - mu * mu, MIN_VAR);
        }
      }
      this.recomputeNorms();
    }

    return lastLogLik;
  }

  /** Serialise back to the on-disk JSON shape (diagonal vectors for covars). */
  toParams(): HmmParams {
    return {
      startprob: Array.from(this.startLog, Math.exp),
      transmat: this.transLog.map((row) => Array.from(row, Math.exp)),
      means: this.means.map((m) => Array.from(m)),
      covars: this.vars.map((v) => Array.from(v)),
    };
  }
}
