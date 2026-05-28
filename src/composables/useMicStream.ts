import { ref, computed, onUnmounted } from "vue";
import mqtt, { type MqttClient } from "mqtt";
import { SnoringClassifier, type Prediction } from "@/ml/snoringClassifier";
import { SR } from "@/ml/mfcc";

/**
 * Microphone streamer with on-device snoring detection.
 *
 * Opens the mic, pulls raw PCM through an AudioWorklet, resamples to 16 kHz, and
 * once per second:
 *   1. classifies the window with the Gaussian-HMM snoring model (see `src/ml/`);
 *   2. retrains the model online from the result (incremental Baum-Welch);
 *   3. publishes a per-second snore verdict to topic `tp/snore_report` as JSON
 *      `{"timestamp": <unix-sec>, "value": <snore_prob 0..1000>}`;
 *   4. publishes the mean decibel level for the same window to topic
 *      `tp/avg_db` as JSON `{"timestamp": <unix-sec>, "value": <db>}`
 *      (uncalibrated dB SPL approximation).
 *
 * Audio never leaves the device — only the verdict + dB level do. The model
 * self-updates across sessions (persisted to localStorage) and from confident
 * detections.
 *
 * Why an AudioWorklet over MediaRecorder: the model needs raw float PCM, not
 * compressed Opus/WebM. The worklet hands us untouched samples off the main
 * thread; we only do the (cheap, ~1/sec) feature + HMM work back here.
 *
 * Transport is MQTT over WebSocket (the only MQTT a browser can speak), so the
 * broker URL must be a `ws://` / `wss://` endpoint.
 */

/** MQTT broker WebSocket URL the per-second verdicts are published to. */
const MQTT_URL =
  import.meta.env.VITE_MQTT_URL ??
  "wss://1507d047f24a44fabd294823d57f80f7.s1.eu.hivemq.cloud:8884/mqtt";
/** Topic the per-second snore verdicts are published on. */
const MQTT_TOPIC = import.meta.env.VITE_MQTT_TOPIC ?? "tp/snore_report";
/** Topic for the per-second mean-decibel level (uncalibrated dB SPL approx). */
const AVG_DB_TOPIC = "tp/avg_db";
/** Broker credentials; HiveMQ Cloud rejects anonymous connections. */
const MQTT_USERNAME = import.meta.env.VITE_MQTT_USERNAME;
const MQTT_PASSWORD = import.meta.env.VITE_MQTT_PASSWORD;

/** Inference window length in seconds. */
const WINDOW_SEC = 1;
const WINDOW_SAMPLES = SR * WINDOW_SEC;

/**
 * dBFS → dB SPL offset. The mic is uncalibrated, so this is a constant nudge to
 * land typical room sounds in the familiar SPL band (~30 quiet, ~60 talking)
 * instead of negative dBFS numbers users wouldn't recognise.
 */
const DB_SPL_OFFSET = 94;
/** Max samples kept in the rolling UI sparkline (5 min at 1 Hz). */
const DB_SERIES_MAX = 300;

/** One per-second verdict published to the backend. */
export interface SnoreReport {
  /** Unix time (seconds) marking the start of the analysed second. */
  timestamp: number;
  /** Model confidence that this sound is snoring, 0..1000 (100 = unlikely, 900 = very likely). */
  value: number;
}

/** AudioWorklet processor source, loaded via a Blob URL so there's no extra asset to ship. */
const WORKLET_SRC = `
class PCMWorklet extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(1600); // ~100 ms at the context rate
    this._n = 0;
  }
  process(inputs) {
    const ch = inputs[0] && inputs[0][0];
    if (ch) {
      for (let i = 0; i < ch.length; i++) {
        this._buf[this._n++] = ch[i];
        if (this._n === this._buf.length) {
          this.port.postMessage(this._buf.slice(0));
          this._n = 0;
        }
      }
    }
    return true;
  }
}
registerProcessor('pcm-worklet', PCMWorklet);
`;

