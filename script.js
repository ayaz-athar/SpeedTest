/**
 * SpeedTest — Precision Circular Speedometer
 * Logarithmic 270-Degree Sweep Gauge Engine
 */

// 270-degree arc length (Radius 98: (270/360) * 2 * PI * 98 ≈ 461.8)
const GAUGE_ARC_LENGTH = 461.8;
const HISTORY_KEY = 'speedtest-history';

// Network request timeout defaults (ms)
const TIMEOUT_PING_MS = 10000;
const TIMEOUT_TRANSFER_MS = 30000;

// Non-linear scale mapping matching the exact visual positions on the 270-degree arc:
// Low speeds (0-100 Mbps) occupy the first 50% of the visual space for high precision at common speeds;
// High speeds (100-1000 Mbps) compress toward the end.
const GAUGE_SCALE_POINTS = [
  { val: 0, frac: 0.000 },
  { val: 10, frac: 0.185 },
  { val: 50, frac: 0.352 },
  { val: 100, frac: 0.500 },
  { val: 250, frac: 0.667 },
  { val: 500, frac: 0.796 },
  { val: 750, frac: 0.907 },
  { val: 1000, frac: 1.000 }
];

/**
 * Converts a speed in Mbps to a 0.0 - 1.0 fraction along the 270-degree arc using logarithmic distribution.
 */
function speedToGaugeFraction(speed) {
  const num = Math.max(0, Number(speed) || 0);
  if (num <= 0) return 0;
  if (num >= 1000) return 1;

  for (let i = 0; i < GAUGE_SCALE_POINTS.length - 1; i++) {
    const p1 = GAUGE_SCALE_POINTS[i];
    const p2 = GAUGE_SCALE_POINTS[i + 1];
    if (num >= p1.val && num <= p2.val) {
      const segmentRatio = (num - p1.val) / (p2.val - p1.val);
      return p1.frac + segmentRatio * (p2.frac - p1.frac);
    }
  }
  return 1;
}

// Test Nodes
const TEST_SERVERS = {
  cloudflare: {
    id: 'cloudflare',
    displayName: 'Cloudflare Edge',
    pingUrl: 'https://speed.cloudflare.com/__down?bytes=0',
    downloadUrl: 'https://speed.cloudflare.com/__down?bytes=25000000',
    uploadUrl: 'https://speed.cloudflare.com/__up',
    chunkSize: 1.5 * 1024 * 1024
  },
  local: {
    id: 'local',
    displayName: 'Local Node (3001)',
    pingUrl: 'http://localhost:3001/ping',
    downloadUrl: 'http://localhost:3001/download-test',
    uploadUrl: 'http://localhost:3001/upload-test',
    chunkSize: 2 * 1024 * 1024
  }
};

function getActiveServer() {
  const selectEl = document.getElementById('server-select');
  const selectedKey = selectEl ? selectEl.value : 'cloudflare';
  return TEST_SERVERS[selectedKey] || TEST_SERVERS.cloudflare;
}

/* ==========================================================================
   Theme Mode Management (Light / Dark)
   ========================================================================== */

const THEME_STORAGE_KEY = 'speedtest-theme-mode';

function initThemeMode() {
  const savedTheme = localStorage.getItem(THEME_STORAGE_KEY);
  if (savedTheme) {
    applyThemeMode(savedTheme);
  } else {
    applyThemeMode('light');
  }

  const toggleBtn = document.getElementById('theme-toggle-btn');
  if (toggleBtn) {
    toggleBtn.addEventListener('click', () => {
      const current = document.documentElement.getAttribute('data-theme') || 'light';
      const next = current === 'dark' ? 'light' : 'dark';
      applyThemeMode(next);
    });
  }
}

function applyThemeMode(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem(THEME_STORAGE_KEY, theme);

  const switchBtn = document.getElementById('theme-toggle-btn');
  if (switchBtn) {
    switchBtn.setAttribute('aria-checked', theme === 'dark' ? 'true' : 'false');
  }

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  if (metaTheme) {
    metaTheme.setAttribute('content', theme === 'dark' ? '#0f0f10' : '#F1DEC4');
  }
}

