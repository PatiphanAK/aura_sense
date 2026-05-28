/**
 * Snoring classifier: the two-class Gaussian-HMM model from the training
 * notebook, wrapped for real-time browser use with on-device online learning.
 *
 * Inference: extract a (T, 39) MFCC sequence from ~1 s of mic audio, score it
 * under both class HMMs, and take the higher log-likelihood — class 0 = other,
 * class 1 = snoring. The likelihood margin doubles as a confidence signal.
 *
 * Online ML: the model updates itself two ways, both via incremental
 * Baum-Welch (`GaussianHMM.partialFit`, warm start):
 *   • self-training — high-confidence predictions are buffered as pseudo-labels
 *     and folded back into the matching class HMM;
 *   • supervised correction — `label()` lets the UI feed a ground-truth clip.
 * Updated parameters persist to localStorage, so the model carries learning
 * across sessions and falls back to the shipped weights on a fresh device.
 */

import { GaussianHMM, type HmmParams } from "./hmm";
import { extractSequence, type Frame } from "./mfcc";
import seedModel from "./hmm_snoring_model.json";

interface ModelFile {
  n_components: number;
  n_features: number;
  hmm0: HmmParams;
  hmm1: HmmParams;
}

const STORAGE_KEY = "snoring-hmm-model.v1";

/** Min log-likelihood margin (nats) for a prediction to be a trusted pseudo-label. */
const SELF_TRAIN_MARGIN = 60;
/**
 * Temperature for the snoring-confidence sigmoid, in nats *per frame*. The
 * margin is normalised by sequence length before scaling (see below), so this
 * is independent of window length; a typical confident clip lands near ~0.9 and
 * the value spreads smoothly across 0..1 instead of saturating to 0/1.
 */
const CONFIDENCE_TEMP_PER_FRAME = 1.5;
/** How many buffered clips of a class trigger an online update. */
const UPDATE_BATCH = 8;
/** Cap the per-class replay buffer so memory stays bounded overnight. */
const MAX_BUFFER = 24;

export interface Prediction {
  /** True when class 1 (snoring) outscores class 0. */
  isSnoring: boolean;
  /** Per-class log-likelihoods, [other, snoring]. */
  logLik: [number, number];
  /** Likelihood margin |ll1 − ll0| in nats — higher = more certain. */
  margin: number;
  /** Snoring probability from a softmax over the two log-likelihoods, 0..1. */
  probability: number;
  /**
   * Likelihood this sound is snoring, 0..1 (0.1 = probably not, 0.9 = very
   * likely). A temperature-scaled sigmoid of the margin, so unlike `probability`
   * it spreads smoothly instead of saturating to 0/1.
   */
  confidence: number;
  /** Whether this prediction was confident enough to learn from. */
  confident: boolean;
}

export class SnoringClassifier {
  private hmm0: GaussianHMM;
  private hmm1: GaussianHMM;

  /** Replay buffers of recent sequences per class, for online updates. */
  private buffers: [Frame[][], Frame[][]] = [[], []];
  private dirty = false;

  /** Set true once weights have diverged from the shipped seed. */
  adapted = false;

  constructor(params?: ModelFile) {
    const stored = params ? null : loadStored();
    const model = params ?? stored ?? (seedModel as ModelFile);
    this.adapted = stored !== null;
    this.hmm0 = new GaussianHMM(model.hmm0);
    this.hmm1 = new GaussianHMM(model.hmm1);
  }

  /** Classify ~1 s of raw 16 kHz mono PCM. Returns null if the clip is unusable. */
  classify(pcm: Float32Array): Prediction | null {
    const seq = extractSequence(pcm);
    if (seq.length < 2) return null;
    return this.classifySequence(seq);
  }