export function useMicStream() {
  const recording = ref(false);
  const error = ref<string | null>(null);
  /** Rough input level 0..1, for the "listening" indicator. */
  const level = ref(0);

  // ── Detection state (reactive) ─────────────────────────────────────────────
  /** True while the most recent second was classified as snoring. */
  const isSnoring = ref(false);
  /** Snoring probability of the latest window, 0..1. */
  const snoreProbability = ref(0);
  /** Likelihood margin of the latest window (higher = more certain). */
  const confidence = ref(0);
  /** Count of snoring windows detected this session. */
  const snoreCount = ref(0);
  /** True once the model has adapted itself beyond the shipped weights. */
  const adapted = ref(false);

  /** Smoothed snoring ratio over the recent past, nice for a calm UI. */
  const snoreRatio = ref(0);

  /** Most recent per-second mean decibel reading (approx dB SPL, uncalibrated). */
  const avgDb = ref(0);
  /** Rolling history of dB samples for the live sparkline (capped, oldest first). */
  const dbSeries = ref<number[]>([]);

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let workletNode: AudioWorkletNode | null = null;
  let sink: GainNode | null = null;
  let rafId = 0;

  let classifier: SnoringClassifier | null = null;
  /** Accumulates 16 kHz samples until we have a full window. */
  let acc = new Float32Array(0);
  /** Source sample rate (context rate), for resampling to 16 kHz. */
  let srcRate = SR;
  /** Last analysed window, kept so the UI can label it as user feedback. */
  let lastWindow: Float32Array | null = null;
  /** MQTT client publishing the per-second verdicts; null when not recording. */
  let mqttClient: MqttClient | null = null;
  /** Unix second marking the start of recording, + index of the current window. */
  let recordStartSec = 0;
  let windowIndex = 0;

  function pollLevel() {
    if (!analyser) return;
    const buf = new Uint8Array(analyser.frequencyBinCount);
    analyser.getByteTimeDomainData(buf);
    let peak = 0;
    for (const v of buf) peak = Math.max(peak, Math.abs(v - 128));
    level.value = peak / 128;
    rafId = requestAnimationFrame(pollLevel);
  }

  /** Linear resample from `srcRate` to 16 kHz. No-op when rates already match. */
  function toTargetRate(chunk: Float32Array): Float32Array {
    if (srcRate === SR) return chunk;
    const ratio = SR / srcRate;
    const outLen = Math.floor(chunk.length * ratio);
    const out = new Float32Array(outLen);
    for (let i = 0; i < outLen; i++) {
      const pos = i / ratio;
      const j = Math.floor(pos);
      const frac = pos - j;
      const a = chunk[j] ?? 0;
      const b = chunk[j + 1] ?? a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  /** Publish one per-second verdict to the broker as JSON (fire-and-forget). */
  function sendReport(report: SnoreReport) {
    const client = mqttClient;
    if (!client?.connected) return; // dropped silently if the broker is unreachable
    client.publish(MQTT_TOPIC, JSON.stringify(report), { qos: 0 }, (err) => {
      if (err) error.value = err.message;
    });
  }

  /** Publish one per-second mean-dB sample as `{timestamp, value}` JSON (fire-and-forget). */
  function sendAvgDb(ts: number, db: number) {
    const client = mqttClient;
    if (!client?.connected) return;
    const payload = JSON.stringify({ timestamp: ts, value: db });
    client.publish(AVG_DB_TOPIC, payload, { qos: 0 }, (err) => {
      if (err) error.value = err.message;
    });
  }

  /**
   * RMS → dB for one analysis window. The result is offset to land in the
   * familiar SPL band (silence ~30, talking ~60); since the mic is
   * uncalibrated, treat the absolute value as a rough indicator and the
   * relative shape across the night as the actual signal.
   */
  function windowDb(window: Float32Array): number {
    let sumSq = 0;
    for (let i = 0; i < window.length; i++) sumSq += window[i]! * window[i]!;
    const rms = Math.sqrt(sumSq / window.length);
    if (rms <= 0) return 0;
    const db = 20 * Math.log10(rms) + DB_SPL_OFFSET;
    return Math.max(0, Number(db.toFixed(2)));
  }

  function append(chunk: Float32Array) {
    const resampled = toTargetRate(chunk);
    const merged = new Float32Array(acc.length + resampled.length);
    merged.set(acc);
    merged.set(resampled, acc.length);
    acc = merged;

    // Drain complete, non-overlapping windows.
    while (acc.length >= WINDOW_SAMPLES) {
      const window = acc.slice(0, WINDOW_SAMPLES);
      acc = acc.slice(WINDOW_SAMPLES);
      analyseWindow(window);
    }
  }

  function analyseWindow(window: Float32Array) {
    if (!classifier) return;
    lastWindow = window;
    let pred: Prediction | null = null;
    try {
      // observe() classifies and, when confident, self-trains online.
      pred = classifier.observe(window);
    } catch (err) {
      error.value = err instanceof Error ? err.message : "วิเคราะห์เสียงไม่สำเร็จ";
      return;
    }
    if (!pred) return;

    isSnoring.value = pred.isSnoring;
    snoreProbability.value = pred.probability;
    confidence.value = pred.margin;
    adapted.value = classifier.adapted;
    if (pred.isSnoring) snoreCount.value++;
    // Exponential moving average for a steadier indicator.
    snoreRatio.value = snoreRatio.value * 0.8 + (pred.isSnoring ? 1 : 0) * 0.2;

    // Emit this second's verdict to the backend. The timestamp marks the start
    // of the analysed second (derived from the window index, not wall clock at
    // analysis time, so it stays exact even if a window is processed late).
    const ts = recordStartSec + windowIndex * WINDOW_SEC;
    const report: SnoreReport = {
      timestamp: ts,
      // Scaled to 0..1000 so small probabilities stay visible after rounding.
      value: Number((pred.confidence * 1000).toFixed(2)),
    };
    windowIndex++;
    sendReport(report);

    // Mean decibel level over this same analysis window — published on a
    // separate topic so consumers can subscribe to it independently of the
    // snore stream, and rendered live in the SleepView sparkline.
    const db = windowDb(window);
    avgDb.value = db;
    const buf = dbSeries.value;
    buf.push(db);
    if (buf.length > DB_SERIES_MAX) buf.shift();
    sendAvgDb(ts, db);
  }

  async function start() {
    error.value = null;
    acc = new Float32Array(0);
    snoreCount.value = 0;
    isSnoring.value = false;
    snoreProbability.value = 0;
    snoreRatio.value = 0;
    avgDb.value = 0;
    dbSeries.value = [];
    windowIndex = 0;
    recordStartSec = Math.floor(Date.now() / 1000);

    try {
      classifier ??= new SnoringClassifier();
      adapted.value = classifier.adapted;

      // Connect to the broker up front; reports published before it's ready are
      // dropped (see sendReport). reconnectPeriod keeps a flaky link self-healing.
      mqttClient = mqtt.connect(MQTT_URL, {
        reconnectPeriod: 2000,
        username: MQTT_USERNAME,
        password: MQTT_PASSWORD,
      });
      mqttClient.on("error", (err) => {
        error.value = err instanceof Error ? err.message : "เชื่อมต่อ MQTT ไม่สำเร็จ";
      });

      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          "ไมโครโฟนใช้งานได้เฉพาะบน HTTPS หรือ localhost — เปิดผ่าน https:// แล้วลองอีกครั้ง",
        );
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });

      // Ask for a 16 kHz context so the worklet hands us model-rate audio
      // directly; we still resample defensively if the browser declines.
      try {
        audioCtx = new AudioContext({ sampleRate: SR });
      } catch {
        audioCtx = new AudioContext();
      }
      srcRate = audioCtx.sampleRate;

      const blobUrl = URL.createObjectURL(
        new Blob([WORKLET_SRC], { type: "application/javascript" }),
      );
      await audioCtx.audioWorklet.addModule(blobUrl);
      URL.revokeObjectURL(blobUrl);

      const source = audioCtx.createMediaStreamSource(stream);

      // Level meter branch.
      analyser = audioCtx.createAnalyser();
      source.connect(analyser);
      pollLevel();

      // PCM capture branch: source → worklet → muted sink (keeps the node pulled
      // without echoing the mic to the speakers).
      workletNode = new AudioWorkletNode(audioCtx, "pcm-worklet");
      workletNode.port.onmessage = (e) => append(e.data as Float32Array);
      sink = audioCtx.createGain();
      sink.gain.value = 0;
      source.connect(workletNode);
      workletNode.connect(sink);
      sink.connect(audioCtx.destination);

      recording.value = true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : "ไม่สามารถเปิดไมโครโฟนได้";
      stop();
    }
  }

  function stop() {
    recording.value = false;
    level.value = 0;
    isSnoring.value = false;
    cancelAnimationFrame(rafId);

    // Flush online-learning buffers and persist the adapted model.
    classifier?.persist();

    if (workletNode) {
      workletNode.port.onmessage = null;
      workletNode.disconnect();
    }
    sink?.disconnect();
    analyser?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    mqttClient?.end(true);
    void audioCtx?.close();

    mqttClient = null;
    workletNode = null;
    sink = null;
    analyser = null;
    stream = null;
    audioCtx = null;
    acc = new Float32Array(0);
  }

  /**
   * Supervised correction from the user ("that was / wasn't snoring"). Learns
   * online from the most recent analysed window.
   */
  function correct(snoring: boolean) {
    if (lastWindow && classifier) {
      classifier.label(lastWindow, snoring);
      adapted.value = classifier.adapted;
    }
  }

  /** Forget all on-device learning and revert to the shipped model. */
  function resetModel() {
    classifier?.reset();
    adapted.value = false;
  }

  const snorePercent = computed(() => Math.round(snoreRatio.value * 100));

  onUnmounted(stop);

  return {
    // stream state
    recording,
    error,
    level,
    // detection
    isSnoring,
    snoreProbability,
    snoreRatio,
    snorePercent,
    confidence,
    snoreCount,
    adapted,
    // ambient sound level
    avgDb,
    dbSeries,
    // controls
    start,
    stop,
    correct,
    resetModel,
  };
}
