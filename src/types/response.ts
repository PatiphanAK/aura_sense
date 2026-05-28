/** One sample from the sleep-quality endpoint, e.g.
 *  `curl http://192.168.0.88:1323/yum1?window_minutes=10`
 *  → `{"period":1779967849,"value":29.5}`
 *  yum3 returns a pre-formatted clock string instead:
 *  → `{"period":1779952035,"value":"16:06"}` */
export interface SleepQualityResponse {
  /** Sample timestamp in epoch seconds. */
  period: number;
  /** Numeric score (yum1/yum2) or pre-formatted "HH:MM" string (yum3). */
  value: number | string;
}
