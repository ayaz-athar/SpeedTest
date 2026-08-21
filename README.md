# SPEEDTEST_OS // Cyberpunk Internet Speed Test

A lightweight, zero-framework internet speed test web application styled with a dark retro-futuristic terminal & gold cyberpunk aesthetic. Measures real-time **Ping (latency)**, **Download speed**, and **Upload speed** using native browser APIs and a minimal Node.js/Express streaming backend.

---

## ✨ Features

- **Cyberpunk Terminal Aesthetic**: Dark near-black background (`#0a0a0a`), glowing gold accents (`#c9a96e`), CRT scanlines, and monospace fonts (`JetBrains Mono` / `Space Mono`).
- **Interactive SVG Speedometer**: 180-degree semi-circle gauge with smooth needle rotations and glowing linear gradients.
- **Glitch Text Animations**: Terminal-like digital readout fluctuations during live speed calculations.
- **Vanilla Tech Stack**: Pure HTML5, CSS3, and JavaScript — no frontend build tools, frameworks, or dependencies.
- **Streams API Download Test**: Reads 25MB of streamed binary chunks in real time using `response.body.getReader()`.
- **XHR Upload Test**: Tracks 10MB chunked payload upload progress via `xhr.upload.onprogress`.
- **Resilient Error & Timeout Handling**: Abort controllers and request timeouts prevent infinite hanging when the backend is unreachable.
- **Persistent History**: Keeps track of the last 10 speed test runs in `localStorage` with a timestamp and one-click clear option.
- **Fully Responsive**: Adapts seamlessly to smartphones, tablets, and desktop displays.

---

## 📁 Project Structure

```text
speedtest-app/
├── index.html        # Main frontend UI and SVG gauge layout
├── style.css         # Cyberpunk theme, animations, and responsive styles
├── script.js         # Test runners, gauge math, and local history management
├── README.md         # Documentation and deployment instructions
└── server/
    ├── index.js      # Express backend with /ping, /download-test, /upload-test
    └── package.json  # Backend dependencies (express, cors)
```

---

## 🚀 Running Locally

### 1. Start the Backend Server

```bash
# Navigate to the server folder
cd server

# Install dependencies
npm install

# Start the Express server (runs on port 3001)
npm start
```

Verify backend health by opening `http://localhost:3001` in your browser. You should see `"Speed test server running"`.

### 2. Run the Frontend

You can open `index.html` directly in your browser:
- **Option A**: Double click `index.html` to open it in Chrome / Firefox / Edge.
- **Option B (Recommended)**: Use a lightweight local server:
  ```bash
  # From the speedtest-app root directory
  npx serve .
  ```
- Click **`> RUN TEST`** to execute the benchmark suite.

---

## 🌐 Production Deployment

### 1. Deploy Backend (Render / Railway)

#### Option A: Render
1. Create a new **Web Service** on [Render](https://render.com/).
2. Connect your Git repository.
3. Configure the service settings:
   - **Root Directory**: `server`
   - **Environment**: `Node`
   - **Build Command**: `npm install`
   - **Start Command**: `node index.js`
4. Render automatically sets `PORT`. Once deployed, copy your backend service URL (e.g. `https://speedtest-backend.onrender.com`).

#### Option B: Railway
1. Create a new project on [Railway](https://railway.app/).
2. Deploy from your GitHub repository.
3. Set the **Root Directory** to `/server` in service settings.
4. Railway will automatically install dependencies and start `node index.js`. Copy your generated Railway URL.

---

### 2. Connect Frontend to Production Backend

Before deploying your frontend, configure it to point to your live backend server URL:

In `index.html`, add this script tag right before `<script src="script.js"></script>`:

```html
<script>
  window.SPEEDTEST_API_URL = "https://your-backend-service.onrender.com";
</script>
<script src="script.js"></script>
```

---

### 3. Deploy Frontend (Vercel / Netlify / GitHub Pages)

#### Option A: Vercel
1. Import your project into [Vercel](https://vercel.com/).
2. Set **Framework Preset** to `Other` / `Static Site`.
3. Root directory: `./` (or leave default).
4. Click **Deploy**.

#### Option B: Netlify
1. Go to [Netlify](https://app.netlify.com/).
2. Drag and drop the `speedtest-app` folder directly into the Netlify dashboard, or connect via Git.
3. Publish directory: `.`
4. Click **Deploy Site**.

---

## ⚙️ API Endpoints Reference

| Method | Endpoint | Description | Response |
|---|---|---|---|
| `GET` | `/` | Health check endpoint | Plain text status message |
| `GET` | `/ping` | Measures round-trip latency | `200 OK` (empty body) |
| `GET` | `/download-test` | Streams 25MB random binary data | `application/octet-stream` chunked stream |
| `POST` | `/upload-test` | Consumes up to 50MB uploaded binary data | `200 OK` |
