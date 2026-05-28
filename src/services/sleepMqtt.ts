import mqtt, { type MqttClient } from "mqtt";

/**
 * MQTT publishers for the sleep session. Every topic is namespaced under `tp/`
 * and carries the same JSON envelope:
 *
 *     {"timestamp": <unix-sec>, "value": <number>}
 *
 * Topics:
 *
 *   tp/sleep_cycle     — streamed at 1 Hz throughout the session (same cadence
 *                        as tp/snore_report from useMicStream). `value` is the
 *                        AASM-ish stage code: 1=Wake, 2=REM, 3=N1, 4=N2, 5=N3.
 *                        Stage is derived from elapsed time using the same
 *                        ~90 min cycle shape buildCycles() uses post-session,
 *                        so the live stream and the post-session hypnogram
 *                        agree. The code is stable within each 15-min segment
 *                        — the per-second republish is a heartbeat, not a
 *                        resolution boost.
 *
 *   tp/sleep_hr        — streamed at 1 Hz throughout the session as a liveness
 *                        flag. `value` is `1` while tracking, with a single
 *                        final `value: 0` emitted on stop.
 *
 *   tp/sleep_hour      — published once at session end. `value` is total
 *                        tracked sleep duration, in hours.
 *   tp/sleep_movement  — published once at session end. `value` is the
 *                        movement-event count for the session.
 *   tp/sleep_rating    — published when the user submits a 1–5 star rating.
 *
 * All publishes use QoS 1 (at-least-once): the broker ACKs each message and
 * mqtt.js queues + retransmits on disconnect, so the loop can start firing
 * before the broker handshake completes without losing the first samples.
 *
 * Browser MQTT only speaks WebSocket, hence the wss:// broker URL.
 */

const MQTT_URL =
  import.meta.env.VITE_MQTT_URL ??
  "wss://1507d047f24a44fabd294823d57f80f7.s1.eu.hivemq.cloud:8884/mqtt";
const MQTT_USERNAME = import.meta.env.VITE_MQTT_USERNAME;
const MQTT_PASSWORD = import.meta.env.VITE_MQTT_PASSWORD;

/** Live publish cadence — matches snore/report so both streams arrive at 1 Hz. */
const PUBLISH_INTERVAL_SEC = 1;
const SEGMENT_SEC = 15 * 60;
const CYCLE_SEC = 90 * 60;
/** Target cycles per night — controls how fast "deep" tapers across the night. */
const TARGET_CYCLES = 5;

/** AASM-ish stage code. */
export type StageCode = 1 | 2 | 3 | 4 | 5;

/**
 * Stage code at `elapsedSec` into the session. The first 15-min segment is
 * Wake (sleep-onset latency); after that, mirrors buildCycles() in
 * sleepSummary.ts so the live stream and the post-session hypnogram match,
 * but splits "light" into N1 / N2 by position-within-cycle:
 *   - leading light (cyclePos < 0.25)  → N1 (entering the cycle)
 *   - mid-cycle light when not deep    → N2 (sustained light)
 *   - trailing light after REM          → N1 (transitioning back)
 */
export function stageCodeAt(elapsedSec: number): StageCode {
  const segIdx = Math.floor(elapsedSec / SEGMENT_SEC);
  if (segIdx === 0) return 1; // Wake — first 15 min is sleep onset

  const cycleSegIdx = segIdx - 1;
  const cycleIdx = Math.floor((cycleSegIdx * SEGMENT_SEC) / CYCLE_SEC);
  const cyclePos = ((cycleSegIdx * SEGMENT_SEC) % CYCLE_SEC) / CYCLE_SEC;
  const earlyBias = Math.max(0, 1 - cycleIdx / TARGET_CYCLES);

  if (cyclePos < 0.25) return 3; // N1
  if (cyclePos < 0.55) return earlyBias > 0.4 ? 5 : 4; // N3 early, else N2
  if (cyclePos < 0.85) return 2; // REM
  return 3; // trailing N1
}

export interface SleepCycleStreamer {
  /** Stop the periodic publisher and disconnect. Safe to call multiple times. */
  stop(): void;
}

/**
 * Open an MQTT connection and start streaming `sleep_cycle` at 1 Hz: one
 * publish immediately, then one every second until `stop()` is called. The
 * loop starts before the broker handshake completes — mqtt.js queues the
 * QoS-1 publishes and flushes them on connect, so the first seconds of the
 * session are captured even if the broker is slow to ACK.
 */