/* ==========================================================================
   UI Helpers: Alerts, Status, & Gauge
   ========================================================================== */

function showError(message) {
  const alertEl = document.getElementById('terminal-alert');
  const alertMsgEl = document.getElementById('alert-message');
  if (alertMsgEl) alertMsgEl.textContent = message;
  if (alertEl) alertEl.classList.remove('hidden');
}

function hideError() {
  const alertEl = document.getElementById('terminal-alert');
  if (alertEl) alertEl.classList.add('hidden');
}

/* ==========================================================================
   Continuous 60FPS Gauge & Number Physics Animation Engine
   ========================================================================== */

let currentGaugeValue = 0;
let targetGaugeValue = 0;
let gaugeAnimFrameId = null;
let currentGaugeType = 'down';

/**
 * Directly renders a single animation frame to DOM elements.
 * @param {number} value - Interpolated speed value in Mbps
 * @param {string} type - 'down' or 'up'
 */
function renderGaugeFrame(value, type) {
  const needle = document.getElementById('gauge-needle');
  const arc = document.getElementById('gauge-progress-arc');
  const speedDisplay = document.getElementById('speed-number');
  const unitIcon = document.getElementById('unit-icon');

  const fraction = speedToGaugeFraction(value);
  const rotationAngle = -135 + (fraction * 270);

  if (needle) {
    needle.setAttribute('transform', `rotate(${rotationAngle.toFixed(2)} 150 140)`);
    needle.style.transform = `rotate(${rotationAngle.toFixed(2)}deg)`;
  }

  if (arc) {
    const offset = GAUGE_ARC_LENGTH * (1 - fraction);
    arc.style.strokeDashoffset = offset.toFixed(2);
  }

  if (speedDisplay) {
    const formatted = value >= 100 ? value.toFixed(1) : value.toFixed(2);
    speedDisplay.textContent = formatted;
  }

  if (unitIcon) {
    unitIcon.textContent = type === 'up' ? '↑' : '↓';
    unitIcon.style.color = type === 'up' ? 'var(--purple)' : 'var(--teal)';
  }
}

/**
 * Updates the speedometer gauge with continuous 60fps spring-eased interpolation.
 * @param {number} targetValue - Destination speed in Mbps
 * @param {string} [type='down'] - 'down' for download (↓) or 'up' for upload (↑)
 * @param {boolean} [immediate=false] - If true, snaps immediately without animation
 */
function updateGauge(targetValue, type = 'down', immediate = false) {
  currentGaugeType = type;
  targetGaugeValue = Math.max(0, Number(targetValue) || 0);

  if (immediate) {
    if (gaugeAnimFrameId) {
      cancelAnimationFrame(gaugeAnimFrameId);
      gaugeAnimFrameId = null;
    }
    currentGaugeValue = targetGaugeValue;
    renderGaugeFrame(currentGaugeValue, currentGaugeType);
    return;
  }

  if (!gaugeAnimFrameId) {
    let lastTime = performance.now();

    function animLoop(now) {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      // Exponential spring easing for silky smooth 60fps glide and settling
      const diff = targetGaugeValue - currentGaugeValue;
      if (Math.abs(diff) < 0.01) {
        currentGaugeValue = targetGaugeValue;
        renderGaugeFrame(currentGaugeValue, currentGaugeType);
        gaugeAnimFrameId = null;
        return;
      }

      currentGaugeValue += diff * (1 - Math.exp(-10.0 * dt));
      renderGaugeFrame(currentGaugeValue, currentGaugeType);
      gaugeAnimFrameId = requestAnimationFrame(animLoop);
    }

    gaugeAnimFrameId = requestAnimationFrame(animLoop);
  }
}

window.updateGauge = updateGauge;

/**
 * Triggers a brief micro-interaction pop on an element when its value locks in.
 */
function triggerLockIn(element) {
  if (!element) return;
  element.classList.remove('lock-in');
  void element.offsetWidth; // Force reflow
  element.classList.add('lock-in');
}

/* ==========================================================================
   Benchmark Logic
   ========================================================================== */

/**
 * Measures round-trip ping latency and calculates network jitter.
 */
