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
// 0 Mbps (135°), 5 Mbps (165°), 10 Mbps (195°), 50 Mbps (240°), 100 Mbps (270°),
// 250 Mbps (310°), 500 Mbps (345°), 750 Mbps (375°), 1000 Mbps (405°)
const GAUGE_SCALE_POINTS = [
  { val: 0, frac: 0.000 },
  { val: 5, frac: 0.111 },
  { val: 10, frac: 0.222 },
  { val: 50, frac: 0.389 },
  { val: 100, frac: 0.500 },
  { val: 250, frac: 0.648 },
  { val: 500, frac: 0.778 },
  { val: 750, frac: 0.889 },
  { val: 1000, frac: 1.000 }
];

/**
 * Converts a speed in Mbps to a 0.0 - 1.0 fraction along the 270-degree arc.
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

/**
 * Updates the circular 270-degree speedometer gauge.
 * @param {number} value - Speed in Mbps
 * @param {string} [type='down'] - 'down' for download (↓) or 'up' for upload (↑)
 */
function updateGauge(value, type = 'down') {
  const needle = document.getElementById('gauge-needle');
  const arc = document.getElementById('gauge-progress-arc');
  const speedDisplay = document.getElementById('speed-number');
  const unitIcon = document.getElementById('unit-icon');

  const rawVal = Math.max(0, Number(value) || 0);
  const fraction = speedToGaugeFraction(rawVal);

  // Needle rotates from -135deg (0 Mbps) to +135deg (1000 Mbps) around center (150, 140)
  const rotationAngle = -135 + (fraction * 270);
  if (needle) {
    needle.style.transform = `rotate(${rotationAngle.toFixed(2)}deg)`;
    needle.setAttribute('transform', `rotate(${rotationAngle.toFixed(2)} 150 140)`);
  }

  // Progress arc offset
  if (arc) {
    const offset = GAUGE_ARC_LENGTH * (1 - fraction);
    arc.style.strokeDashoffset = offset.toFixed(2);
  }

  // Center-Bottom speed number
  if (speedDisplay) {
    const formatted = rawVal >= 100 ? rawVal.toFixed(1) : rawVal.toFixed(2);
    if (speedDisplay.textContent !== formatted) {
      speedDisplay.textContent = formatted;
    }
  }

  // Direction indicator icon
  if (unitIcon) {
    unitIcon.textContent = type === 'up' ? '↑' : '↓';
    unitIcon.style.color = type === 'up' ? '#c77dff' : '#2ec4b6';
  }
}

window.updateGauge = updateGauge;

/* ==========================================================================
   Benchmark Logic
   ========================================================================== */

/**
 * Measures round-trip ping latency.
 */
async function testPing(server) {
  const times = [];
  const TOTAL_PINGS = 5;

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
  return sum / validTimes.length;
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
  
  const pingValEl = document.getElementById('ping-value');
  const downloadValEl = document.getElementById('download-value');
  const uploadValEl = document.getElementById('upload-value');

  const server = getActiveServer();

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

  [dlHeaderCol, ulHeaderCol].forEach(c => c && c.classList.remove('active', 'completed'));
  if (pingValEl) pingValEl.textContent = '—';
  if (downloadValEl) downloadValEl.textContent = '—';
  if (uploadValEl) uploadValEl.textContent = '—';
  updateGauge(0, 'down');

  let pingResult = 0;
  let downloadResult = 0;
  let uploadResult = 0;

  try {
    // 1. Ping
    pingResult = await testPing(server);
    if (pingValEl) pingValEl.textContent = pingResult.toFixed(1);

    // 2. Download
    if (dlHeaderCol) dlHeaderCol.classList.add('active');
    downloadResult = await testDownload(server, (progress) => {
      updateGauge(progress.currentSpeedMbps, 'down');
    });
    if (downloadValEl) downloadValEl.textContent = downloadResult.toFixed(2);
    if (dlHeaderCol) {
      dlHeaderCol.classList.remove('active');
      dlHeaderCol.classList.add('completed');
    }

    // Pause transition
    updateGauge(0, 'up');
    await new Promise(r => setTimeout(r, 400));

    // 3. Upload
    if (ulHeaderCol) ulHeaderCol.classList.add('active');
    uploadResult = await testUpload(server, (progress) => {
      updateGauge(progress.currentSpeedMbps, 'up');
    });
    if (uploadValEl) uploadValEl.textContent = uploadResult.toFixed(2);
    if (ulHeaderCol) {
      ulHeaderCol.classList.remove('active');
      ulHeaderCol.classList.add('completed');
    }

    // Save result
    const testResult = {
      target: server.displayName,
      ping: Number(pingResult.toFixed(1)),
      download: Number(downloadResult.toFixed(2)),
      upload: Number(uploadResult.toFixed(2)),
      timestamp: new Date().toISOString()
    };
    saveHistoryResult(testResult);
    renderHistoryTable();

    // Retain final download speed on gauge
    updateGauge(downloadResult, 'down');
    if (sysStatus) sysStatus.textContent = 'Ready';
    if (statusDot) statusDot.classList.remove('active');

  } catch (err) {
    console.error('Speed test error:', err);
    showError(err.message || 'Benchmark error occurred.');
    updateGauge(0, 'down');
    if (sysStatus) sysStatus.textContent = 'Error';
    if (statusDot) statusDot.classList.remove('active');
  } finally {
    if (runBtn) {
      runBtn.disabled = false;
      runBtn.textContent = 'Start Test';
    }
    if (serverSelect) serverSelect.disabled = false;
  }
}

/* ==========================================================================
   DOM Init & Event Listeners
   ========================================================================== */

document.addEventListener('DOMContentLoaded', () => {
  updateGauge(0, 'down');
  renderHistoryTable();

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