export function startSleepCycleStream(startedAtMs: number): SleepCycleStreamer {
  const client: MqttClient = mqtt.connect(MQTT_URL, {
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,
    reconnectPeriod: 2000,
    connectTimeout: 10_000,
  });

  let stopped = false;

  const publishNow = () => {
    if (stopped) return;
    const nowMs = Date.now();
    const elapsedSec = Math.max(0, Math.floor((nowMs - startedAtMs) / 1000));
    const code = stageCodeAt(elapsedSec);
    const ts = Math.floor(nowMs / 1000);
    const payload = JSON.stringify({ timestamp: ts, value: code });
    client.publish("tp/sleep_cycle", payload, { qos: 1 });
  };

  // Fire the first publish synchronously so the broker (or the local queue)
  // sees a sample at second zero, then tick every second.
  publishNow();
  const timer = window.setInterval(publishNow, PUBLISH_INTERVAL_SEC * 1000);

  client.on("error", () => {
    // Connection errors are swallowed; QoS 1 retransmits handle transient drops.
  });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      // Graceful close so queued QoS 1 publishes can flush before disconnect.
      client.end();
    },
  };
}

export interface SleepHrStreamer {
  /** Stop the periodic publisher, emit a final `<ts>:0`, and disconnect. */
  stop(): void;
}

/**
 * Stream the session liveness flag on topic `sleep_hr` at 1 Hz: payload
 * `"<unix-sec>:1"` while tracking, with a single final `"<unix-sec>:0"` emitted
 * when `stop()` is called. The loop starts before the broker handshake
 * completes — mqtt.js queues QoS 1 publishes and flushes them on connect, so
 * the first seconds of the session are captured even if the broker is slow.
 */
export function startSleepHrStream(): SleepHrStreamer {
  const client: MqttClient = mqtt.connect(MQTT_URL, {
    username: MQTT_USERNAME,
    password: MQTT_PASSWORD,
    reconnectPeriod: 2000,
    connectTimeout: 10_000,
  });

  let stopped = false;

  const publish = (value: 0 | 1) => {
    const ts = Math.floor(Date.now() / 1000);
    const payload = JSON.stringify({ timestamp: ts, value });
    client.publish("tp/sleep_hr", payload, { qos: 1 });
  };

  publish(1);
  const timer = window.setInterval(() => {
    if (!stopped) publish(1);
  }, PUBLISH_INTERVAL_SEC * 1000);

  client.on("error", () => {
    // Connection errors are swallowed; QoS 1 retransmits handle transient drops.
  });

  return {
    stop() {
      if (stopped) return;
      stopped = true;
      clearInterval(timer);
      publish(0);
      // Graceful close so the queued QoS 1 `:0` sample flushes before disconnect.
      client.end();
    },
  };
}

/**
 * One-shot publish of the user-given 1–5 sleep rating after a session ends.
 * Payload: `{"timestamp": <unix-sec>, "rating": <1..5>}` on topic `sleep_rating`.
 */
export function publishSleepRating(rating: 1 | 2 | 3 | 4 | 5): Promise<void> {
  const ts = Math.floor(Date.now() / 1000);
  const payload = JSON.stringify({ timestamp: ts, value: rating });

  return new Promise((resolve, reject) => {
    const client = mqtt.connect(MQTT_URL, {
      username: MQTT_USERNAME,
      password: MQTT_PASSWORD,
      reconnectPeriod: 0,
      connectTimeout: 10_000,
    });

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      client.end(true, {}, () => (err ? reject(err) : resolve()));
    };

    client.on("error", (err) => finish(err));
    client.on("connect", () => {
      client.publish("tp/sleep_rating", payload, { qos: 1 }, (err) => finish(err ?? undefined));
    });
  });
}

export interface SleepSummaryPayload {
  /** Total tracked sleep duration, in hours. */
  hours: number;
  /** Movement events counted across the session. */
  movement: number;
  /** Unix seconds for the publish timestamp (defaults to now). */
  timestampSec?: number;
}

/**
 * One-shot publish of `tp/sleep_hour` + `tp/sleep_movement` at session end.
 * Opens a short-lived client, pushes both topics, then disconnects.
 */
export function publishSleepSummary(payload: SleepSummaryPayload): Promise<void> {
  const ts = payload.timestampSec ?? Math.floor(Date.now() / 1000);
  const messages: Array<[string, string]> = [
    ["tp/sleep_hour", JSON.stringify({ timestamp: ts, value: payload.hours })],
    ["tp/sleep_movement", JSON.stringify({ timestamp: ts, value: payload.movement })],
  ];

  return new Promise((resolve, reject) => {
    const client = mqtt.connect(MQTT_URL, {
      username: MQTT_USERNAME,
      password: MQTT_PASSWORD,
      reconnectPeriod: 0,
      connectTimeout: 10_000,
    });

    let settled = false;
    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      client.end(true, {}, () => (err ? reject(err) : resolve()));
    };

    client.on("error", (err) => finish(err));

    client.on("connect", () => {
      let remaining = messages.length;
      for (const [topic, body] of messages) {
        // QoS 1: callback fires on PUBACK, so finish() only resolves once the
        // broker has acknowledged both end-of-session payloads.
        client.publish(topic, body, { qos: 0 }, (err) => {
          if (err) return finish(err);
          if (--remaining === 0) finish();
        });
      }
    });
  });
}
