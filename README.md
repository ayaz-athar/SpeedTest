# SpeedTest — Precision Network Benchmark

A modern, ultra-clean, and minimal internet speed test web application with high-precision real-time metrics. Measures **Latency (Ping)**, **Download Speed**, and **Upload Speed** using native browser APIs and real-world edge nodes.

Built with a focus on functional minimalism, elegant typography, and calibrated visual feedback inspired by modern design tools.

---

## ✨ Features

- **Minimalist & Clean Finishing**: Deep frosted canvas (`#09090b`), rich palette (`#8B1E2D`, `#E63946`, `#F4D35E`, `#457B9D`), and modern typography (`Plus Jakarta Sans` & `Inter`).
- **270-Degree Circular Speedometer**: Wide-angle sweep gauge with calibrated non-linear scale marks (`0`, `5`, `10`, `50`, `100`, `250`, `500`, `750`, `1000 Mbps`) for dynamic, full-sweep visual needle movement.
- **Dual Target Nodes**:
  - **Cloudflare Edge CDN (Default)**: Benchmarks authentic real-world internet speed against Cloudflare's global edge network.
  - **Local Node (Port 3001)**: Benchmarks against a local Express backend for development and local testing.
- **Sustained Multi-Chunk Upload Engine**: Measures steady-state roundtrip server acknowledgments over a ~4.5s window with warm-up discard, eliminating browser/OS TCP send-buffer burst distortions.
- **Streams API Live Download Test**: Reads 25MB of binary data in chunks using `response.body.getReader()` with real-time speed calculation.
- **Persistent Benchmark History**: Automatically saves the last 10 test runs to `localStorage` with a clean 100% width responsive table and one-click clear action.
- **Zero Framework Overhead**: Built with pure vanilla HTML5, CSS3, and JavaScript — no build tools, bundlers, or heavy external dependencies.
- **Fully Responsive**: Optimized for desktop, tablet, and mobile screens down to 320px width.

---

## 📁 Project Structure

```text
speedtest-app/
├── index.html        # Clean minimal UI layout & SVG speedometer gauge
├── style.css         # Minimalist design system, typography, & responsive rules
├── script.js         # Benchmark engine, gauge calibration, & localStorage history
├── README.md         # Documentation & deployment guide
└── server/
    ├── index.js      # Express backend with /ping, /download-test, & /upload-test
    └── package.json  # Backend package manifest (express, cors)
```

---

## 🚀 Running Locally

### 1. (Optional) Run the Local Backend Node

```bash
# Navigate into the server directory
cd server

# Install dependencies
npm install

# Start the Express server (runs on port 3001)
npm start
```

Verify backend health by opening `http://localhost:3001` in your browser. You should see `"Speed test server running"`.

### 2. Launch the Frontend

You can open `index.html` directly in your browser or run a lightweight local static server:

```bash
# From the speedtest-app root directory
npx serve .
```

Open the displayed localhost URL in your browser and click **Start Test**.

---

## 🌐 Production Deployment

### 1. Deploy Frontend (Vercel / Netlify / GitHub Pages)

#### Option A: Vercel (Recommended)
1. Push the repository to GitHub.
2. Import the project into [Vercel](https://vercel.com/).
3. Set **Framework Preset** to `Other` / `Static Site`.
4. Click **Deploy**.

#### Option B: Netlify
1. Go to [Netlify](https://app.netlify.com/).
2. Drag and drop the `speedtest-app` folder directly into the Netlify dashboard, or connect via Git.
3. Click **Deploy Site**.

---

### 2. (Optional) Deploy Custom Backend to Render / Railway

#### Option A: Render
1. Create a new **Web Service** on [Render](https://render.com/).
2. Connect your Git repository.
3. Configure service settings:
   - **Root Directory**: `server`
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node index.js`
4. Copy your backend service URL (e.g., `https://my-speedtest-backend.onrender.com`).

#### Option B: Railway
1. Create a new project on [Railway](https://railway.app/).
2. Deploy from your GitHub repository.
3. Set **Root Directory** to `/server` in service settings.
4. Copy your generated Railway URL.

---

## ⚙️ Backend API Reference

| Method | Endpoint | Description | Response |
|---|---|---|---|
| `GET` | `/` | Health check endpoint | `"Speed test server running"` |
| `GET` | `/ping` | Fast round-trip latency endpoint | `200 OK` (empty body) |
| `GET` | `/download-test` | Streams 25MB random binary data | `application/octet-stream` chunked stream |
| `POST` | `/upload-test` | Consumes up to 50MB uploaded payload | `200 OK` |

---

## 👨‍💻 Author

**Ayaz Athar**

- **GitHub**: [@ayaz-athar](https://github.com/ayaz-athar)
- **LinkedIn**: [in/ayazathar](https://linkedin.com/in/ayazathar)
- **Instagram**: [@_ayazathar](https://instagram.com/_ayazathar)
- **Email**: [ayaz.athar.44@gmail.com](mailto:ayaz.athar.44@gmail.com)

---

## 📄 License

This project is open source and available under the [MIT License](LICENSE).
