# Pulse — Internet Speed Test

Pulse measures connection speed in the browser using HTML, CSS, and vanilla JavaScript, with an optional Node.js / Express local testing node. The dashboard combines a violet signal landscape, a live speedometer, and color-coded download, upload, ping, and jitter readings.

---

## Features

- **Precision 270-Degree SVG Speedometer**: Non-linear calibrated dial (`0` to `1000 Mbps`), animated major/minor calibration ticks, active arc illumination, and a 60fps spring-damped needle driven via `requestAnimationFrame` (respects `prefers-reduced-motion`).
- **Genuine Real-Time Measurement Engine**:
  - **Latency, Jitter & Probe Loss**: 9 sequential cache-busted probes (1 warm-up + 8 measured) computing average/min/max RTT, RFC-1889 inter-probe jitter, and HTTP probe loss ratio.
  - **Streams API Download**: Uses `response.body.getReader()` in **Multi-Stream** or **Single-Stream** mode with sliding-window live speed estimation and steady-state warm-up exclusion for final sustained speed.
  - **Adaptive Multi-Chunk Upload**: Calibrates payload size (`256 KB`–`3 MB`) from an initial probe and measures server-acknowledged throughput, avoiding browser/OS TCP send-buffer spikes.
  - **Cancellation Support**: Master `AbortController` stops all in-flight transfers cleanly mid-test.
- **Live Speed Visualization**: Responsive High-DPI `<canvas>` throughput chart tracking real download & upload samples over elapsed time with hover inspection tooltips.
- **Benchmark Report Dashboard**: Displays connection quality classification (`Excellent` through `Needs Improvement`) using user-configurable thresholds, indicative readiness ratings (`4K Streaming`, `Online Gaming`, `Video Conferencing`, `General Browsing`, `Large Downloads`), plus **Copy Results**, **Share Results**, and **Download JSON Report** actions.
- **Dual Server Nodes & Verification**:
  - **Cloudflare Edge** (`speed.cloudflare.com`)
  - **Local Node (Port 3001)** (`localhost:3001`)
  Includes on-demand node reachability checks and clear offline recovery prompts.
- **Privacy-First Connection Details**: Displays browser, OS, detectable network type (`navigator.connection`), active server, and optional Public IP / Edge PoP lookup (hidden by default, never stored in `localStorage`).
- **Persistent Test History**: Stores runs locally in `localStorage` with limit selection (`10` / `20` / `30`), `Newest` / `Oldest` sorting, 2-run side-by-side comparison deltas, a compact historical trend chart, and inline clear confirmation.

---

## Project Structure

```text
speedtest-app/
├── index.html        # Semantic layout, navigation, gauge SVG, & modals
├── style.css         # Dashboard styles & responsive layouts
├── landscape.js     # Canvas signal landscape
├── pulse.svg        # App icon
├── script.js         # Benchmark engine, gauge physics, charts, diagnostics, & history
├── README.md         # Project documentation
└── server/
    ├── index.js      # Express backend (/ping, /download-test, /upload-test)
    └── package.json  # Backend dependencies (express, cors)
```

---

## Running Locally

### 1. Optional Local Express Backend (Port 3001)

```bash
cd server
npm install
npm start
```

Verify the backend by visiting `http://localhost:3001` (`"Speed test server running"`).

### 2. Launch Frontend

Serve the project directory with any static server:

```bash
npx serve .
```

Open the displayed `localhost` URL in your browser and click **Start Test**.

---

## Backend API Reference

| Method | Endpoint | Description | Notes |
|---|---|---|---|
| `GET` | `/` | Health check | Returns `"Speed test server running"` |
| `GET` / `HEAD` | `/ping` | Latency probe endpoint | `200 OK`, `Cache-Control: no-store` |
| `GET` | `/download-test` | Streams random binary payload | Defaults to `25 MB`; supports `?bytes=` (`64 KB`–`100 MB`) |
| `POST` | `/upload-test` | Consumes uploaded payload up to `50 MB` | `200 OK` |

---

## Author

**Ayaz Athar**

- GitHub: [@ayaz-athar](https://github.com/ayaz-athar)
- LinkedIn: [in/ayazathar](https://linkedin.com/in/ayazathar)
- Instagram: [@_ayazathar](https://instagram.com/_ayazathar)
- Email: [ayaz.athar.44@gmail.com](mailto:ayaz.athar.44@gmail.com)

---

## License

Open source under the [MIT License](LICENSE).
