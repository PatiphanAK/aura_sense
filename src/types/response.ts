/** One sample from the sleep-quality endpoint, e.g.
 *  `curl http://192.168.0.88:1323/yum1?window_minutes=10`
 *  → `{"period":1779967849,"value":29.5}` */
export interface SleepQualityResponse {
  /** Sample timestamp in epoch seconds. */
  period: number;
  /** Sleep-quality score for the window ending at `period`. */
  value: number;
}