  private classifySequence(seq: Frame[]): Prediction {
    const ll0 = this.hmm0.score(seq);
    const ll1 = this.hmm1.score(seq);
    const isSnoring = ll1 > ll0;
    const margin = Math.abs(ll1 - ll0);
    // Numerically stable two-class softmax → P(snoring).
    const max = Math.max(ll0, ll1);
    const probability = Math.exp(ll1 - max) / (Math.exp(ll0 - max) + Math.exp(ll1 - max));
    // Smooth 0..1 snoring likelihood: sigmoid of the *per-frame* signed margin.
    // ll0/ll1 are summed over all frames, so the raw margin grows with window
    // length and saturates the sigmoid; dividing by seq.length keeps it stable.
    const perFrameMargin = (ll1 - ll0) / seq.length;
    const confidence = 1 / (1 + Math.exp(-perFrameMargin / CONFIDENCE_TEMP_PER_FRAME));
    const confident = margin >= SELF_TRAIN_MARGIN && isFinite(margin);
    return { isSnoring, logLik: [ll0, ll1], margin, probability, confidence, confident };
  }

  /**
   * Classify and, when confident, buffer the clip as a pseudo-label for
   * self-training. Convenience wrapper used by the live mic loop.
   */
  observe(pcm: Float32Array): Prediction | null {
    const seq = extractSequence(pcm);
    if (seq.length < 2) return null;
    const pred = this.classifySequence(seq);
    if (pred.confident) this.enqueue(pred.isSnoring ? 1 : 0, seq);
    return pred;
  }

  /**
   * Supervised online correction: learn from a clip with a known label.
   * Use for explicit user feedback ("that was/wasn't snoring").
   */
  label(pcm: Float32Array, isSnoring: boolean): void {
    const seq = extractSequence(pcm);
    if (seq.length < 2) return;
    // Force an update so corrections take effect immediately.
    this.enqueue(isSnoring ? 1 : 0, seq, true);
  }

  private enqueue(klass: 0 | 1, seq: Frame[], force = false): void {
    const buf = this.buffers[klass];
    buf.push(seq);
    if (buf.length > MAX_BUFFER) buf.shift();
    if (force || buf.length >= UPDATE_BATCH) this.runUpdate(klass);
  }

  /** Fold a class's buffered clips into its HMM via incremental Baum-Welch. */
  private runUpdate(klass: 0 | 1): void {
    const buf = this.buffers[klass];
    if (buf.length === 0) return;
    const hmm = klass === 1 ? this.hmm1 : this.hmm0;
    const ll = hmm.partialFit(buf, 3);
    if (isFinite(ll)) {
      this.adapted = true;
      this.dirty = true;
    }
    // Keep a small tail as continuing context; drop the rest.
    this.buffers[klass] = buf.slice(-Math.floor(UPDATE_BATCH / 2));
  }

  /** Flush any pending buffers and persist if the model changed. Call on stop. */
  persist(): void {
    if (this.buffers[0].length) this.runUpdate(0);
    if (this.buffers[1].length) this.runUpdate(1);
    if (!this.dirty) return;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.toModelFile()));
      this.dirty = false;
    } catch {
      // Storage full / unavailable (private mode) — keep running in-memory.
    }
  }

  /** Discard learned weights and revert to the shipped model. */
  reset(): void {
    try {
      localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
    const seed = seedModel as ModelFile;
    this.hmm0 = new GaussianHMM(seed.hmm0);
    this.hmm1 = new GaussianHMM(seed.hmm1);
    this.buffers = [[], []];
    this.adapted = false;
    this.dirty = false;
  }

  private toModelFile(): ModelFile {
    return {
      n_components: this.hmm0.nStates,
      n_features: this.hmm0.nFeatures,
      hmm0: this.hmm0.toParams(),
      hmm1: this.hmm1.toParams(),
    };
  }
}

function loadStored(): ModelFile | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ModelFile;
    if (parsed?.hmm0?.means && parsed?.hmm1?.means) return parsed;
  } catch {
    /* corrupt entry — ignore and use the seed */
  }
  return null;
}
