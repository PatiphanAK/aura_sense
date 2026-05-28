/**
 * Online linear regression by stochastic gradient descent — the browser
 * counterpart of sklearn's `SGDRegressor` with squared loss, used as a true
 * continuous regressor (no binning) for sensor delay prediction.
 *
 * Two things matter for this app:
 *   1. `predict()` — w·x + b in standardised space, then unscaled to real units.
 *   2. `partialFit()` — one SGD step per (x, y) pair so the model adapts as new
 *      sensor observations arrive overnight, without ever seeing the whole set.
 *
 * Standardisation is done online with Welford's running mean/variance for each
 * feature and the target. We hold weight updates back during a short warm-up so
 * the standardiser is meaningful before SGD starts to bake in scales that would
 * otherwise drift wildly from one early sample to the next.
 */

const EPS = 1e-8;

export interface SgdParams {
  nFeatures: number;
  /** Base learning rate for the standardised update. Default 0.01. */
  lr?: number;
  /** L2 regularisation strength applied to weights (not bias). Default 1e-4. */
  l2?: number;
  /**
   * Number of warm-up samples observed before SGD updates begin. During warm-up
   * only the running standardiser is updated; weights stay at zero so they are
   * never trained against an unstable mean/std. Default 20 (matches the
   * notebook's warm-start window).
   */
  warmupSize?: number;
}

export interface SgdJSON {
  nFeatures: number;
  lr: number;
  l2: number;
  warmupSize: number;
  weights: number[];
  bias: number;
  nUpdates: number;
  nSeen: number;
  meanX: number[];
  m2X: number[];
  meanY: number;
  m2Y: number;
}

export class SGDRegressor {
  readonly nFeatures: number;
  readonly lr: number;
  readonly l2: number;
  readonly warmupSize: number;

  weights: Float64Array;
  bias: number;

  /** Count of completed SGD updates (excludes warm-up). */
  nUpdates: number;
  /** Count of samples observed by the standardiser (includes warm-up). */
  nSeen: number;

  // Welford running stats for per-feature standardisation.
  private meanX: Float64Array;
  private m2X: Float64Array;
  // Welford running stats for the target — standardising y stabilises SGD when
  // y is in seconds (large magnitude) while features are in mixed units.
  private meanY: number;
  private m2Y: number;

  constructor(p: SgdParams) {
    this.nFeatures = p.nFeatures;
    this.lr = p.lr ?? 0.01;
    this.l2 = p.l2 ?? 1e-4;
    this.warmupSize = p.warmupSize ?? 20;

    this.weights = new Float64Array(this.nFeatures);
    this.bias = 0;
    this.nUpdates = 0;
    this.nSeen = 0;

    this.meanX = new Float64Array(this.nFeatures);
    this.m2X = new Float64Array(this.nFeatures);
    this.meanY = 0;
    this.m2Y = 0;
  }

  private stdX(i: number): number {
    // Population std — n is small early and the +EPS floor prevents blow-up
    // when a feature is constant across the observed window.
    return Math.sqrt(this.m2X[i]! / Math.max(this.nSeen, 1)) + EPS;
  }

  private stdY(): number {
    return Math.sqrt(this.m2Y / Math.max(this.nSeen, 1)) + EPS;
  }

  /**
   * Predict y for a feature row in real units. Before any sample is seen we
   * return 0 (the learned bias); during warm-up the weights are still zero so
   * predictions are just the running mean of y, which is the right minimum-risk
   * baseline under squared loss.
   */
  predict(x: ArrayLike<number>): number {
    if (x.length !== this.nFeatures) {
      throw new Error(`SGDRegressor.predict: expected ${this.nFeatures} features, got ${x.length}`);
    }
    if (this.nSeen === 0) return 0;

    let acc = this.bias;
    for (let i = 0; i < this.nFeatures; i++) {
      const xs = (x[i]! - this.meanX[i]!) / this.stdX(i);
      acc += this.weights[i]! * xs;
    }
    return acc * this.stdY() + this.meanY;
  }

  /**
   * One online SGD step on a single (x, y) sample. Updates the running
   * standardiser first so the gradient is computed against the same stats the
   * matching `predict()` call would use. Returns the standardised residual
   * (pred_std − y_std) so callers can monitor training without recomputing.
   */
  partialFit(x: ArrayLike<number>, y: number): number {
    if (x.length !== this.nFeatures) {
      throw new Error(`SGDRegressor.partialFit: expected ${this.nFeatures} features, got ${x.length}`);
    }

    // ── Welford update for X and y ─────────────────────────────────────────
    this.nSeen += 1;
    const n = this.nSeen;
    for (let i = 0; i < this.nFeatures; i++) {
      const xv = x[i]!;
      const delta = xv - this.meanX[i]!;
      this.meanX[i]! += delta / n;
      const delta2 = xv - this.meanX[i]!;
      this.m2X[i]! += delta * delta2;
    }
    {
      const delta = y - this.meanY;
      this.meanY += delta / n;
      const delta2 = y - this.meanY;
      this.m2Y += delta * delta2;
    }

    // Warm-up: stats only, no weight update. Returning 0 keeps the contract
    // of "standardised residual" honest — there's nothing trained yet.
    if (this.nSeen <= this.warmupSize) return 0;

    // ── SGD step in standardised space ─────────────────────────────────────
    const sy = this.stdY();
    const yStd = (y - this.meanY) / sy;

    // Forward pass in standardised space.
    let predStd = this.bias;
    const xsArr = new Float64Array(this.nFeatures);
    for (let i = 0; i < this.nFeatures; i++) {
      const xs = (x[i]! - this.meanX[i]!) / this.stdX(i);
      xsArr[i] = xs;
      predStd += this.weights[i]! * xs;
    }

    const err = predStd - yStd;

    // dL/dw_i = err * x_std_i  (+ l2 * w_i)
    // dL/db   = err
    for (let i = 0; i < this.nFeatures; i++) {
      this.weights[i]! -= this.lr * (err * xsArr[i]! + this.l2 * this.weights[i]!);
    }
    this.bias -= this.lr * err;
    this.nUpdates += 1;

    return err;
  }

  /** Reset learned parameters and stats. Keeps hyperparameters intact. */
  reset(): void {
    this.weights.fill(0);
    this.bias = 0;
    this.nUpdates = 0;
    this.nSeen = 0;
    this.meanX.fill(0);
    this.m2X.fill(0);
    this.meanY = 0;
    this.m2Y = 0;
  }

  toJSON(): SgdJSON {
    return {
      nFeatures: this.nFeatures,
      lr: this.lr,
      l2: this.l2,
      warmupSize: this.warmupSize,
      weights: Array.from(this.weights),
      bias: this.bias,
      nUpdates: this.nUpdates,
      nSeen: this.nSeen,
      meanX: Array.from(this.meanX),
      m2X: Array.from(this.m2X),
      meanY: this.meanY,
      m2Y: this.m2Y,
    };
  }

  static fromJSON(j: SgdJSON): SGDRegressor {
    const m = new SGDRegressor({
      nFeatures: j.nFeatures,
      lr: j.lr,
      l2: j.l2,
      warmupSize: j.warmupSize,
    });
    m.weights = Float64Array.from(j.weights);
    m.bias = j.bias;
    m.nUpdates = j.nUpdates;
    m.nSeen = j.nSeen;
    m.meanX = Float64Array.from(j.meanX);
    m.m2X = Float64Array.from(j.m2X);
    m.meanY = j.meanY;
    m.m2Y = j.m2Y;
    return m;
  }
}
