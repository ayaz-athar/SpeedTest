/**
 * SpeedTest — Network Performance Diagnostics
 * 7-Stage Benchmark Engine, Calibrated SVG Gauge, Real-Time Charts, & History
 */
(function () {
  'use strict';

  /* ========================================================================
     1. Constants, Default Config, & Storage Keys
     ======================================================================== */
  const HISTORY_KEY = 'speedtest-history';
  const SETTINGS_KEY = 'speedtest-settings-v4';
  const MAX_HISTORY_STORED = 30;

  const GAUGE_CX = 190;
  const GAUGE_CY = 174;
  const GAUGE_ARC_LENGTH = 556.06; // (270 / 360) * 2 * PI * 118

  const TIMEOUT_PING_MS = 5000;
  const TIMEOUT_VERIFY_MS = 3500;
  const DOWNLOAD_WINDOW_MS = 6200;
  const UPLOAD_WINDOW_MS = 5200;
  const MAX_DOWNLOAD_BYTES_CAP = 160 * 1024 * 1024;

  const STAGE_ORDER = ['init', 'ping', 'jitter', 'download', 'upload', 'calc', 'done'];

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

  const DEFAULT_THRESHOLDS = {
    excellent: { down: 100, up: 20, ping: 30 },
    veryGood: { down: 50, up: 10, ping: 50 },
    good: { down: 25, up: 5, ping: 80 },
    average: { down: 10, up: 2, ping: 120 }
  };

  const DEFAULT_SETTINGS = {
    showIpInfo: false,
    highContrast: false,
    historyLimit: 10,
    thresholds: JSON.parse(JSON.stringify(DEFAULT_THRESHOLDS))
  };

  const TEST_SERVERS = {
    cloudflare: {
      id: 'cloudflare',
      displayName: 'Cloudflare Edge',
      type: 'Anycast CDN',
      pingUrl: 'https://speed.cloudflare.com/__down?bytes=0',
      traceUrl: 'https://speed.cloudflare.com/cdn-cgi/trace',
      downloadUrl: 'https://speed.cloudflare.com/__down',
      uploadUrl: 'https://speed.cloudflare.com/__up',
      supportsBytesParam: true
    },
    local: {
      id: 'local',
      displayName: 'Local Node (3001)',
      type: 'Express Backend',
      pingUrl: 'http://localhost:3001/ping',
      traceUrl: null,
      downloadUrl: 'http://localhost:3001/download-test',
      uploadUrl: 'http://localhost:3001/upload-test',
      supportsBytesParam: true
    }
  };

  /* ========================================================================
     2. Runtime State
     ======================================================================== */
  const state = {
    phase: 'idle',
    streamMode: 'multi',
    serverId: 'cloudflare',
    settings: loadSettings(),
    activeAbortController: null,
    lastResult: null,
    historySort: 'newest',
    compareIds: [],
    chartFilter: 'both',
    downloadSamples: [],
    uploadSamples: [],
    networkIdentity: {
      ip: null,
      colo: null,
      loc: null,
      asn: null
    },
    reducedMotion: window.matchMedia('(prefers-reduced-motion: reduce)').matches
  };

  let cachedUploadSource = null;

  /* ========================================================================
     3. Settings & Safe Storage Helpers
     ======================================================================== */
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
      const parsed = JSON.parse(raw);
      return {
        showIpInfo: Boolean(parsed.showIpInfo),
        highContrast: Boolean(parsed.highContrast),
        historyLimit: [10, 20, 30].includes(Number(parsed.historyLimit)) ? Number(parsed.historyLimit) : 10,
        thresholds: {
          excellent: sanitizeTier(parsed.thresholds?.excellent, DEFAULT_THRESHOLDS.excellent),
          veryGood: sanitizeTier(parsed.thresholds?.veryGood, DEFAULT_THRESHOLDS.veryGood),
          good: sanitizeTier(parsed.thresholds?.good, DEFAULT_THRESHOLDS.good),
          average: sanitizeTier(parsed.thresholds?.average, DEFAULT_THRESHOLDS.average)
        }
      };
    } catch {
      return JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    }
  }

  function sanitizeTier(tier, fallback) {
    if (!tier || typeof tier !== 'object') return { ...fallback };
    const down = Number(tier.down);
    const up = Number(tier.up);
    const ping = Number(tier.ping);
    return {
      down: Number.isFinite(down) && down > 0 ? down : fallback.down,
      up: Number.isFinite(up) && up > 0 ? up : fallback.up,
      ping: Number.isFinite(ping) && ping > 0 ? ping : fallback.ping
    };
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
    } catch (err) {
      console.warn('Unable to save settings:', err);
    }
  }

  function getHistory() {
    try {
      const raw = localStorage.getItem(HISTORY_KEY);
      if (!raw) return [];
      const arr = JSON.parse(raw);
      if (!Array.isArray(arr)) return [];
      return arr
        .filter(item => item && typeof item === 'object' && item.timestamp)
        .map((item, idx) => ({
          id: item.id || `${item.timestamp}_${idx}`,
          timestamp: String(item.timestamp),
          target: typeof item.target === 'string' ? item.target : 'Cloudflare Edge',
          serverId: item.serverId || (String(item.target).toLowerCase().includes('local') ? 'local' : 'cloudflare'),
          mode: item.mode === 'single' ? 'single' : 'multi',
          ping: Number.isFinite(Number(item.ping)) ? Number(item.ping) : null,
          jitter: Number.isFinite(Number(item.jitter)) ? Number(item.jitter) : null,
          loss: Number.isFinite(Number(item.loss)) ? Number(item.loss) : null,
          stability: Number.isFinite(Number(item.stability)) ? Number(item.stability) : null,
          download: Number.isFinite(Number(item.download)) ? Number(item.download) : null,
          upload: Number.isFinite(Number(item.upload)) ? Number(item.upload) : null,
          durationSec: Number.isFinite(Number(item.durationSec)) ? Number(item.durationSec) : null,
          status: typeof item.status === 'string' ? item.status : 'Completed'
        }));
    } catch {
      return [];
    }
  }

  function saveHistoryResult(entry) {
    try {
      const history = getHistory();
      history.unshift(entry);
      if (history.length > MAX_HISTORY_STORED) {
        history.length = MAX_HISTORY_STORED;
      }
      localStorage.setItem(HISTORY_KEY, JSON.stringify(history));
    } catch (err) {
      console.error('Failed to save history:', err);
    }
  }

  function clearHistoryStorage() {
    try {
      localStorage.removeItem(HISTORY_KEY);
      state.compareIds = [];
      renderHistory();
      showToast('Test history cleared');
    } catch (err) {
      console.error('Failed to clear history:', err);
    }
  }

  /* ========================================================================
     4. Formatting & Helpers
     ======================================================================== */
  function formatSpeed(val) {
    if (val === null || val === undefined || !Number.isFinite(val)) return 'N/A';
    return val >= 100 ? val.toFixed(1) : val.toFixed(2);
  }

  function formatBytes(bytes) {
    if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let idx = 0;
    let value = bytes;
    while (value >= 1024 && idx < units.length - 1) {
      value /= 1024;
      idx++;
    }
    return `${value.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
  }

  function getActiveServer() {
    return TEST_SERVERS[state.serverId] || TEST_SERVERS.cloudflare;
  }

  function sleepWithSignal(ms, signal) {
    return new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const timer = setTimeout(() => {
        if (signal) signal.removeEventListener('abort', onAbort);
        resolve();
      }, ms);

      function onAbort() {
        clearTimeout(timer);
        reject(new DOMException('Aborted', 'AbortError'));
      }
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
    });
  }

  let toastTimer = null;
  function showToast(message) {
    const el = document.getElementById('toast-banner');
    if (!el) return;
    el.textContent = message;
    el.classList.remove('hidden');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.add('hidden');
    }, 2600);
  }

  function showError(message, showSwitchOption = true) {
    const alertEl = document.getElementById('terminal-alert');
    const msgEl = document.getElementById('alert-message');
    const switchBtn = document.getElementById('alert-switch-btn');
    if (msgEl) msgEl.textContent = message;
    if (switchBtn) switchBtn.classList.toggle('hidden', !showSwitchOption);
    if (alertEl) alertEl.classList.remove('hidden');
  }

  function hideError() {
    const alertEl = document.getElementById('terminal-alert');
    if (alertEl) alertEl.classList.add('hidden');
  }

  function setText(id, val) {
    const el = document.getElementById(id);
    if (el) el.textContent = val;
  }

  /* ========================================================================
     5. Theme & Browser Environment Detection
     ======================================================================== */
  function applyTheme() {
    const theme = state.settings.highContrast ? 'high-contrast' : 'midnight';
    document.documentElement.setAttribute('data-theme', theme);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', state.settings.highContrast ? '#060807' : '#0B0D0C');
    }
  }

  function detectBrowserInfo() {
    const ua = navigator.userAgent || '';
    if (navigator.userAgentData && Array.isArray(navigator.userAgentData.brands)) {
      const meaningful = navigator.userAgentData.brands.find(
        b => b.brand && !/Not.*Brand/i.test(b.brand)
      );
      if (meaningful) {
        return `${meaningful.brand} ${meaningful.version}`;
      }
    }
    if (ua.includes('Edg/')) return `Microsoft Edge ${ua.split('Edg/')[1]?.split(' ')[0] || ''}`.trim();
    if (ua.includes('OPR/') || ua.includes('Opera/')) return 'Opera';
    if (ua.includes('Firefox/')) return `Firefox ${ua.split('Firefox/')[1]?.split(' ')[0] || ''}`.trim();
    if (ua.includes('Chrome/')) return `Chrome ${ua.split('Chrome/')[1]?.split(' ')[0] || ''}`.trim();
    if (ua.includes('Safari/') && !ua.includes('Chrome')) return 'Safari';
    return 'Unknown Browser';
  }

  function detectOSInfo() {
    const ua = navigator.userAgent || '';
    if (navigator.userAgentData?.platform) return navigator.userAgentData.platform;
    if (/Windows NT 10\.0/i.test(ua)) return 'Windows 10/11';
    if (/Windows/i.test(ua)) return 'Windows';
    if (/Android/i.test(ua)) return 'Android';
    if (/iPhone|iPad|iPod/i.test(ua)) return 'iOS / iPadOS';
    if (/Mac OS X/i.test(ua)) return 'macOS';
    if (/Linux/i.test(ua)) return 'Linux';
    return 'Unknown OS';
  }

  function detectNetworkType() {
    const conn = navigator.connection || navigator.mozConnection || navigator.webkitConnection;
    if (!conn) return 'N/A (Browser restricted)';
    const parts = [];
    if (conn.type && conn.type !== 'unknown') parts.push(conn.type.toUpperCase());
    if (conn.effectiveType) parts.push(conn.effectiveType.toUpperCase());
    if (Number.isFinite(conn.downlink) && conn.downlink > 0) parts.push(`~${conn.downlink} Mbps API est.`);
    return parts.length ? parts.join(' · ') : 'N/A';
  }

  function updateNavbarConnectionStatus(statusOverride = null) {
    const pill = document.getElementById('nav-connection-status');
    const text = document.getElementById('nav-status-text');
    const mobileText = document.getElementById('mobile-status-text');
    if (!pill || !text) return;

    pill.classList.remove('offline', 'testing');
    let label = navigator.onLine ? 'Online' : 'Offline';

    if (!navigator.onLine) {
      pill.classList.add('offline');
    } else if (statusOverride === 'testing') {
      pill.classList.add('testing');
      label = 'Testing';
    }

    text.textContent = label;
    if (mobileText) mobileText.textContent = label;
  }

  async function refreshConnectionDetails(timestampIso = null) {
    const ipEl = document.getElementById('conn-ip');
    const ispEl = document.getElementById('conn-isp');
    const netTypeEl = document.getElementById('conn-network-type');
    const browserEl = document.getElementById('conn-browser');
    const osEl = document.getElementById('conn-os');
    const serverEl = document.getElementById('conn-server');
    const tsEl = document.getElementById('conn-timestamp');
    const privacyBtn = document.getElementById('toggle-privacy-btn');
    const privacyLabel = document.getElementById('privacy-toggle-label');

    const server = getActiveServer();
    if (netTypeEl) netTypeEl.textContent = detectNetworkType();
    if (browserEl) browserEl.textContent = detectBrowserInfo();
    if (osEl) osEl.textContent = detectOSInfo();
    if (serverEl) serverEl.textContent = `${server.displayName} (${server.type})`;
    setText('active-node-label', server.displayName);

    if (timestampIso && tsEl) {
      tsEl.textContent = new Date(timestampIso).toLocaleString();
    } else if (tsEl && !state.lastResult) {
      tsEl.textContent = 'Not tested yet';
    }

    if (privacyBtn && privacyLabel) {
      privacyBtn.setAttribute('aria-pressed', String(state.settings.showIpInfo));
      privacyLabel.textContent = state.settings.showIpInfo ? 'Hide IP Info' : 'Show IP Info';
    }

    if (!state.settings.showIpInfo) {
      if (ipEl) ipEl.textContent = 'Hidden (Optional)';
      if (ispEl) ispEl.textContent = server.id === 'local' ? 'Localhost Loopback' : 'Hidden (Optional)';
      return;
    }

    if (server.id === 'local') {
      if (ipEl) ipEl.textContent = '127.0.0.1 (Local)';
      if (ispEl) ispEl.textContent = 'Local Express Backend';
      return;
    }

    if (!state.networkIdentity.ip && server.traceUrl) {
      if (ipEl) ipEl.textContent = 'Resolving...';
      try {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 3500);
        const res = await fetch(server.traceUrl, { cache: 'no-store', signal: controller.signal });
        clearTimeout(timer);
        if (res.ok) {
          const text = await res.text();
          const map = {};
          text.split('\n').forEach(line => {
            const idx = line.indexOf('=');
            if (idx > 0) map[line.slice(0, idx).trim()] = line.slice(idx + 1).trim();
          });
          state.networkIdentity.ip = map.ip || null;
          state.networkIdentity.colo = map.colo || null;
          state.networkIdentity.loc = map.loc || null;
        }
      } catch {
        // Leave null to display N/A cleanly
      }
    }

    if (ipEl) ipEl.textContent = state.networkIdentity.ip || 'N/A';
    if (ispEl) {
      const parts = [];
      if (state.networkIdentity.asn) parts.push(`AS${state.networkIdentity.asn}`);
      if (state.networkIdentity.colo) {
        parts.push(`Edge PoP: ${state.networkIdentity.colo}${state.networkIdentity.loc ? ` (${state.networkIdentity.loc})` : ''}`);
      }
      ispEl.textContent = parts.length ? parts.join(' · ') : 'N/A (ISP restricted)';
    }
  }

  /* ========================================================================
     6. SVG Speedometer Calibration & Spring-Damped 60fps Engine
     ======================================================================== */
  const gaugeTicks = [];
  const gaugeLabels = [];

  function speedToGaugeFraction(speed) {
    const num = Math.max(0, Number(speed) || 0);
    if (num <= 0) return 0;
    if (num >= 1000) return 1;

    for (let i = 0; i < GAUGE_SCALE_POINTS.length - 1; i++) {
      const p1 = GAUGE_SCALE_POINTS[i];
      const p2 = GAUGE_SCALE_POINTS[i + 1];
      if (num >= p1.val && num <= p2.val) {
        const ratio = (num - p1.val) / (p2.val - p1.val);
        return p1.frac + ratio * (p2.frac - p1.frac);
      }
    }
    return 1;
  }

  function initGaugeDial() {
    const ticksGroup = document.getElementById('gauge-ticks');
    const labelsGroup = document.getElementById('gauge-labels');
    if (!ticksGroup || !labelsGroup) return;

    const svgNS = 'http://www.w3.org/2000/svg';
    ticksGroup.replaceChildren();
    labelsGroup.replaceChildren();
    gaugeTicks.length = 0;
    gaugeLabels.length = 0;

    for (let i = 0; i < GAUGE_SCALE_POINTS.length; i++) {
      const pt = GAUGE_SCALE_POINTS[i];
      addTick(pt.frac, true);

      const labelEl = document.createElementNS(svgNS, 'text');
      const deg = -135 + pt.frac * 270;
      const rad = (deg * Math.PI) / 180;
      const rLabel = 155;
      labelEl.setAttribute('x', (GAUGE_CX + rLabel * Math.sin(rad)).toFixed(1));
      labelEl.setAttribute('y', (GAUGE_CY - rLabel * Math.cos(rad)).toFixed(1));
      labelEl.setAttribute('text-anchor', 'middle');
      labelEl.setAttribute('dominant-baseline', 'central');
      labelEl.textContent = String(pt.val);
      labelsGroup.appendChild(labelEl);
      gaugeLabels.push({ el: labelEl, frac: pt.frac });

      if (i < GAUGE_SCALE_POINTS.length - 1) {
        const nextFrac = GAUGE_SCALE_POINTS[i + 1].frac;
        const subSteps = 4;
        for (let s = 1; s < subSteps; s++) {
          const subFrac = pt.frac + ((nextFrac - pt.frac) * s) / subSteps;
          addTick(subFrac, false);
        }
      }
    }

    function addTick(frac, isMajor) {
      const deg = -135 + frac * 270;
      const rad = (deg * Math.PI) / 180;
      const rInner = isMajor ? 129 : 133;
      const rOuter = isMajor ? 139 : 138;

      const line = document.createElementNS(svgNS, 'line');
      line.setAttribute('x1', (GAUGE_CX + rInner * Math.sin(rad)).toFixed(2));
      line.setAttribute('y1', (GAUGE_CY - rInner * Math.cos(rad)).toFixed(2));
      line.setAttribute('x2', (GAUGE_CX + rOuter * Math.sin(rad)).toFixed(2));
      line.setAttribute('y2', (GAUGE_CY - rOuter * Math.cos(rad)).toFixed(2));
      line.setAttribute('stroke', isMajor ? '#4E5850' : '#2C342E');
      line.setAttribute('stroke-width', isMajor ? '1.6' : '1');
      line.setAttribute('stroke-linecap', 'round');

      ticksGroup.appendChild(line);
      gaugeTicks.push({ el: line, frac, isMajor });
    }
  }

  let currentGaugeValue = 0;
  let targetGaugeValue = 0;
  let gaugeAnimFrameId = null;
  let currentGaugeType = 'down';

  function renderGaugeFrame(value, type) {
    const needle = document.getElementById('gauge-needle');
    const arc = document.getElementById('gauge-progress-arc');
    const speedDisplay = document.getElementById('speed-number');
    const dirEl = document.getElementById('unit-direction');

    const fraction = speedToGaugeFraction(value);
    const angle = -135 + fraction * 270;

    if (needle) {
      needle.setAttribute('transform', `rotate(${angle.toFixed(2)} ${GAUGE_CX} ${GAUGE_CY})`);
    }

    if (arc) {
      const offset = GAUGE_ARC_LENGTH * (1 - fraction);
      arc.style.strokeDashoffset = offset.toFixed(2);
      arc.setAttribute('stroke', type === 'up' ? 'url(#uploadArcGradient)' : 'url(#downloadArcGradient)');
    }

    if (speedDisplay) {
      speedDisplay.textContent = formatSpeed(value);
    }

    if (dirEl) {
      if (type === 'up') dirEl.textContent = 'UL';
      else if (type === 'down') dirEl.textContent = 'DL';
      else dirEl.textContent = '';
    }

    for (let i = 0; i < gaugeTicks.length; i++) {
      const t = gaugeTicks[i];
      if (fraction > 0.005 && t.frac <= fraction + 0.004) {
        t.el.setAttribute('stroke', t.isMajor ? '#B5E48C' : '#6A8F52');
      } else {
        t.el.setAttribute('stroke', t.isMajor ? '#4E5850' : '#2C342E');
      }
    }

    for (let i = 0; i < gaugeLabels.length; i++) {
      const lbl = gaugeLabels[i];
      lbl.el.classList.toggle('active-label', fraction > 0.005 && lbl.frac <= fraction + 0.01);
    }
  }

  function updateGauge(targetValue, type = 'down', immediate = false) {
    currentGaugeType = type;
    targetGaugeValue = Math.max(0, Number(targetValue) || 0);

    if (immediate || state.reducedMotion) {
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

      function tick(now) {
        const dt = Math.min((now - lastTime) / 1000, 0.08);
        lastTime = now;
        const diff = targetGaugeValue - currentGaugeValue;

        if (Math.abs(diff) < 0.02) {
          currentGaugeValue = targetGaugeValue;
          renderGaugeFrame(currentGaugeValue, currentGaugeType);
          gaugeAnimFrameId = null;
          return;
        }

        currentGaugeValue += diff * (1 - Math.exp(-16.0 * dt));
        renderGaugeFrame(currentGaugeValue, currentGaugeType);
        gaugeAnimFrameId = requestAnimationFrame(tick);
      }

      gaugeAnimFrameId = requestAnimationFrame(tick);
    }
  }

  /* ========================================================================
     7. Live Throughput Chart Canvas
     ======================================================================== */
  const LiveChart = (() => {
    let canvas = null;
    let ctx = null;
    let width = 0;
    let height = 0;
    let hoverClientX = null;

    function resize() {
      if (!canvas) return;
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = parent.clientWidth;
      height = parent.clientHeight;
      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      if (ctx) ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      draw();
    }

    function getVisibleSeries() {
      const dl = state.downloadSamples;
      const ul = state.uploadSamples;
      if (state.chartFilter === 'download') return { dl, ul: [] };
      if (state.chartFilter === 'upload') return { dl: [], ul };
      return { dl, ul };
    }

    function draw() {
      if (!ctx || width <= 0 || height <= 0) return;
      ctx.clearRect(0, 0, width, height);

      const overlay = document.getElementById('chart-empty-overlay');
      const peakEl = document.getElementById('chart-peak-val');
      const countEl = document.getElementById('chart-sample-count');
      const { dl, ul } = getVisibleSeries();
      const totalSamples = state.downloadSamples.length + state.uploadSamples.length;

      if (countEl) countEl.textContent = String(totalSamples);
      if (overlay) overlay.classList.toggle('hidden', totalSamples > 0);

      const allVisible = [...dl, ...ul];
      if (allVisible.length === 0) {
        if (peakEl) peakEl.textContent = totalSamples > 0 ? 'Switch view' : 'N/A';
        return;
      }

      const rawMaxSpeed = Math.max(...allVisible.map(p => p.mbps), 10);
      const maxSpeed = niceCeil(rawMaxSpeed * 1.15);
      const maxTime = Math.max(...allVisible.map(p => p.t), 1);

      if (peakEl) {
        const trueMax = Math.max(...[...state.downloadSamples, ...state.uploadSamples].map(p => p.mbps), 0);
        peakEl.textContent = trueMax > 0 ? `${formatSpeed(trueMax)} Mbps` : 'N/A';
      }

      const pad = { top: 14, right: 14, bottom: 26, left: 46 };
      const plotW = Math.max(width - pad.left - pad.right, 20);
      const plotH = Math.max(height - pad.top - pad.bottom, 20);

      // Subtle Grid Lines & Axis Labels
      const ySteps = 4;
      ctx.font = '500 10px Inter, sans-serif';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= ySteps; i++) {
        const frac = i / ySteps;
        const y = pad.top + plotH - frac * plotH;
        const val = maxSpeed * frac;

        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.strokeStyle = 'rgba(111, 120, 111, 0.14)';
        ctx.lineWidth = 1;
        ctx.stroke();

        ctx.fillStyle = '#6F786F';
        ctx.textAlign = 'right';
        ctx.fillText(val >= 100 ? Math.round(val).toString() : val.toFixed(0), pad.left - 8, y);
      }

      const xSteps = 4;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (let i = 0; i <= xSteps; i++) {
        const frac = i / xSteps;
        const x = pad.left + frac * plotW;
        ctx.fillStyle = '#6F786F';
        ctx.fillText(`${(maxTime * frac).toFixed(1)}s`, x, pad.top + plotH + 7);
      }

      const mapX = t => pad.left + (t / maxTime) * plotW;
      const mapY = mbps => pad.top + plotH - (Math.min(mbps, maxSpeed) / maxSpeed) * plotH;

      if (dl.length > 0) {
        drawSeries(dl, '#B5E48C', 'rgba(181, 228, 140, 0.12)', state.phase === 'download', false);
      }
      if (ul.length > 0) {
        drawSeries(ul, '#A0A79F', 'rgba(160, 167, 159, 0.06)', state.phase === 'upload', true);
      }

      if (hoverClientX !== null && hoverClientX >= pad.left && hoverClientX <= pad.left + plotW) {
        const targetTime = ((hoverClientX - pad.left) / plotW) * maxTime;
        const nearestDl = findNearest(dl, targetTime);
        const nearestUl = findNearest(ul, targetTime);

        ctx.beginPath();
        ctx.moveTo(hoverClientX, pad.top);
        ctx.lineTo(hoverClientX, pad.top + plotH);
        ctx.strokeStyle = 'rgba(240, 242, 237, 0.2)';
        ctx.setLineDash([3, 3]);
        ctx.stroke();
        ctx.setLineDash([]);

        const tooltip = document.getElementById('live-chart-tooltip');
        if (tooltip) {
          const parts = [`t=${targetTime.toFixed(1)}s`];
          if (nearestDl) parts.push(`DL ${formatSpeed(nearestDl.mbps)} Mbps`);
          if (nearestUl) parts.push(`UL ${formatSpeed(nearestUl.mbps)} Mbps`);
          tooltip.textContent = parts.join('  ·  ');
          tooltip.classList.remove('hidden');
        }
      }

      function drawSeries(points, strokeColor, fillTopColor, isLive, isDashed) {
        if (points.length === 1) {
          ctx.beginPath();
          ctx.arc(mapX(points[0].t), mapY(points[0].mbps), 3, 0, Math.PI * 2);
          ctx.fillStyle = strokeColor;
          ctx.fill();
          return;
        }

        const grad = ctx.createLinearGradient(0, pad.top, 0, pad.top + plotH);
        grad.addColorStop(0, fillTopColor);
        grad.addColorStop(1, 'rgba(11, 13, 12, 0)');

        ctx.beginPath();
        ctx.moveTo(mapX(points[0].t), pad.top + plotH);
        for (let i = 0; i < points.length; i++) {
          ctx.lineTo(mapX(points[i].t), mapY(points[i].mbps));
        }
        ctx.lineTo(mapX(points[points.length - 1].t), pad.top + plotH);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        ctx.beginPath();
        if (isDashed) ctx.setLineDash([5, 4]);
        for (let i = 0; i < points.length; i++) {
          const px = mapX(points[i].t);
          const py = mapY(points[i].mbps);
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = isDashed ? 1.6 : 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.setLineDash([]);

        if (isLive) {
          const last = points[points.length - 1];
          ctx.beginPath();
          ctx.arc(mapX(last.t), mapY(last.mbps), 3.5, 0, Math.PI * 2);
          ctx.fillStyle = strokeColor;
          ctx.fill();
        }
      }
    }

    function findNearest(arr, t) {
      if (!arr.length) return null;
      let best = arr[0];
      let bestDist = Math.abs(arr[0].t - t);
      for (let i = 1; i < arr.length; i++) {
        const d = Math.abs(arr[i].t - t);
        if (d < bestDist) {
          best = arr[i];
          bestDist = d;
        }
      }
      return best;
    }

    function niceCeil(val) {
      if (val <= 10) return 10;
      const pow = Math.pow(10, Math.floor(Math.log10(val)));
      const norm = val / pow;
      if (norm <= 1.5) return 1.5 * pow;
      if (norm <= 2) return 2 * pow;
      if (norm <= 3) return 3 * pow;
      if (norm <= 5) return 5 * pow;
      if (norm <= 7.5) return 7.5 * pow;
      return 10 * pow;
    }

    function init() {
      canvas = document.getElementById('live-speed-chart');
      if (!canvas) return;
      ctx = canvas.getContext('2d');
      resize();

      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => resize()).observe(canvas.parentElement);
      } else {
        window.addEventListener('resize', resize, { passive: true });
      }

      canvas.addEventListener('mousemove', e => {
        const rect = canvas.getBoundingClientRect();
        hoverClientX = e.clientX - rect.left;
        draw();
      });

      canvas.addEventListener('mouseleave', () => {
        hoverClientX = null;
        const tooltip = document.getElementById('live-chart-tooltip');
        if (tooltip) tooltip.classList.add('hidden');
        draw();
      });
    }

    return { init, draw, resize };
  })();

  /* ========================================================================
     8. Historical Trend Chart Canvas
     ======================================================================== */
  const HistoryChart = (() => {
    let canvas = null;
    let ctx = null;
    let lastItems = [];

    function draw(items = lastItems) {
      lastItems = items;
      if (!canvas || !ctx) return;
      const parent = canvas.parentElement;
      if (!parent) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const width = parent.clientWidth;
      const height = parent.clientHeight;
      if (width <= 0 || height <= 0) return;

      canvas.width = Math.floor(width * dpr);
      canvas.height = Math.floor(height * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      const ordered = [...items].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
      if (ordered.length < 2) return;

      const values = ordered.flatMap(r => [r.download || 0, r.upload || 0]);
      const maxVal = Math.max(...values, 10) * 1.15;
      const pad = { top: 12, right: 14, bottom: 20, left: 42 };
      const plotW = Math.max(width - pad.left - pad.right, 20);
      const plotH = Math.max(height - pad.top - pad.bottom, 20);

      ctx.font = '500 10px Inter, sans-serif';
      ctx.textBaseline = 'middle';
      for (let i = 0; i <= 3; i++) {
        const frac = i / 3;
        const y = pad.top + plotH - frac * plotH;
        ctx.beginPath();
        ctx.moveTo(pad.left, y);
        ctx.lineTo(pad.left + plotW, y);
        ctx.strokeStyle = 'rgba(111, 120, 111, 0.12)';
        ctx.stroke();

        ctx.fillStyle = '#6F786F';
        ctx.textAlign = 'right';
        ctx.fillText(Math.round(maxVal * frac).toString(), pad.left - 8, y);
      }

      const xFor = i => pad.left + (i / (ordered.length - 1)) * plotW;
      const yFor = v => pad.top + plotH - (Math.max(0, v) / maxVal) * plotH;

      drawLine(ordered.map(r => r.download ?? 0), '#B5E48C', false);
      drawLine(ordered.map(r => r.upload ?? 0), '#A0A79F', true);

      function drawLine(arr, color, isDashed) {
        ctx.beginPath();
        if (isDashed) ctx.setLineDash([5, 4]);
        arr.forEach((v, idx) => {
          const x = xFor(idx);
          const y = yFor(v);
          if (idx === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        });
        ctx.strokeStyle = color;
        ctx.lineWidth = isDashed ? 1.6 : 2;
        ctx.lineJoin = 'round';
        ctx.stroke();
        ctx.setLineDash([]);

        arr.forEach((v, idx) => {
          ctx.beginPath();
          ctx.arc(xFor(idx), yFor(v), 2.8, 0, Math.PI * 2);
          ctx.fillStyle = color;
          ctx.fill();
        });
      }
    }

    function init() {
      canvas = document.getElementById('history-trend-chart');
      if (!canvas) return;
      ctx = canvas.getContext('2d');
      if (typeof ResizeObserver !== 'undefined') {
        new ResizeObserver(() => draw()).observe(canvas.parentElement);
      } else {
        window.addEventListener('resize', () => draw(), { passive: true });
      }
    }

    return { init, draw };
  })();

  /* ========================================================================
     9. Real Network Benchmark Engine
     ======================================================================== */
  function extractCloudflareTelemetry(res) {
    const metaIp = res.headers.get('cf-meta-ip');
    const metaAsn = res.headers.get('cf-meta-asn');
    const metaColo = res.headers.get('cf-meta-colo');
    const metaCountry = res.headers.get('cf-meta-country');
    if (metaIp && state.settings.showIpInfo) state.networkIdentity.ip = metaIp;
    if (metaAsn) state.networkIdentity.asn = metaAsn;
    if (metaColo) state.networkIdentity.colo = metaColo;
    if (metaCountry) state.networkIdentity.loc = metaCountry;
  }

  /**
   * Stage 1: Lightweight connection handshake & reachability verification.
   */
  async function initializeConnection(server, signal) {
    const controller = new AbortController();
    const onMasterAbort = () => controller.abort();
    signal.addEventListener('abort', onMasterAbort, { once: true });
    const timer = setTimeout(() => controller.abort(), TIMEOUT_PING_MS);

    try {
      const sep = server.pingUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${server.pingUrl}${sep}init=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      if (server.id === 'cloudflare') {
        extractCloudflareTelemetry(res);
      }
      await res.arrayBuffer();
      return true;
    } catch (err) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
      throw new Error(
        server.id === 'local'
          ? 'Local Express server (localhost:3001) is not running or unreachable.'
          : `Unable to initialize connection to ${server.displayName} (${err.message || 'Network error'}).`
      );
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', onMasterAbort);
    }
  }

  /**
   * Stage 2 & 3: Sequential cache-busted RTT probes -> latency & RFC-1889 jitter.
   */
  async function testLatencyProbes(server, signal, onProgress) {
    const TOTAL_PROBES = 8;
    const rtts = [];
    let failedProbes = 0;

    for (let i = 0; i < TOTAL_PROBES; i++) {
      if (signal.aborted) throw new DOMException('Aborted', 'AbortError');

      const probeController = new AbortController();
      const onMasterAbort = () => probeController.abort();
      signal.addEventListener('abort', onMasterAbort, { once: true });
      const timer = setTimeout(() => probeController.abort(), TIMEOUT_PING_MS);

      const start = performance.now();
      try {
        const sep = server.pingUrl.includes('?') ? '&' : '?';
        const res = await fetch(`${server.pingUrl}${sep}t=${Date.now()}_${i}`, {
          cache: 'no-store',
          signal: probeController.signal
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await res.arrayBuffer();
        const rtt = performance.now() - start;
        rtts.push(rtt);

        const avgRtt = rtts.reduce((a, b) => a + b, 0) / rtts.length;
        onProgress?.({
          probeIndex: i + 1,
          totalProbes: TOTAL_PROBES,
          latestRtt: rtt,
          avgRtt
        });
      } catch {
        if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
        failedProbes++;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', onMasterAbort);
      }
    }

    if (rtts.length === 0) {
      throw new Error(`All latency probes failed for ${server.displayName}.`);
    }

    const avgPing = rtts.reduce((a, b) => a + b, 0) / rtts.length;
    const minPing = Math.min(...rtts);
    const maxPing = Math.max(...rtts);

    let jitter = null;
    if (rtts.length >= 2) {
      let diffSum = 0;
      for (let i = 0; i < rtts.length - 1; i++) {
        diffSum += Math.abs(rtts[i + 1] - rtts[i]);
      }
      jitter = diffSum / (rtts.length - 1);
    }

    return {
      ping: avgPing,
      minPing,
      maxPing,
      jitter,
      lossPct: (failedProbes / TOTAL_PROBES) * 100,
      failedProbes,
      totalMeasuredProbes: TOTAL_PROBES,
      rtts
    };
  }

  /**
   * Stage 4: Streams API download benchmark with sliding-window live samples and warm-up exclusion.
   */
  async function testDownload(server, mode, signal, onProgress) {
    const streamCount = mode === 'multi' ? 3 : 1;
    const windowController = new AbortController();
    const onMasterAbort = () => windowController.abort();
    signal.addEventListener('abort', onMasterAbort, { once: true });

    let totalBytes = 0;
    const startTime = performance.now();
    const byteTimeline = [{ t: 0, bytes: 0 }];
    const steadyBuckets = [];
    let lastBucketTime = startTime;
    let lastBucketBytes = 0;
    let warmupMark = null;
    let latestLiveMbps = 0;
    let peakLiveMbps = 0;
    let firstFatalError = null;

    const windowTimer = setTimeout(() => {
      windowController.abort();
    }, DOWNLOAD_WINDOW_MS);

    const sampleInterval = setInterval(() => {
      const now = performance.now();
      const elapsedMs = now - startTime;
      const elapsedSec = elapsedMs / 1000;

      byteTimeline.push({ t: elapsedMs, bytes: totalBytes });

      if (!warmupMark && elapsedMs >= 650 && totalBytes > 0) {
        warmupMark = { t: elapsedMs, bytes: totalBytes };
      }

      const cutoff = elapsedMs - 750;
      let refPoint = byteTimeline[0];
      for (let i = byteTimeline.length - 1; i >= 0; i--) {
        if (byteTimeline[i].t <= cutoff) {
          refPoint = byteTimeline[i];
          break;
        }
      }

      const dtSec = (elapsedMs - refPoint.t) / 1000;
      if (dtSec > 0.08 && totalBytes > refPoint.bytes) {
        latestLiveMbps = ((totalBytes - refPoint.bytes) * 8) / (dtSec * 1_000_000);
        if (latestLiveMbps > peakLiveMbps) peakLiveMbps = latestLiveMbps;
      }

      if (warmupMark && now - lastBucketTime >= 500) {
        const bDt = (now - lastBucketTime) / 1000;
        const bMbps = ((totalBytes - lastBucketBytes) * 8) / (bDt * 1_000_000);
        if (Number.isFinite(bMbps) && bMbps >= 0) steadyBuckets.push(bMbps);
        lastBucketTime = now;
        lastBucketBytes = totalBytes;
      }

      onProgress?.({
        liveSpeedMbps: latestLiveMbps,
        totalBytes,
        elapsedSeconds: elapsedSec,
        progress: Math.min(elapsedMs / DOWNLOAD_WINDOW_MS, 0.99)
      });
    }, 100);

    async function runStreamWorker(workerId) {
      let requestBytes = mode === 'multi' ? 8 * 1024 * 1024 : 14 * 1024 * 1024;
      let iterations = 0;

      while (!windowController.signal.aborted && !signal.aborted && totalBytes < MAX_DOWNLOAD_BYTES_CAP && iterations < 10) {
        iterations++;
        const sep = server.downloadUrl.includes('?') ? '&' : '?';
        const url = server.supportsBytesParam
          ? `${server.downloadUrl}${sep}bytes=${requestBytes}&w=${workerId}_${iterations}_${Date.now()}`
          : `${server.downloadUrl}${sep}w=${workerId}_${iterations}_${Date.now()}`;

        let response;
        try {
          response = await fetch(url, { cache: 'no-store', signal: windowController.signal });
        } catch (err) {
          if (windowController.signal.aborted || signal.aborted) return;
          throw err;
        }

        if (!response.ok || !response.body) {
          throw new Error(`Download HTTP ${response.status}`);
        }

        const reader = response.body.getReader();
        try {
          while (!windowController.signal.aborted && !signal.aborted) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value) {
              totalBytes += value.length;
              if (totalBytes >= MAX_DOWNLOAD_BYTES_CAP) {
                windowController.abort();
                break;
              }
            }
          }
        } catch (err) {
          if (!windowController.signal.aborted && !signal.aborted) throw err;
        } finally {
          reader.cancel().catch(() => {});
        }

        if (performance.now() - startTime < DOWNLOAD_WINDOW_MS * 0.75) {
          requestBytes = Math.min(requestBytes * 2, 32 * 1024 * 1024);
        }
      }
    }

    try {
      const workers = [];
      for (let w = 0; w < streamCount; w++) {
        workers.push(
          runStreamWorker(w).catch(err => {
            if (!firstFatalError) firstFatalError = err;
          })
        );
      }
      await Promise.all(workers);
    } finally {
      clearTimeout(windowTimer);
      clearInterval(sampleInterval);
      signal.removeEventListener('abort', onMasterAbort);
    }

    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (totalBytes === 0 && firstFatalError) throw new Error(`Download failed: ${firstFatalError.message}`);
    if (totalBytes === 0) throw new Error('Download transfer completed with 0 bytes received.');

    const totalMs = Math.max(performance.now() - startTime, 50);
    let sustainedMbps;

    if (warmupMark && totalMs - warmupMark.t >= 600 && totalBytes > warmupMark.bytes) {
      const steadySec = (totalMs - warmupMark.t) / 1000;
      sustainedMbps = ((totalBytes - warmupMark.bytes) * 8) / (steadySec * 1_000_000);
    } else {
      sustainedMbps = (totalBytes * 8) / ((totalMs / 1000) * 1_000_000);
    }

    onProgress?.({
      liveSpeedMbps: sustainedMbps,
      totalBytes,
      elapsedSeconds: totalMs / 1000,
      progress: 1
    });

    return {
      mbps: sustainedMbps,
      peakMbps: Math.max(peakLiveMbps, sustainedMbps),
      totalBytes,
      buckets: steadyBuckets
    };
  }

  function getUploadBlob(byteLength) {
    const MAX_POOL = 4 * 1024 * 1024;
    if (!cachedUploadSource) {
      const block = new Uint8Array(64 * 1024);
      if (window.crypto && window.crypto.getRandomValues) {
        window.crypto.getRandomValues(block);
      }
      const chunks = [];
      for (let i = 0; i < MAX_POOL / block.length; i++) {
        chunks.push(block);
      }
      cachedUploadSource = new Blob(chunks, { type: 'application/octet-stream' });
    }
    return cachedUploadSource.slice(0, Math.min(byteLength, MAX_POOL), 'application/octet-stream');
  }

  /**
   * Stage 5: Adaptive multi-chunk server-acknowledged upload engine.
   */
  async function testUpload(server, mode, signal, onProgress) {
    async function sendChunk(sizeBytes, parentSignal) {
      const chunkController = new AbortController();
      const onParentAbort = () => chunkController.abort();
      parentSignal.addEventListener('abort', onParentAbort, { once: true });
      const timeout = setTimeout(() => chunkController.abort(), 12000);

      const blob = getUploadBlob(sizeBytes);
      const t0 = performance.now();
      try {
        const sep = server.uploadUrl.includes('?') ? '&' : '?';
        const res = await fetch(`${server.uploadUrl}${sep}t=${Date.now()}_${Math.random()}`, {
          method: 'POST',
          body: blob,
          cache: 'no-store',
          signal: chunkController.signal
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const dtSec = Math.max((performance.now() - t0) / 1000, 0.005);
        return { bytes: sizeBytes, dtSec };
      } finally {
        clearTimeout(timeout);
        parentSignal.removeEventListener('abort', onParentAbort);
      }
    }

    const WARMUP_BYTES = 128 * 1024;
    const warmupRes = await sendChunk(WARMUP_BYTES, signal);
    const estMbps = (warmupRes.bytes * 8) / (warmupRes.dtSec * 1_000_000);

    let chunkSize = 512 * 1024;
    if (estMbps < 4) chunkSize = 256 * 1024;
    else if (estMbps < 20) chunkSize = 512 * 1024;
    else if (estMbps < 80) chunkSize = 1.5 * 1024 * 1024;
    else chunkSize = 3 * 1024 * 1024;

    const concurrency = mode === 'multi' ? (estMbps > 35 ? 3 : 2) : 1;

    const windowController = new AbortController();
    const onMasterAbort = () => windowController.abort();
    signal.addEventListener('abort', onMasterAbort, { once: true });

    const startTime = performance.now();
    let totalAckBytes = 0;
    const ackHistory = [];
    let peakLiveMbps = 0;
    let firstFatalError = null;

    const windowTimer = setTimeout(() => {
      windowController.abort();
    }, UPLOAD_WINDOW_MS);

    const uiInterval = setInterval(() => {
      const elapsedMs = performance.now() - startTime;
      const elapsedSec = Math.max(elapsedMs / 1000, 0.05);

      const cutoff = elapsedMs - 1400;
      let windowBytes = 0;
      for (let i = ackHistory.length - 1; i >= 0; i--) {
        if (ackHistory[i].tMs >= cutoff) windowBytes += ackHistory[i].bytes;
      }

      let liveMbps = (totalAckBytes * 8) / (elapsedSec * 1_000_000);
      if (ackHistory.length >= 2 && windowBytes > 0) {
        const wDur = Math.max((elapsedMs - Math.max(cutoff, 0)) / 1000, 0.35);
        liveMbps = (windowBytes * 8) / (wDur * 1_000_000);
      }

      if (liveMbps > peakLiveMbps) peakLiveMbps = liveMbps;

      if (totalAckBytes > 0) {
        onProgress?.({
          liveSpeedMbps: liveMbps,
          totalBytes: totalAckBytes,
          elapsedSeconds: elapsedSec,
          progress: Math.min(elapsedMs / UPLOAD_WINDOW_MS, 0.99)
        });
      }
    }, 150);

    async function uploadWorker() {
      const MAX_UPLOAD_BYTES_CAP = 400 * 1024 * 1024;
      let chunksSent = 0;
      while (!windowController.signal.aborted && !signal.aborted && totalAckBytes < MAX_UPLOAD_BYTES_CAP && chunksSent < 120) {
        chunksSent++;
        try {
          const ack = await sendChunk(chunkSize, windowController.signal);
          totalAckBytes += ack.bytes;
          const nowMs = performance.now() - startTime;
          ackHistory.push({ tMs: nowMs, bytes: ack.bytes });

          const instantMbps = (totalAckBytes * 8) / (Math.max(nowMs / 1000, 0.05) * 1_000_000);
          if (instantMbps > peakLiveMbps) peakLiveMbps = instantMbps;
        } catch (err) {
          if (windowController.signal.aborted || signal.aborted) return;
          throw err;
        }
      }
    }

    try {
      const workers = [];
      for (let w = 0; w < concurrency; w++) {
        workers.push(
          uploadWorker().catch(err => {
            if (!firstFatalError) firstFatalError = err;
          })
        );
      }
      await Promise.all(workers);
    } finally {
      clearTimeout(windowTimer);
      clearInterval(uiInterval);
      signal.removeEventListener('abort', onMasterAbort);
    }

    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    if (totalAckBytes === 0 && firstFatalError) throw new Error(`Upload failed: ${firstFatalError.message}`);

    const totalSec = Math.max((performance.now() - startTime) / 1000, 0.1);
    const sustainedMbps = totalAckBytes > 0
      ? (totalAckBytes * 8) / (totalSec * 1_000_000)
      : estMbps;

    const finalBytes = totalAckBytes > 0 ? totalAckBytes : WARMUP_BYTES;

    onProgress?.({
      liveSpeedMbps: sustainedMbps,
      totalBytes: finalBytes,
      elapsedSeconds: totalSec,
      progress: 1
    });

    return {
      mbps: sustainedMbps,
      peakMbps: Math.max(peakLiveMbps, sustainedMbps),
      totalBytes: finalBytes
    };
  }

  function computeStabilityScore(pingStats, dlBuckets) {
    if (!pingStats || !Number.isFinite(pingStats.ping) || pingStats.ping <= 0) return null;

    let penalty = 0;
    if (pingStats.jitter !== null) {
      const jitterRatio = pingStats.jitter / Math.max(pingStats.ping, 5);
      penalty += Math.min(jitterRatio * 35, 45);
    }
    if (Number.isFinite(pingStats.lossPct) && pingStats.lossPct > 0) {
      penalty += Math.min(pingStats.lossPct * 2.5, 40);
    }
    if (Array.isArray(dlBuckets) && dlBuckets.length >= 3) {
      const mean = dlBuckets.reduce((a, b) => a + b, 0) / dlBuckets.length;
      if (mean > 0) {
        const variance = dlBuckets.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / dlBuckets.length;
        const cov = Math.sqrt(variance) / mean;
        penalty += Math.min(cov * 45, 40);
      }
    }

    const score = Math.max(5, Math.min(100, Math.round(100 - penalty)));
    let label = 'Steady';
    if (score < 65) label = 'Variable';
    else if (score < 85) label = 'Moderate';

    return { score, label };
  }

  /* ========================================================================
     10. 7-Stage UI Orchestration
     ======================================================================== */
  function updateStepper(activeStep) {
    const stepper = document.getElementById('stage-stepper');
    if (!stepper) return;

    const activeIdx = STAGE_ORDER.indexOf(activeStep);
    stepper.querySelectorAll('.step-item').forEach(item => {
      const step = item.getAttribute('data-step');
      const idx = STAGE_ORDER.indexOf(step);
      item.classList.remove('active', 'done');
      if (activeStep === 'done') {
        item.classList.add('done');
      } else if (activeIdx >= 0) {
        if (idx < activeIdx) item.classList.add('done');
        else if (idx === activeIdx) item.classList.add('active');
      }
    });
  }

  function setConsolePhase(phase, statusText, badgeText, progressPct, progressLabel, stepKey = null) {
    state.phase = phase;
    const frame = document.getElementById('console-frame');
    const stage = document.getElementById('gauge-stage');
    const badge = document.getElementById('phase-badge');
    const statusEl = document.getElementById('phase-status-text');
    const pill = document.getElementById('readout-mode-pill');
    const fill = document.getElementById('phase-progress-fill');
    const pStage = document.getElementById('progress-stage-label');
    const pPct = document.getElementById('progress-percent-label');

    if (frame) frame.setAttribute('data-state', phase);
    if (badge) badge.textContent = badgeText;
    if (statusEl) statusEl.textContent = statusText;
    if (fill) fill.style.width = `${Math.max(0, Math.min(100, progressPct))}%`;
    if (pStage) pStage.textContent = progressLabel;
    if (pPct) pPct.textContent = `${Math.round(progressPct)}%`;

    updateStepper(stepKey);

    if (stage) {
      stage.classList.remove('is-active', 'is-ping', 'is-completed');
      if (phase === 'ping' || phase === 'init') stage.classList.add('is-ping');
      if (phase === 'download' || phase === 'upload') stage.classList.add('is-active');
      if (phase === 'completed') stage.classList.add('is-completed');
    }

    if (pill) {
      if (phase === 'idle') pill.textContent = 'Idle';
      else if (phase === 'init') pill.textContent = 'Initializing';
      else if (phase === 'ping') pill.textContent = 'Latency';
      else if (phase === 'jitter') pill.textContent = 'Jitter';
      else if (phase === 'download') pill.textContent = 'Live Download';
      else if (phase === 'upload') pill.textContent = 'Live Upload';
      else if (phase === 'calc') pill.textContent = 'Calculating';
      else if (phase === 'completed') pill.textContent = 'Final Download';
      else if (phase === 'cancelled') pill.textContent = 'Cancelled';
      else if (phase === 'error') pill.textContent = 'Error';
    }
  }

  function toggleTestingControls(isRunning) {
    const runBtn = document.getElementById('run-test-btn');
    const runLabel = document.getElementById('run-btn-label');
    const cancelBtn = document.getElementById('cancel-test-btn');
    const serverSelect = document.getElementById('server-select');
    const modeBtns = document.querySelectorAll('.segment-btn');

    if (runBtn) runBtn.disabled = isRunning;
    if (serverSelect) serverSelect.disabled = isRunning;
    modeBtns.forEach(b => { b.disabled = isRunning; });

    if (cancelBtn) cancelBtn.classList.toggle('hidden', !isRunning);
    if (runLabel) {
      runLabel.textContent = isRunning
        ? 'Testing...'
        : state.phase === 'completed'
          ? 'Retest'
          : 'Start Test';
    }

    updateNavbarConnectionStatus(isRunning ? 'testing' : null);
  }

  function resetMetricCards() {
    ['card-download', 'card-upload', 'card-ping', 'card-jitter'].forEach(id => {
      document.getElementById(id)?.classList.remove('active', 'completed');
    });
    ['download-state-tag', 'upload-state-tag', 'ping-state-tag', 'jitter-state-tag'].forEach(id => {
      document.getElementById(id)?.classList.add('hidden');
    });

    setText('download-value', '—');
    setText('upload-value', '—');
    setText('ping-value', '—');
    setText('jitter-value', '—');
    setText('jitter-unit', 'ms');
    setText('download-desc', 'Ready to test');
    setText('upload-desc', 'Ready to test');
    setText('ping-desc', 'Round-trip latency');
    setText('jitter-desc', 'RFC-1889 variance');
    setText('loss-value', 'N/A');
    setText('loss-unit', '');
    setText('stability-value', 'N/A');

    state.downloadSamples = [];
    state.uploadSamples = [];
    LiveChart.draw();
  }

  async function runSpeedTest() {
    if (state.activeAbortController) return;

    const server = getActiveServer();
    const mode = state.streamMode;
    const masterController = new AbortController();
    state.activeAbortController = masterController;
    const signal = masterController.signal;

    hideError();
    resetMetricCards();
    toggleTestingControls(true);
    updateGauge(0, 'none', true);

    const testStartPerf = performance.now();

    try {
      // STAGE 1: Initializing connection
      setConsolePhase('init', 'Initializing connection...', 'Stage 1/7', 4, `Connecting to ${server.displayName}`, 'init');
      await initializeConnection(server, signal);
      await sleepWithSignal(180, signal);

      // STAGE 2: Measuring latency
      setConsolePhase('ping', 'Measuring latency...', 'Stage 2/7', 10, 'Probing round-trip latency', 'ping');
      document.getElementById('card-ping')?.classList.add('active');
      document.getElementById('ping-state-tag')?.classList.remove('hidden');

      const pingStats = await testLatencyProbes(server, signal, p => {
        setText('ping-value', p.avgRtt.toFixed(1));
        setText('ping-desc', `Probe ${p.probeIndex}/${p.totalProbes} (${p.latestRtt.toFixed(1)} ms)`);
        const pct = 10 + (p.probeIndex / p.totalProbes) * 12;
        setConsolePhase('ping', 'Measuring latency...', 'Stage 2/7', pct, `Latency probe ${p.probeIndex}/${p.totalProbes}`, 'ping');
      });

      document.getElementById('card-ping')?.classList.remove('active');
      document.getElementById('card-ping')?.classList.add('completed');
      document.getElementById('ping-state-tag')?.classList.add('hidden');
      setText('ping-value', pingStats.ping.toFixed(1));
      setText('ping-desc', `Min ${pingStats.minPing.toFixed(1)} / Max ${pingStats.maxPing.toFixed(1)} ms`);

      // STAGE 3: Measuring jitter
      setConsolePhase('jitter', 'Measuring jitter...', 'Stage 3/7', 24, 'Analyzing RTT variance', 'jitter');
      document.getElementById('card-jitter')?.classList.add('active');
      document.getElementById('jitter-state-tag')?.classList.remove('hidden');
      await sleepWithSignal(220, signal);

      if (pingStats.jitter !== null) {
        setText('jitter-value', pingStats.jitter.toFixed(1));
        setText('jitter-unit', 'ms');
        setText('jitter-desc', `${pingStats.rtts.length} probes sampled`);
      } else {
        setText('jitter-value', 'N/A');
        setText('jitter-unit', '');
        setText('jitter-desc', 'Insufficient samples');
      }
      setText('loss-value', pingStats.lossPct.toFixed(1));
      setText('loss-unit', '%');

      document.getElementById('card-jitter')?.classList.remove('active');
      document.getElementById('card-jitter')?.classList.add('completed');
      document.getElementById('jitter-state-tag')?.classList.add('hidden');

      // STAGE 4: Testing download speed
      setConsolePhase('download', 'Testing download speed...', 'Stage 4/7', 28, 'Streaming download payload', 'download');
      document.getElementById('card-download')?.classList.add('active');
      const dlTag = document.getElementById('download-state-tag');
      if (dlTag) {
        dlTag.textContent = 'Live';
        dlTag.classList.remove('hidden');
      }

      const dlStats = await testDownload(server, mode, signal, p => {
        updateGauge(p.liveSpeedMbps, 'down', false);
        setText('download-value', formatSpeed(p.liveSpeedMbps));
        setText('download-desc', `Live · ${formatBytes(p.totalBytes)} received`);

        state.downloadSamples.push({ t: p.elapsedSeconds, mbps: p.liveSpeedMbps });
        LiveChart.draw();

        const pct = 28 + p.progress * 34;
        setConsolePhase('download', 'Testing download speed...', 'Stage 4/7', pct, `Download (${mode === 'multi' ? 'Multi' : 'Single'})`, 'download');
      });

      document.getElementById('card-download')?.classList.remove('active');
      document.getElementById('card-download')?.classList.add('completed');
      if (dlTag) dlTag.textContent = 'Final';
      setText('download-value', formatSpeed(dlStats.mbps));
      setText('download-desc', `${formatBytes(dlStats.totalBytes)} received`);

      updateGauge(0, 'up', false);
      await sleepWithSignal(320, signal);

      // STAGE 5: Testing upload speed
      setConsolePhase('upload', 'Testing upload speed...', 'Stage 5/7', 64, 'Uploading test chunks', 'upload');
      document.getElementById('card-upload')?.classList.add('active');
      const ulTag = document.getElementById('upload-state-tag');
      if (ulTag) {
        ulTag.textContent = 'Live';
        ulTag.classList.remove('hidden');
      }

      const ulStats = await testUpload(server, mode, signal, p => {
        updateGauge(p.liveSpeedMbps, 'up', false);
        setText('upload-value', formatSpeed(p.liveSpeedMbps));
        setText('upload-desc', `Live · ${formatBytes(p.totalBytes)} sent`);

        state.uploadSamples.push({ t: p.elapsedSeconds, mbps: p.liveSpeedMbps });
        LiveChart.draw();

        const pct = 64 + p.progress * 30;
        setConsolePhase('upload', 'Testing upload speed...', 'Stage 5/7', pct, `Upload (${mode === 'multi' ? 'Multi' : 'Single'})`, 'upload');
      });

      document.getElementById('card-upload')?.classList.remove('active');
      document.getElementById('card-upload')?.classList.add('completed');
      if (ulTag) ulTag.textContent = 'Final';
      setText('upload-value', formatSpeed(ulStats.mbps));
      setText('upload-desc', `${formatBytes(ulStats.totalBytes)} uploaded`);

      // STAGE 6: Calculating results
      setConsolePhase('calc', 'Calculating results...', 'Stage 6/7', 96, 'Computing steady-state metrics', 'calc');
      const stability = computeStabilityScore(pingStats, dlStats.buckets);
      if (stability) {
        setText('stability-value', `${stability.score}% · ${stability.label}`);
      }
      await sleepWithSignal(200, signal);

      const durationSec = (performance.now() - testStartPerf) / 1000;
      const completedAt = new Date().toISOString();

      const resultEntry = {
        id: `${completedAt}_${Math.random().toString(36).slice(2, 7)}`,
        timestamp: completedAt,
        target: server.displayName,
        serverId: server.id,
        mode,
        ping: Number(pingStats.ping.toFixed(1)),
        minPing: Number(pingStats.minPing.toFixed(1)),
        maxPing: Number(pingStats.maxPing.toFixed(1)),
        jitter: pingStats.jitter !== null ? Number(pingStats.jitter.toFixed(1)) : null,
        loss: Number(pingStats.lossPct.toFixed(1)),
        failedProbes: pingStats.failedProbes,
        totalProbes: pingStats.totalMeasuredProbes,
        stability: stability ? stability.score : null,
        stabilityLabel: stability ? stability.label : null,
        download: Number(dlStats.mbps.toFixed(2)),
        downloadPeak: Number(dlStats.peakMbps.toFixed(2)),
        upload: Number(ulStats.mbps.toFixed(2)),
        uploadPeak: Number(ulStats.peakMbps.toFixed(2)),
        durationSec: Number(durationSec.toFixed(1)),
        status: 'Completed'
      };

      state.lastResult = resultEntry;
      saveHistoryResult(resultEntry);

      // STAGE 7: Displaying final results
      setConsolePhase('completed', 'Final results ready', 'Complete', 100, `Completed in ${durationSec.toFixed(1)}s`, 'done');
      updateGauge(dlStats.mbps, 'down', dlStats.mbps > 1000);

      const speedNumEl = document.getElementById('speed-number');
      if (speedNumEl) {
        speedNumEl.classList.remove('pop');
        void speedNumEl.offsetWidth;
        speedNumEl.classList.add('pop');
      }

      renderResultsDashboard(resultEntry);
      renderHistory();
      refreshConnectionDetails(completedAt);
      updateServerStatusBadge(server.id, true, pingStats.ping);
    } catch (err) {
      if (err.name === 'AbortError' || signal.aborted) {
        setConsolePhase('cancelled', 'Benchmark stopped by user', 'Cancelled', 0, 'Stopped', null);
        updateGauge(0, 'none', false);
      } else {
        console.error('SpeedTest error:', err);
        setConsolePhase('error', err.message || 'Benchmark failed', 'Error', 0, 'Failed', null);
        updateGauge(0, 'none', false);
        showError(err.message || 'Unable to complete benchmark.', true);
        updateServerStatusBadge(server.id, false);
      }
    } finally {
      state.activeAbortController = null;
      toggleTestingControls(false);
    }
  }

  function cancelSpeedTest() {
    if (state.activeAbortController) {
      state.activeAbortController.abort();
    }
  }

  /* ========================================================================
     11. Results Report, Threshold Classification & Export
     ======================================================================== */
  function classifyConnectionQuality(res) {
    const t = state.settings.thresholds;
    const dl = res.download ?? 0;
    const ul = res.upload ?? 0;
    const ping = res.ping ?? 999;

    if (dl >= t.excellent.down && ul >= t.excellent.up && ping <= t.excellent.ping) {
      return { label: 'Excellent', tierClass: '', detail: `>= ${t.excellent.down} Mbps down, >= ${t.excellent.up} Mbps up, <= ${t.excellent.ping} ms` };
    }
    if (dl >= t.veryGood.down && ul >= t.veryGood.up && ping <= t.veryGood.ping) {
      return { label: 'Very Good', tierClass: '', detail: `>= ${t.veryGood.down} Mbps down, >= ${t.veryGood.up} Mbps up, <= ${t.veryGood.ping} ms` };
    }
    if (dl >= t.good.down && ul >= t.good.up && ping <= t.good.ping) {
      return { label: 'Good', tierClass: '', detail: `>= ${t.good.down} Mbps down, >= ${t.good.up} Mbps up, <= ${t.good.ping} ms` };
    }
    if (dl >= t.average.down && ul >= t.average.up && ping <= t.average.ping) {
      return { label: 'Average', tierClass: 'tier-warning', detail: `>= ${t.average.down} Mbps down, >= ${t.average.up} Mbps up, <= ${t.average.ping} ms` };
    }
    return {
      label: 'Needs Improvement',
      tierClass: 'tier-error',
      detail: `Below Average threshold (${t.average.down}/${t.average.up} Mbps, ${t.average.ping} ms)`
    };
  }

  function evaluateActivities(res) {
    const dl = res.download ?? 0;
    const ul = res.upload ?? 0;
    const ping = res.ping ?? 999;
    const jitter = res.jitter ?? 0;

    let streaming = { level: 'limited', label: 'Limited', bars: 1, hint: '< 10 Mbps (SD/HD only)' };
    if (dl >= 60) streaming = { level: 'optimal', label: 'Optimal', bars: 5, hint: 'Multiple 4K streams' };
    else if (dl >= 25) streaming = { level: 'good', label: 'Good', bars: 4, hint: 'Single 4K UHD stream' };
    else if (dl >= 10) streaming = { level: 'fair', label: 'Fair', bars: 3, hint: '1080p HD streaming' };

    let gaming = { level: 'limited', label: 'Limited', bars: 1, hint: 'High latency (> 120 ms)' };
    if (ping <= 28 && jitter <= 8) gaming = { level: 'optimal', label: 'Optimal', bars: 5, hint: 'Low latency & jitter' };
    else if (ping <= 55 && jitter <= 18) gaming = { level: 'good', label: 'Good', bars: 4, hint: 'Responsive play' };
    else if (ping <= 95) gaming = { level: 'fair', label: 'Fair', bars: 3, hint: 'Casual sessions' };

    let conf = { level: 'limited', label: 'Limited', bars: 1, hint: 'Low upload (< 2 Mbps)' };
    if (ul >= 15 && dl >= 15 && ping <= 45) conf = { level: 'optimal', label: 'Optimal', bars: 5, hint: 'Multi-party HD video' };
    else if (ul >= 5 && dl >= 8 && ping <= 80) conf = { level: 'good', label: 'Good', bars: 4, hint: 'Reliable HD calls' };
    else if (ul >= 2) conf = { level: 'fair', label: 'Fair', bars: 3, hint: 'Standard calls' };

    let browsing = { level: 'limited', label: 'Limited', bars: 2, hint: '< 3 Mbps sustained' };
    if (dl >= 25 && ping <= 50) browsing = { level: 'optimal', label: 'Optimal', bars: 5, hint: 'Instant page loads' };
    else if (dl >= 10 && ping <= 90) browsing = { level: 'good', label: 'Good', bars: 4, hint: 'Smooth browsing' };
    else if (dl >= 3) browsing = { level: 'fair', label: 'Fair', bars: 3, hint: 'Everyday web use' };

    let downloads = { level: 'limited', label: 'Limited', bars: 1, hint: '1 GB file > 13 min' };
    if (dl >= 150) downloads = { level: 'optimal', label: 'Optimal', bars: 5, hint: `1 GB in ~${Math.max(1, Math.round(8000 / dl))}s` };
    else if (dl >= 50) downloads = { level: 'good', label: 'Good', bars: 4, hint: `1 GB in ~${Math.round(8000 / dl)}s` };
    else if (dl >= 15) downloads = { level: 'fair', label: 'Fair', bars: 3, hint: `1 GB in ~${(8000 / dl / 60).toFixed(1)} min` };

    return {
      'act-streaming': streaming,
      'act-gaming': gaming,
      'act-conferencing': conf,
      'act-browsing': browsing,
      'act-downloads': downloads
    };
  }

  function renderResultsDashboard(res) {
    const section = document.getElementById('results-dashboard');
    if (!section || !res) return;

    section.classList.remove('hidden');

    const quality = classifyConnectionQuality(res);
    const badgeBox = document.getElementById('quality-badge-box');
    if (badgeBox) {
      badgeBox.classList.remove('tier-warning', 'tier-error');
      if (quality.tierClass) badgeBox.classList.add(quality.tierClass);
    }
    setText('quality-rating-label', quality.label);
    setText('quality-rating-detail', quality.detail);

    setText('res-download', formatSpeed(res.download));
    setText('res-download-peak', `Peak: ${formatSpeed(res.downloadPeak)} Mbps`);
    setText('res-upload', formatSpeed(res.upload));
    setText('res-upload-peak', `Peak: ${formatSpeed(res.uploadPeak)} Mbps`);
    setText('res-ping', res.ping !== null ? res.ping.toFixed(1) : 'N/A');
    setText('res-ping-range', res.minPing !== undefined ? `Min ${res.minPing} / Max ${res.maxPing} ms` : 'Min/Max: N/A');
    setText('res-jitter', res.jitter !== null ? `${res.jitter.toFixed(1)} ms` : 'N/A');
    setText('res-loss', res.loss !== null ? `${res.loss.toFixed(1)}%` : 'N/A');
    setText('res-loss-detail', res.totalProbes ? `${res.failedProbes}/${res.totalProbes} probes failed` : 'HTTP probes');
    setText('res-duration', res.durationSec !== null ? `${res.durationSec}s` : 'N/A');
    setText('res-server-mode', res.mode === 'multi' ? 'Multi-Stream mode' : 'Single-Stream mode');
    setText('res-server', res.target);
    setText('res-timestamp', new Date(res.timestamp).toLocaleString());
    setText('res-stability', res.stability !== null ? `${res.stability}% (${res.stabilityLabel})` : 'N/A');

    const activityRatings = evaluateActivities(res);
    Object.entries(activityRatings).forEach(([cardId, data]) => {
      const card = document.getElementById(cardId);
      if (!card) return;
      card.setAttribute('data-level', data.level);
      const statusEl = card.querySelector('[data-status-label]');
      const hintEl = card.querySelector('[data-hint]');
      const bars = card.querySelectorAll('.workload-bars span');
      if (statusEl) statusEl.textContent = data.label;
      if (hintEl) hintEl.textContent = data.hint;
      bars.forEach((bar, idx) => bar.classList.toggle('filled', idx < data.bars));
    });
  }

  function buildSummaryText(res) {
    const quality = classifyConnectionQuality(res);
    return [
      'SpeedTest Summary',
      `Rating: ${quality.label}`,
      `Download: ${formatSpeed(res.download)} Mbps (Peak: ${formatSpeed(res.downloadPeak)} Mbps)`,
      `Upload: ${formatSpeed(res.upload)} Mbps (Peak: ${formatSpeed(res.uploadPeak)} Mbps)`,
      `Ping: ${res.ping} ms | Jitter: ${res.jitter !== null ? res.jitter + ' ms' : 'N/A'} | Probe Loss: ${res.loss !== null ? res.loss + '%' : 'N/A'}`,
      `Stability: ${res.stability !== null ? res.stability + '% (' + res.stabilityLabel + ')' : 'N/A'}`,
      `Server: ${res.target} (${res.mode === 'multi' ? 'Multi-Stream' : 'Single-Stream'})`,
      `Date: ${new Date(res.timestamp).toLocaleString()}`
    ].join('\n');
  }

  async function copyResultsToClipboard() {
    if (!state.lastResult) return;
    try {
      await navigator.clipboard.writeText(buildSummaryText(state.lastResult));
      showToast('Summary copied to clipboard');
      const lbl = document.getElementById('copy-results-label');
      if (lbl) {
        lbl.textContent = 'Copied';
        setTimeout(() => { lbl.textContent = 'Copy Summary'; }, 1800);
      }
    } catch {
      showToast('Clipboard unavailable');
    }
  }

  async function shareResults() {
    if (!state.lastResult) return;
    const text = buildSummaryText(state.lastResult);
    if (navigator.share) {
      try {
        await navigator.share({ title: 'SpeedTest Session Summary', text });
        return;
      } catch (err) {
        if (err.name === 'AbortError') return;
      }
    }
    await copyResultsToClipboard();
  }

  function downloadBenchmarkReport() {
    if (!state.lastResult) return;
    const quality = classifyConnectionQuality(state.lastResult);
    const payload = {
      platform: 'SpeedTest',
      generatedAt: new Date().toISOString(),
      qualityRating: quality.label,
      configuredThresholds: state.settings.thresholds,
      metrics: state.lastResult,
      environment: {
        browser: detectBrowserInfo(),
        os: detectOSInfo(),
        networkType: detectNetworkType(),
        ...(state.settings.showIpInfo && state.networkIdentity.ip ? { publicIp: state.networkIdentity.ip } : {})
      }
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `speedtest-report-${state.lastResult.timestamp.slice(0, 10)}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast('JSON report downloaded');
  }

  /* ========================================================================
     12. Server Selection & Reachability Checks
     ======================================================================== */
  function selectServer(serverId) {
    if (!TEST_SERVERS[serverId] || state.activeAbortController) return;
    state.serverId = serverId;

    const selectEl = document.getElementById('server-select');
    if (selectEl) selectEl.value = serverId;

    Object.keys(TEST_SERVERS).forEach(id => {
      const card = document.getElementById(`server-card-${id}`);
      const badge = document.getElementById(`badge-selected-${id}`);
      const isSelected = id === serverId;
      if (card) {
        card.classList.toggle('selected', isSelected);
        card.setAttribute('aria-checked', String(isSelected));
      }
      if (badge) badge.classList.toggle('hidden', !isSelected);
    });

    refreshConnectionDetails(state.lastResult?.timestamp || null);
  }

  function updateServerStatusBadge(serverId, isOnline, rttMs = null) {
    const el = document.getElementById(`status-${serverId}`);
    const localHelp = document.getElementById('local-server-help');
    if (el) {
      el.classList.remove('online', 'offline');
      if (isOnline === true) {
        el.classList.add('online');
        el.textContent = Number.isFinite(rttMs) ? `Reachable (${rttMs.toFixed(0)} ms)` : 'Reachable';
      } else if (isOnline === false) {
        el.classList.add('offline');
        el.textContent = 'Unavailable';
      } else {
        el.textContent = 'Checking...';
      }
    }
    if (serverId === 'local' && localHelp) {
      localHelp.classList.toggle('hidden', isOnline !== false);
    }
  }

  async function verifyServerNode(serverId) {
    const server = TEST_SERVERS[serverId];
    if (!server) return false;
    updateServerStatusBadge(serverId, null);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_VERIFY_MS);
    const t0 = performance.now();
    try {
      const sep = server.pingUrl.includes('?') ? '&' : '?';
      const res = await fetch(`${server.pingUrl}${sep}verify=${Date.now()}`, {
        cache: 'no-store',
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const rtt = performance.now() - t0;
      updateServerStatusBadge(serverId, true, rtt);
      return true;
    } catch {
      updateServerStatusBadge(serverId, false);
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  async function verifyAllServers() {
    await Promise.all([verifyServerNode('cloudflare'), verifyServerNode('local')]);
  }

  /* ========================================================================
     13. History Table, Comparison & Trend Chart
     ======================================================================== */
  function renderHistory() {
    const allHistory = getHistory();
    const limit = state.settings.historyLimit;
    const sliced = allHistory.slice(0, limit);
    const sorted = state.historySort === 'oldest' ? [...sliced].reverse() : sliced;

    const emptyEl = document.getElementById('history-empty');
    const wrapEl = document.getElementById('history-table-wrap');
    const chartBox = document.getElementById('history-chart-box');
    const tbody = document.getElementById('history-tbody');
    const clearBtn = document.getElementById('clear-history-btn');

    if (clearBtn) clearBtn.disabled = allHistory.length === 0;

    if (sorted.length === 0) {
      emptyEl?.classList.remove('hidden');
      wrapEl?.classList.add('hidden');
      chartBox?.classList.add('hidden');
      tbody?.replaceChildren();
      renderComparisonPanel(allHistory);
      return;
    }

    emptyEl?.classList.add('hidden');
    wrapEl?.classList.remove('hidden');

    if (chartBox) {
      chartBox.classList.toggle('hidden', sorted.length < 2);
      if (sorted.length >= 2) HistoryChart.draw(sorted);
    }

    if (!tbody) return;
    const frag = document.createDocumentFragment();

    sorted.forEach(item => {
      const tr = document.createElement('tr');
      const isChecked = state.compareIds.includes(item.id);
      if (isChecked) tr.classList.add('compare-selected');

      const tdCheck = document.createElement('td');
      tdCheck.setAttribute('data-label', 'Compare');
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'compare-checkbox';
      cb.checked = isChecked;
      cb.setAttribute('aria-label', `Select run from ${new Date(item.timestamp).toLocaleString()} for comparison`);
      cb.addEventListener('change', () => toggleCompareSelection(item.id));
      tdCheck.appendChild(cb);
      tr.appendChild(tdCheck);

      const tdDate = document.createElement('td');
      tdDate.setAttribute('data-label', 'Date & Time');
      const dt = new Date(item.timestamp);
      tdDate.textContent = Number.isNaN(dt.getTime())
        ? item.timestamp
        : dt.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
      tr.appendChild(tdDate);

      const tdDl = document.createElement('td');
      tdDl.className = 'text-right';
      tdDl.setAttribute('data-label', 'Download');
      const dlSpan = document.createElement('span');
      dlSpan.className = 'history-speed-dl';
      dlSpan.textContent = item.download !== null ? formatSpeed(item.download) : 'N/A';
      tdDl.appendChild(dlSpan);
      if (item.download !== null) {
        const u = document.createElement('span');
        u.className = 'history-unit';
        u.textContent = ' Mbps';
        tdDl.appendChild(u);
      }
      tr.appendChild(tdDl);

      const tdUl = document.createElement('td');
      tdUl.className = 'text-right';
      tdUl.setAttribute('data-label', 'Upload');
      const ulSpan = document.createElement('span');
      ulSpan.className = 'history-speed-ul';
      ulSpan.textContent = item.upload !== null ? formatSpeed(item.upload) : 'N/A';
      tdUl.appendChild(ulSpan);
      if (item.upload !== null) {
        const u = document.createElement('span');
        u.className = 'history-unit';
        u.textContent = ' Mbps';
        tdUl.appendChild(u);
      }
      tr.appendChild(tdUl);

      const tdPing = document.createElement('td');
      tdPing.className = 'text-right';
      tdPing.setAttribute('data-label', 'Ping');
      tdPing.textContent = item.ping !== null ? `${item.ping.toFixed(1)} ms` : 'N/A';
      tr.appendChild(tdPing);

      const tdServer = document.createElement('td');
      tdServer.setAttribute('data-label', 'Server');
      const nodePill = document.createElement('span');
      const isLocal = item.serverId === 'local' || String(item.target).toLowerCase().includes('local');
      nodePill.className = `node-pill${isLocal ? ' local' : ''}`;
      nodePill.textContent = isLocal ? 'Local (3001)' : 'Cloudflare';
      tdServer.appendChild(nodePill);
      tr.appendChild(tdServer);

      const tdStatus = document.createElement('td');
      tdStatus.setAttribute('data-label', 'Status');
      const statusPill = document.createElement('span');
      statusPill.className = `status-pill ${item.status.toLowerCase()}`;
      statusPill.textContent = item.status;
      tdStatus.appendChild(statusPill);
      tr.appendChild(tdStatus);

      frag.appendChild(tr);
    });

    tbody.replaceChildren(frag);
    renderComparisonPanel(allHistory);
  }

  function toggleCompareSelection(id) {
    const idx = state.compareIds.indexOf(id);
    if (idx >= 0) {
      state.compareIds.splice(idx, 1);
    } else {
      if (state.compareIds.length >= 2) state.compareIds.shift();
      state.compareIds.push(id);
    }
    renderHistory();
  }

  function renderComparisonPanel(allHistory) {
    const compareBtn = document.getElementById('history-compare-btn');
    const banner = document.getElementById('comparison-banner');
    const grid = document.getElementById('comparison-grid');

    const validSelected = state.compareIds
      .map(id => allHistory.find(r => r.id === id))
      .filter(Boolean);

    if (compareBtn) {
      compareBtn.disabled = validSelected.length !== 2 && allHistory.length < 2;
      compareBtn.textContent = validSelected.length === 2 ? 'Comparing 2 Runs' : 'Compare Latest 2';
    }

    if (!banner || !grid) return;
    if (validSelected.length !== 2) {
      banner.classList.add('hidden');
      grid.replaceChildren();
      return;
    }

    const sortedPair = [...validSelected].sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
    const runA = sortedPair[0];
    const runB = sortedPair[1];

    banner.classList.remove('hidden');
    grid.replaceChildren();

    const dlDelta = (runB.download ?? 0) - (runA.download ?? 0);
    const ulDelta = (runB.upload ?? 0) - (runA.upload ?? 0);
    const pingDelta = (runB.ping ?? 0) - (runA.ping ?? 0);

    const cells = [
      {
        label: 'Runs Compared',
        main: `${new Date(runA.timestamp).toLocaleDateString()} vs ${new Date(runB.timestamp).toLocaleDateString()}`,
        deltaText: `${runA.target} -> ${runB.target}`,
        cls: 'neutral'
      },
      {
        label: 'Download Delta',
        main: `${formatSpeed(runB.download)} Mbps`,
        deltaText: `${dlDelta >= 0 ? '+' : ''}${dlDelta.toFixed(1)} Mbps vs earlier`,
        cls: dlDelta > 0.5 ? 'better' : dlDelta < -0.5 ? 'worse' : 'neutral'
      },
      {
        label: 'Upload Delta',
        main: `${formatSpeed(runB.upload)} Mbps`,
        deltaText: `${ulDelta >= 0 ? '+' : ''}${ulDelta.toFixed(1)} Mbps vs earlier`,
        cls: ulDelta > 0.5 ? 'better' : ulDelta < -0.5 ? 'worse' : 'neutral'
      },
      {
        label: 'Ping Delta',
        main: `${runB.ping !== null ? runB.ping.toFixed(1) : 'N/A'} ms`,
        deltaText: `${pingDelta >= 0 ? '+' : ''}${pingDelta.toFixed(1)} ms vs earlier`,
        cls: pingDelta < -1 ? 'better' : pingDelta > 1 ? 'worse' : 'neutral'
      }
    ];

    cells.forEach(c => {
      const div = document.createElement('div');
      div.className = 'compare-cell';
      const lbl = document.createElement('span');
      lbl.className = 'compare-cell-label';
      lbl.textContent = c.label;
      const main = document.createElement('span');
      main.className = 'compare-cell-main';
      main.textContent = c.main;
      const d = document.createElement('span');
      d.className = `compare-delta ${c.cls}`;
      d.textContent = c.deltaText;
      div.append(lbl, main, d);
      grid.appendChild(div);
    });
  }

  /* ========================================================================
     14. Settings Modal, Scroll-Spy & Mobile Nav
     ======================================================================== */
  function populateSettingsModal() {
    const showIp = document.getElementById('setting-show-ip');
    const highContrast = document.getElementById('setting-high-contrast');
    const historyLimit = document.getElementById('setting-history-limit');
    const t = state.settings.thresholds;

    if (showIp) showIp.checked = state.settings.showIpInfo;
    if (highContrast) highContrast.checked = state.settings.highContrast;
    if (historyLimit) historyLimit.value = String(state.settings.historyLimit);

    setNumInput('th-excellent-down', t.excellent.down);
    setNumInput('th-excellent-up', t.excellent.up);
    setNumInput('th-excellent-ping', t.excellent.ping);
    setNumInput('th-verygood-down', t.veryGood.down);
    setNumInput('th-verygood-up', t.veryGood.up);
    setNumInput('th-verygood-ping', t.veryGood.ping);
    setNumInput('th-good-down', t.good.down);
    setNumInput('th-good-up', t.good.up);
    setNumInput('th-good-ping', t.good.ping);
    setNumInput('th-average-down', t.average.down);
    setNumInput('th-average-up', t.average.up);
    setNumInput('th-average-ping', t.average.ping);
  }

  function setNumInput(id, val) {
    const el = document.getElementById(id);
    if (el) el.value = String(val);
  }

  function readNumInput(id, fallback) {
    const el = document.getElementById(id);
    const val = Number(el?.value);
    return Number.isFinite(val) && val > 0 ? val : fallback;
  }

  let lastFocusedBeforeModal = null;

  function openSettingsModal() {
    const modal = document.getElementById('settings-modal');
    if (!modal) return;
    lastFocusedBeforeModal = document.activeElement;
    populateSettingsModal();
    modal.classList.remove('hidden');
    document.getElementById('close-settings-btn')?.focus();
  }

  function closeSettingsModal() {
    const modal = document.getElementById('settings-modal');
    if (!modal) return;
    modal.classList.add('hidden');
    if (lastFocusedBeforeModal && typeof lastFocusedBeforeModal.focus === 'function') {
      lastFocusedBeforeModal.focus();
    }
  }

  function saveSettingsFromModal() {
    state.settings.showIpInfo = Boolean(document.getElementById('setting-show-ip')?.checked);
    state.settings.highContrast = Boolean(document.getElementById('setting-high-contrast')?.checked);
    const limitVal = Number(document.getElementById('setting-history-limit')?.value);
    state.settings.historyLimit = [10, 20, 30].includes(limitVal) ? limitVal : 10;

    state.settings.thresholds = {
      excellent: {
        down: readNumInput('th-excellent-down', DEFAULT_THRESHOLDS.excellent.down),
        up: readNumInput('th-excellent-up', DEFAULT_THRESHOLDS.excellent.up),
        ping: readNumInput('th-excellent-ping', DEFAULT_THRESHOLDS.excellent.ping)
      },
      veryGood: {
        down: readNumInput('th-verygood-down', DEFAULT_THRESHOLDS.veryGood.down),
        up: readNumInput('th-verygood-up', DEFAULT_THRESHOLDS.veryGood.up),
        ping: readNumInput('th-verygood-ping', DEFAULT_THRESHOLDS.veryGood.ping)
      },
      good: {
        down: readNumInput('th-good-down', DEFAULT_THRESHOLDS.good.down),
        up: readNumInput('th-good-up', DEFAULT_THRESHOLDS.good.up),
        ping: readNumInput('th-good-ping', DEFAULT_THRESHOLDS.good.ping)
      },
      average: {
        down: readNumInput('th-average-down', DEFAULT_THRESHOLDS.average.down),
        up: readNumInput('th-average-up', DEFAULT_THRESHOLDS.average.up),
        ping: readNumInput('th-average-ping', DEFAULT_THRESHOLDS.average.ping)
      }
    };

    saveSettings();
    applyTheme();
    const limitSel = document.getElementById('history-limit-select');
    if (limitSel) limitSel.value = String(state.settings.historyLimit);
    renderHistory();
    refreshConnectionDetails(state.lastResult?.timestamp || null);
    if (state.lastResult) renderResultsDashboard(state.lastResult);

    closeSettingsModal();
    showToast('Settings saved');
  }

  function initScrollSpyAndMobileMenu() {
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const mobileNav = document.getElementById('mobile-nav');
    const iconOpen = mobileMenuBtn?.querySelector('.menu-icon-open');
    const iconClose = mobileMenuBtn?.querySelector('.menu-icon-close');

    function setMobileMenu(open) {
      if (!mobileMenuBtn || !mobileNav) return;
      mobileMenuBtn.setAttribute('aria-expanded', String(open));
      mobileNav.classList.toggle('hidden', !open);
      iconOpen?.classList.toggle('hidden', open);
      iconClose?.classList.toggle('hidden', !open);
    }

    mobileMenuBtn?.addEventListener('click', () => {
      const expanded = mobileMenuBtn.getAttribute('aria-expanded') === 'true';
      setMobileMenu(!expanded);
    });

    document.querySelectorAll('.mobile-nav-link').forEach(link => {
      link.addEventListener('click', () => setMobileMenu(false));
    });

    const desktopMedia = window.matchMedia('(min-width: 861px)');
    const handleViewportChange = e => {
      if (e.matches) setMobileMenu(false);
    };
    if (desktopMedia.addEventListener) desktopMedia.addEventListener('change', handleViewportChange);
    else if (desktopMedia.addListener) desktopMedia.addListener(handleViewportChange);

    const sections = ['test', 'history', 'about']
      .map(id => document.getElementById(id))
      .filter(Boolean);

    if (typeof IntersectionObserver !== 'undefined' && sections.length) {
      const observer = new IntersectionObserver(entries => {
        entries.forEach(entry => {
          if (entry.isIntersecting) {
            const id = entry.target.id;
            document.querySelectorAll('[data-nav]').forEach(link => {
              link.classList.toggle('active', link.getAttribute('data-nav') === id);
            });
          }
        });
      }, { rootMargin: '-25% 0px -60% 0px' });

      sections.forEach(s => observer.observe(s));
    }
  }

  /* ========================================================================
     15. Bootstrap
     ======================================================================== */
  document.addEventListener('DOMContentLoaded', () => {
    applyTheme();
    initGaugeDial();
    updateGauge(0, 'none', true);
    LiveChart.init();
    HistoryChart.init();
    initScrollSpyAndMobileMenu();

    const limitSel = document.getElementById('history-limit-select');
    if (limitSel) limitSel.value = String(state.settings.historyLimit);

    updateNavbarConnectionStatus();
    window.addEventListener('online', () => updateNavbarConnectionStatus());
    window.addEventListener('offline', () => updateNavbarConnectionStatus());

    selectServer(state.serverId);
    renderHistory();
    verifyServerNode('cloudflare');

    document.getElementById('empty-start-btn')?.addEventListener('click', () => {
      document.getElementById('test')?.scrollIntoView({ behavior: state.reducedMotion ? 'auto' : 'smooth', block: 'start' });
      runSpeedTest();
    });

    document.getElementById('run-test-btn')?.addEventListener('click', runSpeedTest);
    document.getElementById('cancel-test-btn')?.addEventListener('click', cancelSpeedTest);
    document.getElementById('results-retest-btn')?.addEventListener('click', () => {
      document.getElementById('test')?.scrollIntoView({ behavior: state.reducedMotion ? 'auto' : 'smooth', block: 'start' });
      runSpeedTest();
    });

    document.getElementById('copy-results-btn')?.addEventListener('click', copyResultsToClipboard);
    document.getElementById('share-results-btn')?.addEventListener('click', shareResults);
    document.getElementById('download-report-btn')?.addEventListener('click', downloadBenchmarkReport);

    document.querySelectorAll('.segment-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (state.activeAbortController) return;
        const mode = btn.getAttribute('data-mode') === 'single' ? 'single' : 'multi';
        state.streamMode = mode;
        document.querySelectorAll('.segment-btn').forEach(b => {
          const active = b.getAttribute('data-mode') === mode;
          b.classList.toggle('active', active);
          b.setAttribute('aria-pressed', String(active));
        });
      });
    });

    document.getElementById('server-select')?.addEventListener('change', e => {
      selectServer(e.target.value);
      verifyServerNode(e.target.value);
    });

    document.querySelectorAll('.server-item').forEach(card => {
      const id = card.getAttribute('data-server-id');
      card.addEventListener('click', () => {
        selectServer(id);
        verifyServerNode(id);
      });
      card.addEventListener('keydown', e => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          selectServer(id);
          verifyServerNode(id);
        }
      });
    });

    document.getElementById('verify-servers-btn')?.addEventListener('click', verifyAllServers);
    document.getElementById('retry-local-btn')?.addEventListener('click', e => {
      e.stopPropagation();
      verifyServerNode('local');
    });

    document.getElementById('alert-close')?.addEventListener('click', hideError);
    document.getElementById('alert-retry-btn')?.addEventListener('click', runSpeedTest);
    document.getElementById('alert-switch-btn')?.addEventListener('click', () => {
      const next = state.serverId === 'cloudflare' ? 'local' : 'cloudflare';
      selectServer(next);
      verifyServerNode(next);
      hideError();
    });

    document.getElementById('toggle-privacy-btn')?.addEventListener('click', () => {
      state.settings.showIpInfo = !state.settings.showIpInfo;
      saveSettings();
      refreshConnectionDetails(state.lastResult?.timestamp || null);
    });

    document.querySelectorAll('.chart-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const view = tab.getAttribute('data-chart-view') || 'both';
        state.chartFilter = view;
        document.querySelectorAll('.chart-tab').forEach(t => {
          const active = t.getAttribute('data-chart-view') === view;
          t.classList.toggle('active', active);
          t.setAttribute('aria-selected', String(active));
        });
        LiveChart.draw();
      });
    });

    limitSel?.addEventListener('change', e => {
      state.settings.historyLimit = Number(e.target.value) || 10;
      saveSettings();
      renderHistory();
    });

    document.getElementById('history-sort-btn')?.addEventListener('click', () => {
      state.historySort = state.historySort === 'newest' ? 'oldest' : 'newest';
      setText('history-sort-label', state.historySort === 'newest' ? 'Newest' : 'Oldest');
      renderHistory();
    });

    document.getElementById('history-compare-btn')?.addEventListener('click', () => {
      const all = getHistory();
      if (all.length >= 2) {
        state.compareIds = [all[0].id, all[1].id];
        renderHistory();
      }
    });

    document.getElementById('close-comparison-btn')?.addEventListener('click', () => {
      state.compareIds = [];
      renderHistory();
    });

    const clearBtn = document.getElementById('clear-history-btn');
    const confirmGroup = document.getElementById('clear-confirm-inline');
    clearBtn?.addEventListener('click', () => {
      clearBtn.classList.add('hidden');
      confirmGroup?.classList.remove('hidden');
    });
    document.getElementById('cancel-clear-btn')?.addEventListener('click', () => {
      confirmGroup?.classList.add('hidden');
      clearBtn?.classList.remove('hidden');
    });
    document.getElementById('confirm-clear-btn')?.addEventListener('click', () => {
      confirmGroup?.classList.add('hidden');
      clearBtn?.classList.remove('hidden');
      clearHistoryStorage();
    });

    const modal = document.getElementById('settings-modal');
    document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsModal);
    document.getElementById('close-settings-btn')?.addEventListener('click', closeSettingsModal);
    document.getElementById('save-settings-btn')?.addEventListener('click', saveSettingsFromModal);
    document.getElementById('reset-thresholds-btn')?.addEventListener('click', () => {
      state.settings.thresholds = JSON.parse(JSON.stringify(DEFAULT_THRESHOLDS));
      populateSettingsModal();
      showToast('Thresholds reset to defaults');
    });
    modal?.addEventListener('click', e => {
      if (e.target === modal) closeSettingsModal();
    });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape' && modal && !modal.classList.contains('hidden')) {
        closeSettingsModal();
      }
    });
  });

  window.updateGauge = updateGauge;
})();
