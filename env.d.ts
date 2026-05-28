/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  /** MQTT broker WebSocket URL for per-second snoring verdicts (ws:// or wss://). */
  readonly VITE_MQTT_URL?: string;
  /** MQTT topic the per-second snoring verdicts are published on. */
  readonly VITE_MQTT_TOPIC?: string;
  /** MQTT broker username (required by HiveMQ Cloud). */
  readonly VITE_MQTT_USERNAME?: string;
  /** MQTT broker password (required by HiveMQ Cloud). */
  readonly VITE_MQTT_PASSWORD?: string;
  /**
   * Base path the app uses for the VictoriaMetrics HTTP API. Defaults to "/vm",
   * which the Vite dev server proxies to VITE_METRICS_TARGET to avoid CORS.
   */
  readonly VITE_METRICS_BASE?: string;
  /** VictoriaMetrics origin the "/vm" dev proxy forwards to. */
  readonly VITE_METRICS_TARGET?: string;
  /**
   * Open-Meteo forecast API origin. Defaults to "https://api.open-meteo.com/v1";
   * override to point at a self-hosted instance.
   */
  readonly VITE_WEATHER_BASE?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
