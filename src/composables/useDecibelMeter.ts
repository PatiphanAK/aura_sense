import { ref, onUnmounted } from "vue";

/**
 * Lightweight on-device decibel meter for the sensor view. Opens the mic, polls
 * RMS off an AnalyserNode once per second, and converts to an uncalibrated
 * dB SPL approximation. Intentionally does NOT pull in the snore classifier or
 * MQTT publishing — that pipeline lives in useMicStream and is reserved for
 * the sleep session. Use this composable when you just need the level.
 */

/** dBFS → dB SPL nudge so typical room sounds land in the familiar SPL band. */
const DB_SPL_OFFSET = 94;
/** Max samples kept in the rolling sparkline buffer (5 min at 1 Hz). */
const DB_SERIES_MAX = 300;
/** Sample cadence — matches the 1 Hz cadence used by sleep avg_db publishes. */
const SAMPLE_INTERVAL_MS = 1000;

export interface DbPoint {
  /** Sample timestamp in epoch milliseconds (shape compatible with MetricPoint). */
  t: number;
  /** dB value at this sample. */
  v: number;
}

export function useDecibelMeter() {
  const recording = ref(false);
  const error = ref<string | null>(null);
  const db = ref(0);
  const dbSeries = ref<DbPoint[]>([]);

  let stream: MediaStream | null = null;
  let audioCtx: AudioContext | null = null;
  let analyser: AnalyserNode | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let sampleTimer: number | undefined;

  function sample() {
    if (!analyser) return;
    // Allocated per-tick: getFloatTimeDomainData's overload wants a buffer
    // explicitly backed by ArrayBuffer (not ArrayBufferLike), which is hard to
    // express for a stored field. 2 KB once a second is negligible.
    const buf = new Float32Array(analyser.fftSize);
    analyser.getFloatTimeDomainData(buf);
    let sumSq = 0;
    for (let i = 0; i < buf.length; i++) sumSq += buf[i]! * buf[i]!;
    const rms = Math.sqrt(sumSq / buf.length);
    const value = rms > 0 ? Math.max(0, 20 * Math.log10(rms) + DB_SPL_OFFSET) : 0;
    const rounded = Number(value.toFixed(2));
    db.value = rounded;
    const series = dbSeries.value;
    series.push({ t: Date.now(), v: rounded });
    if (series.length > DB_SERIES_MAX) series.shift();
  }

  async function start() {
    if (recording.value) return;
    error.value = null;
    try {
      if (!navigator.mediaDevices?.getUserMedia) {
        throw new Error(
          "ไมโครโฟนใช้งานได้เฉพาะบน HTTPS หรือ localhost — เปิดผ่าน https:// แล้วลองอีกครั้ง",
        );
      }
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      audioCtx = new AudioContext();
      source = audioCtx.createMediaStreamSource(stream);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 2048;
      source.connect(analyser);
      sampleTimer = window.setInterval(sample, SAMPLE_INTERVAL_MS);
      recording.value = true;
    } catch (err) {
      error.value = err instanceof Error ? err.message : "ไม่สามารถเปิดไมโครโฟนได้";
      stop();
    }
  }

  function stop() {
    recording.value = false;
    clearInterval(sampleTimer);
    sampleTimer = undefined;
    source?.disconnect();
    analyser?.disconnect();
    stream?.getTracks().forEach((t) => t.stop());
    void audioCtx?.close();
    source = null;
    analyser = null;
    stream = null;
    audioCtx = null;
  }

  onUnmounted(stop);

  return { recording, error, db, dbSeries, start, stop };
}