async function testPing(server) {
  const times = [];
  const TOTAL_PINGS = 6;

  for (let i = 0; i < TOTAL_PINGS; i++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_PING_MS);
    const start = performance.now();

    try {
      const pingUrl = `${server.pingUrl}${server.pingUrl.includes('?') ? '&' : '?'}t=${Date.now()}_${i}`;
      const res = await fetch(pingUrl, { 
        cache: 'no-store',
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        throw new Error('Ping request timed out.');
      }
      throw new Error(`Ping failed: ${err.message || 'Node unreachable'}`);
    } finally {
      clearTimeout(timer);
    }

    const end = performance.now();
    times.push(end - start);
  }

  // Discard first warmup ping
  const validTimes = times.slice(1);
  const sum = validTimes.reduce((acc, curr) => acc + curr, 0);
  const avgPing = sum / validTimes.length;

  // RFC 1889 Jitter formula (Mean absolute difference between consecutive pings)
  let diffSum = 0;
  for (let i = 0; i < validTimes.length - 1; i++) {
    diffSum += Math.abs(validTimes[i + 1] - validTimes[i]);
  }
  const jitter = validTimes.length > 1 ? (diffSum / (validTimes.length - 1)) : 0.8;

  return {
    ping: avgPing,
    jitter: jitter
  };
}

/**
 * Measures download speed by reading incoming stream.
 */
async function testDownload(server, onProgress) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_TRANSFER_MS);

  let response;
  try {
    const dlUrl = `${server.downloadUrl}${server.downloadUrl.includes('?') ? '&' : '?'}t=${Date.now()}`;
    response = await fetch(dlUrl, { 
      cache: 'no-store',
      signal: controller.signal
    });
  } catch (err) {
    clearTimeout(timer);
    if (err.name === 'AbortError') {
      throw new Error('Download test timed out.');
    }
    throw new Error(`Download failed: ${err.message || 'Cannot reach server'}`);
  }

  if (!response.ok || !response.body) {
    clearTimeout(timer);
    throw new Error(`Download returned HTTP ${response.status}`);
  }

  const reader = response.body.getReader();
  let receivedBytes = 0;
  const startTime = performance.now();

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      receivedBytes += value.length;
      const elapsedSeconds = (performance.now() - startTime) / 1000;

      if (elapsedSeconds > 0) {
        const currentSpeedMbps = (receivedBytes * 8) / (elapsedSeconds * 1_000_000);
        if (typeof onProgress === 'function') {
          onProgress({
            currentSpeedMbps,
            totalBytes: receivedBytes,
            elapsedSeconds
          });
        }
      }
    }
  } catch (streamErr) {
    throw new Error(`Download stream error: ${streamErr.message}`);
  } finally {
    clearTimeout(timer);
  }

  const totalTimeSeconds = Math.max((performance.now() - startTime) / 1000, 0.001);
  return (receivedBytes * 8) / (totalTimeSeconds * 1_000_000);
}

/**
 * Measures sustained upload speed using multi-chunk server-acknowledged requests.
 */
