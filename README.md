# Aura Sense 🌙

**Aura Sense** is a Progressive Web App (PWA) designed for advanced sleep tracking and smart home environment monitoring. It combines real-time sensor data, machine learning for snoring detection, and a rule-based scoring system to provide comprehensive insights into sleep quality.

## 🚀 Key Features

-   **Real-time Sleep Tracking:** Monitor sleep duration, cycles, and movement.
-   **Environmental Monitoring:** Track room temperature, humidity, and light levels via MQTT-connected sensors.
-   **Snoring Detection:** Uses on-device Machine Learning (HMM & MFCC) to identify snoring patterns from microphone input.
-   **Sleep Quality Scoring:** A sophisticated weighted scoring system based on both physical and environmental factors.
-   **Dynamic Dashboard:** Visual representation of sensor data and sleep metrics using interactive charts.
-   **Daylight-Aware Theme:** Automatic UI adjustments based on local sun position.
-   **PWA Support:** Installable on mobile and desktop with offline capabilities and auto-updates.

## 🛠 Tech Stack

-   **Frontend:** [Vue 3](https://vuejs.org/) (Composition API), [TypeScript](https://www.typescriptlang.org/)
-   **Build Tool:** [Vite](https://vitejs.dev/)
-   **Styling:** [Tailwind CSS](https://tailwindcss.com/)
-   **State Management:** [Pinia](https://pinia.vuejs.org/)
-   **Routing:** [Vue Router](https://router.vuejs.org/)
-   **Communication:** [MQTT.js](https://github.com/mqttjs/MQTT.js) for IoT sensor data.
-   **ML / DSP:** Custom implementations of FFT, MFCC, and Hidden Markov Models (HMM).
-   **Storage/Metrics:** Integration with VictoriaMetrics for historical data.

## 📁 Project Structure

```text
src/
├── assets/         # Global styles and assets
├── components/     # Reusable Vue components (Charts, Icons)
├── composables/    # Shared logic (Sleep scoring, Mic stream, Decibel meter)
├── ml/             # Machine Learning models and DSP logic (FFT, HMM, MFCC)
├── services/       # External service integrations (MQTT, Metrics, Weather)
├── stores/         # Pinia state management (Auth, Sleep, Theme, Weather)
├── views/          # Main application pages (Dashboard, Sleep, Sensors, Settings)
└── main.ts         # App entry point and service worker registration
```

## 📊 Sleep Quality Scoring

The app evaluates sleep quality based on 6 key factors:

1.  **Sleep Duration (30%):** Optimal range is 7–9 hours.
2.  **Sleep Cycles (20%):** Estimated 90-minute cycles; optimal is 4–6 cycles.
3.  **Movement (20%):** Measured as movements per hour; lower is better.
4.  **Temperature (10%):** Ideal range is 22–26°C.
5.  **Humidity (10%):** Ideal range is 40–60% RH.
6.  **Light Level (10%):** Ideal is < 5 lux.

The final **Sleep Quality Score** is a weighted average of these sub-scores, providing a clear rating from "Poor" to "Excellent".

## 🤖 Machine Learning

Aura Sense includes a specialized audio processing pipeline:
-   **FFT & MFCC:** For feature extraction from real-time audio.
-   **HMM (Hidden Markov Model):** For classifying snoring sounds.
-   **SGD Regressor:** Used for predicting sunlight delays and other environmental trends.

## ⚙️ Setup & Installation

### Prerequisites
-   [Bun](https://bun.sh/) (Recommended) or Node.js (v20+)

### Installation
1. Clone the repository.
2. Install dependencies:
   ```bash
   bun install
   ```

### Development
Start the development server:
```bash
bun dev
```

### Build
Generate a production-ready build:
```bash
bun run build
```

### Environment Variables
The app uses environment variables for configuration:
-   `VITE_METRICS_TARGET`: URL for the metrics backend (e.g., VictoriaMetrics).

## 📱 PWA Features
Aura Sense is configured as a standalone PWA. It can be installed directly from the browser on supported devices, providing a native-like experience with an app icon on the home screen.

---
*Developed as a demo for Sleep Tracking and Smart Home Integration.*