async function testUpload(server, onProgress) {
  const CHUNK_SIZE = server.chunkSize || (1.5 * 1024 * 1024);
  const chunkBuffer = new Uint8Array(64 * 1024);
  if (window.crypto && window.crypto.getRandomValues) {
    window.crypto.getRandomValues(chunkBuffer);
  }
  const chunkBlobs = [];
  let remaining = CHUNK_SIZE;
  while (remaining > 0) {
    const s = Math.min(remaining, chunkBuffer.length);
    chunkBlobs.push(chunkBuffer.subarray(0, s));
    remaining -= s;
  }
  const chunkBlob = new Blob(chunkBlobs, { type: 'application/octet-stream' });

  async function sendChunk() {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    const start = performance.now();
    try {
      const endpoint = `${server.uploadUrl}${server.uploadUrl.includes('?') ? '&' : '?'}t=${Date.now()}_${Math.random()}`;
      const res = await fetch(endpoint, {
        method: 'POST',
        body: chunkBlob,
        cache: 'no-store',
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const duration = (performance.now() - start) / 1000;
      return { bytes: CHUNK_SIZE, duration };
    } catch (err) {
      if (err.name === 'AbortError') {
        throw new Error('Upload chunk timed out');
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // Warmup chunk
  try {
    await sendChunk();
  } catch (err) {
    console.warn('Warmup notice:', err);
  }

  // Sustained measurement window (~4.5s)
  const TEST_WINDOW_MS = 4500;
  const startTime = performance.now();
  let totalAcknowledgedBytes = 0;
  let chunkCount = 0;

  while ((performance.now() - startTime) < TEST_WINDOW_MS && chunkCount < 12) {
    chunkCount++;
    const result = await sendChunk();
    totalAcknowledgedBytes += result.bytes;
    const elapsedSeconds = (performance.now() - startTime) / 1000;

    if (elapsedSeconds > 0) {
      const currentSpeedMbps = (totalAcknowledgedBytes * 8) / (elapsedSeconds * 1_000_000);
      if (typeof onProgress === 'function') {
        onProgress({
          currentSpeedMbps,
          totalBytes: totalAcknowledgedBytes,
          elapsedSeconds
        });
      }
    }
  }

  const totalTimeSeconds = Math.max((performance.now() - startTime) / 1000, 0.1);
  return (totalAcknowledgedBytes * 8) / (totalTimeSeconds * 1_000_000);
}

/* ==========================================================================
   History Storage
   ========================================================================== */

function getHistory() {
  try {
    const raw = localStorage.getItem(HISTORY_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch (e) {
    return [];
  }
}

function saveHistoryResult(result) {
  try {
    const history = getHistory();
    history.unshift(result);
    if (history.length > 30) history.pop();
    localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
  } catch (e) {
    console.error('Save history error:', e);
  }
}

function clearHistory() {
  try {
    localStorage.removeItem(HISTORY_KEY);
    renderHistoryTable();
  } catch (e) {
    console.error('Clear history error:', e);
  }
}

function renderHistoryTable() {
  const tbody = document.getElementById('history-tbody');
  if (!tbody) return;

  const history = getHistory().slice(0, 10);
  if (history.length === 0) {
    tbody.innerHTML = `<tr><td colspan="5" class="no-data">No previous benchmarks recorded</td></tr>`;
    return;
  }

  tbody.innerHTML = history.map(item => {
    const d = new Date(item.timestamp);
    const dateShort = d.toLocaleDateString(undefined, { month: 'numeric', day: 'numeric' });
    const timeShort = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
    const fullDate = d.toLocaleString();
    
    // Clean short node name
    let nodeClean = 'Cloudflare';
    if (item.target && (item.target.toLowerCase().includes('local') || item.target.includes('3001'))) {
      nodeClean = 'Local';
    } else if (item.target && item.target.toLowerCase().includes('cloudflare')) {
      nodeClean = 'Cloudflare';
    }

    return `
      <tr title="${fullDate}">
        <td class="col-time">${dateShort} ${timeShort}</td>
        <td class="col-target"><span class="node-tag ${nodeClean.toLowerCase()}">${nodeClean}</span></td>
        <td class="col-num ping-val">${item.ping !== undefined ? item.ping.toFixed(1) : '—'}<span class="unit-mini">ms</span></td>
        <td class="col-num dl-val">${item.download !== undefined ? item.download.toFixed(1) : '—'}</td>
        <td class="col-num ul-val">${item.upload !== undefined ? item.upload.toFixed(1) : '—'}</td>
      </tr>
    `;
  }).join('');
}

/* ==========================================================================
   Main Test Orchestrator
   ========================================================================== */

async function runSpeedTest() {
  const runBtn = document.getElementById('run-test-btn');
  const serverSelect = document.getElementById('server-select');
  const dlHeaderCol = document.getElementById('stat-download');
  const ulHeaderCol = document.getElementById('stat-upload');
  const pingItem = document.getElementById('stat-ping');
  const jitterItem = document.getElementById('stat-jitter');
  const gaugeContainer = document.querySelector('.gauge-container');
  const speedNumber = document.getElementById('speed-number');
  
  const pingValEl = document.getElementById('ping-value');
  const jitterValEl = document.getElementById('jitter-value');
  const downloadValEl = document.getElementById('download-value');
  const uploadValEl = document.getElementById('upload-value');

  const server = getActiveServer();
  updateConnectionInfo(server);

  const sysStatus = document.getElementById('terminal-status');
  const statusDot = document.getElementById('status-dot');

  hideError();

  if (runBtn) {
    runBtn.disabled = true;
    runBtn.textContent = 'Testing...';
  }
  if (serverSelect) serverSelect.disabled = true;
  if (sysStatus) sysStatus.textContent = 'Testing';
  if (statusDot) statusDot.classList.add('active');
  if (gaugeContainer) gaugeContainer.classList.add('running');

  // Reset UI stages
  [dlHeaderCol, ulHeaderCol, pingItem, jitterItem].forEach(c => c && c.classList.remove('active', 'completed'));
  if (pingValEl) pingValEl.textContent = '—';
  if (jitterValEl) jitterValEl.textContent = '—';
  if (downloadValEl) downloadValEl.textContent = '—';
  if (uploadValEl) uploadValEl.textContent = '—';
  updateGauge(0, 'down', false);
  ['rating-streaming', 'rating-gaming', 'rating-video-chat', 'rating-browsing'].forEach(id => setRatingDots(id, 0));

  let pingResult = { ping: 0, jitter: 0 };
  let downloadResult = 0;
  let uploadResult = 0;

  try {
    // ----------------------------------------------------
    // STAGE 1: PING & JITTER (Latency)
    // ----------------------------------------------------
    if (pingItem) pingItem.classList.add('active');
    if (jitterItem) jitterItem.classList.add('active');

    pingResult = await testPing(server);

    if (pingValEl) {
      pingValEl.textContent = pingResult.ping.toFixed(1);
      triggerLockIn(pingValEl);
    }
    if (jitterValEl) {
      jitterValEl.textContent = pingResult.jitter.toFixed(1);
      triggerLockIn(jitterValEl);
    }
    if (pingItem) {
      pingItem.classList.remove('active');
      pingItem.classList.add('completed');
    }
    if (jitterItem) {
      jitterItem.classList.remove('active');
      jitterItem.classList.add('completed');
    }

    // Smooth stage transition pause
    await new Promise(r => setTimeout(r, 250));

    // ----------------------------------------------------
    // STAGE 2: DOWNLOAD
    // ----------------------------------------------------
    if (dlHeaderCol) dlHeaderCol.classList.add('active');
    downloadResult = await testDownload(server, (progress) => {
      updateGauge(progress.currentSpeedMbps, 'down', true);
    });
    if (downloadValEl) {
      downloadValEl.textContent = downloadResult.toFixed(2);
      triggerLockIn(downloadValEl);
    }
    if (dlHeaderCol) {
      dlHeaderCol.classList.remove('active');
      dlHeaderCol.classList.add('completed');
    }

    // Smooth stage transition crossfade pause
    updateGauge(0, 'up', true);
    await new Promise(r => setTimeout(r, 350));

    // ----------------------------------------------------
    // STAGE 3: UPLOAD
    // ----------------------------------------------------
    if (ulHeaderCol) ulHeaderCol.classList.add('active');
    uploadResult = await testUpload(server, (progress) => {
      updateGauge(progress.currentSpeedMbps, 'up', true);
    });
    if (uploadValEl) {
      uploadValEl.textContent = uploadResult.toFixed(2);
      triggerLockIn(uploadValEl);
    }
    if (ulHeaderCol) {
      ulHeaderCol.classList.remove('active');
      ulHeaderCol.classList.add('completed');
    }

    // Save result to persistent storage
    const testResult = {
      target: server.displayName,
      ping: Number(pingResult.ping.toFixed(1)),
      download: Number(downloadResult.toFixed(2)),
      upload: Number(uploadResult.toFixed(2)),
      timestamp: new Date().toISOString()
    };
    saveHistoryResult(testResult);
    renderHistoryTable();

    // Settle gauge on final download speed and retain visibility
    updateGauge(downloadResult, 'down', true);
    if (speedNumber) triggerLockIn(speedNumber);
    if (sysStatus) sysStatus.textContent = 'Ready';
    if (statusDot) statusDot.classList.remove('active');

    // Update Use-Case rating dots
    updateUseCaseRatings(downloadResult, uploadResult, pingResult.ping, pingResult.jitter);

  } catch (err) {
    console.error('Speed test error:', err);
    showError(err.message || 'Benchmark error occurred.');
    updateGauge(0, 'down', false);
    if (sysStatus) sysStatus.textContent = 'Error';
    if (statusDot) statusDot.classList.remove('active');
  } finally {
    if (gaugeContainer) gaugeContainer.classList.remove('running');
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.textContent = 'Start Test';
    }
    if (serverSelect) serverSelect.disabled = false;
  }
}

/**
 * Updates the 5-dot rating indicators for each use-case card based on benchmark scores.
 */
function updateUseCaseRatings(downloadMbps, uploadMbps, pingMs, jitterMs) {
  // Streaming: heavily based on download speed (4K > 25 Mbps)
  let streamingRating = 1;
  if (downloadMbps >= 50) streamingRating = 5;
  else if (downloadMbps >= 25) streamingRating = 4;
  else if (downloadMbps >= 10) streamingRating = 3;
  else if (downloadMbps >= 3) streamingRating = 2;

  // Gaming: heavily based on low latency (<25ms) and low jitter (<6ms)
  let gamingRating = 1;
  if (pingMs <= 25 && jitterMs <= 6) gamingRating = 5;
  else if (pingMs <= 50 && jitterMs <= 15) gamingRating = 4;
  else if (pingMs <= 80) gamingRating = 3;
  else if (pingMs <= 130) gamingRating = 2;

  // Video Chat: needs balanced upload (>10 Mbps) & decent ping (<60ms)
  let videoChatRating = 1;
  if (uploadMbps >= 12 && pingMs <= 45) videoChatRating = 5;
  else if (uploadMbps >= 5 && pingMs <= 75) videoChatRating = 4;
  else if (uploadMbps >= 2 && pingMs <= 110) videoChatRating = 3;
  else if (uploadMbps >= 0.8) videoChatRating = 2;

  // Browsing: general responsiveness & download (>15 Mbps, <60ms ping)
  let browsingRating = 1;
  if (downloadMbps >= 20 && pingMs <= 45) browsingRating = 5;
  else if (downloadMbps >= 8 && pingMs <= 80) browsingRating = 4;
  else if (downloadMbps >= 3) browsingRating = 3;
  else if (downloadMbps >= 0.5) browsingRating = 2;

  setRatingDots('rating-streaming', streamingRating);
  setRatingDots('rating-gaming', gamingRating);
  setRatingDots('rating-video-chat', videoChatRating);
  setRatingDots('rating-browsing', browsingRating);
}

function setRatingDots(cardId, rating) {
  const card = document.getElementById(cardId);
  if (!card) return;
  const dotsWrap = card.querySelector('.rating-dots');
  if (!dotsWrap) return;
  dotsWrap.setAttribute('data-rating', rating);
  const dots = dotsWrap.querySelectorAll('.rating-dot');
  dots.forEach((dot, index) => {
    if (index < rating) {
      setTimeout(() => dot.classList.add('filled'), index * 65);
    } else {
      dot.classList.remove('filled');
    }
  });
}

function showTestView() {
  const idleView = document.getElementById('idle-view');
  const testView = document.getElementById('test-view');
  if (idleView) idleView.classList.add('hidden');
  if (testView) testView.classList.remove('hidden');
}

function showIdleView() {
  const idleView = document.getElementById('idle-view');
  const testView = document.getElementById('test-view');
  if (testView) testView.classList.add('hidden');
  if (idleView) idleView.classList.remove('hidden');
}

/**
 * Updates the connection info display in both idle view and test view.
 */
function updateConnectionInfo(server) {
  const ispEl = document.getElementById('conn-isp-val');
  const locEl = document.getElementById('conn-location-val');
  const testIspEl = document.getElementById('test-conn-isp-val');
  const testLocEl = document.getElementById('test-conn-location-val');

  const isLocal = server.id === 'local';
  const ispText = isLocal ? 'Localhost Node' : 'Cloudflare CDN';
  const locText = isLocal ? 'Local Server (127.0.0.1)' : 'Global Edge (Auto)';

  if (ispEl) ispEl.textContent = ispText;
  if (locEl) locEl.textContent = locText;
  if (testIspEl) testIspEl.textContent = ispText;
  if (testLocEl) testLocEl.textContent = locText;
}

/**
 * Sets up the 5-star interactive rating widget with hover previews and local selection.
 */
function initStarRating() {
  const ratingWidget = document.getElementById('star-rating');
  const feedbackEl = document.getElementById('rating-feedback');
  if (!ratingWidget) return;

  const stars = ratingWidget.querySelectorAll('.star-btn');
  const labels = {
    1: '1/5 — Poor',
    2: '2/5 — Fair',
    3: '3/5 — Good',
    4: '4/5 — Very Good',
    5: '5/5 — Excellent!'
  };

  let currentRating = 0;

  function renderStars(rating, isHover = false) {
    stars.forEach(star => {
      const val = parseInt(star.getAttribute('data-value'), 10);
      if (val <= rating) {
        star.classList.add(isHover ? 'hovered' : 'selected');
      } else {
        star.classList.remove(isHover ? 'hovered' : 'selected');
      }
    });
  }

  stars.forEach(star => {
    const val = parseInt(star.getAttribute('data-value'), 10);

    star.addEventListener('mouseenter', () => {
      renderStars(val, true);
      if (feedbackEl) feedbackEl.textContent = labels[val];
    });

    star.addEventListener('click', () => {
      currentRating = val;
      renderStars(currentRating, false);
      if (feedbackEl) {
        feedbackEl.textContent = labels[val] + ' (Saved)';
        triggerLockIn(feedbackEl);
      }
    });
  });

  ratingWidget.addEventListener('mouseleave', () => {
    stars.forEach(s => s.classList.remove('hovered'));
    renderStars(currentRating, false);
    if (feedbackEl) {
      feedbackEl.textContent = currentRating ? labels[currentRating] : 'Tap to rate';
    }
  });
}

/* ==========================================================================
   DOM Init & Event Listeners
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  initThemeMode();
  updateGauge(0, 'down');
  renderHistoryTable();
  updateConnectionInfo(getActiveServer());
  initStarRating();

  // GO Button on centerpiece dial
  const goBtn = document.getElementById('go-btn');
  if (goBtn) {
    goBtn.addEventListener('click', () => {
      showTestView();
      runSpeedTest();
    });
  }

  // Back to home button
  const backHomeBtn = document.getElementById('back-home-btn');
  if (backHomeBtn) {
    backHomeBtn.addEventListener('click', showIdleView);
  }

  // Change server text links
  const changeServerLinks = [
    document.getElementById('change-server-link'),
    document.getElementById('test-change-server-link')
  ];
  changeServerLinks.forEach(link => {
    if (link) {
      link.addEventListener('click', () => {
        const serverSelect = document.getElementById('server-select');
        if (serverSelect) {
          serverSelect.value = serverSelect.value === 'cloudflare' ? 'local' : 'cloudflare';
          updateConnectionInfo(getActiveServer());
        }
      });
    }
  });

  // Mode toggle pills
  const modePills = document.querySelectorAll('.mode-pill');
  modePills.forEach(pill => {
    pill.addEventListener('click', () => {
      modePills.forEach(p => p.classList.remove('active'));
      pill.classList.add('active');
    });
  });

  const serverSelect = document.getElementById('server-select');
  if (serverSelect) {
    serverSelect.addEventListener('change', () => {
      updateConnectionInfo(getActiveServer());
    });
  }

  const runBtn = document.getElementById('run-test-btn');
  if (runBtn) {
    runBtn.addEventListener('click', runSpeedTest);
  }

  const clearBtn = document.getElementById('clear-history-btn');
  if (clearBtn) {
    clearBtn.addEventListener('click', clearHistory);
  }

  const alertCloseBtn = document.getElementById('alert-close');
  if (alertCloseBtn) {
    alertCloseBtn.addEventListener('click', hideError);
  }
});
