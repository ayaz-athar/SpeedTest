const express = require('express');
const cors = require('cors');
const { Readable } = require('stream');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3001;

const DEFAULT_DOWNLOAD_BYTES = 25 * 1024 * 1024; // 25 MB default
const MAX_DOWNLOAD_BYTES = 100 * 1024 * 1024; // 100 MB safety cap
const MIN_DOWNLOAD_BYTES = 64 * 1024; // 64 KB minimum
const CHUNK_SIZE = 64 * 1024; // 64 KB chunks

// Pre-generate one incompressible random chunk buffer per server start to minimize CPU overhead during streaming
const RANDOM_CHUNK = crypto.randomBytes(CHUNK_SIZE);

// Middleware
app.use(cors({
  origin: '*',
  methods: ['GET', 'POST', 'HEAD', 'OPTIONS'],
  exposedHeaders: ['Content-Length', 'Cache-Control', 'Timing-Allow-Origin']
}));
app.use(express.json({ limit: '50mb' }));

// Disable caching and expose resource timing across all benchmark routes
app.use((req, res, next) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Timing-Allow-Origin', '*');
  next();
});

// Routes
app.get('/', (req, res) => {
  res.status(200).send('Speed test server running');
});

app.get('/ping', (req, res) => {
  res.status(200).end();
});

app.head('/ping', (req, res) => {
  res.status(200).end();
});

// Accept and discard uploaded data up to 50MB
app.post('/upload-test', express.raw({ limit: '50mb', type: '*/*' }), (req, res) => {
  res.status(200).end();
});

// Stream random binary data (defaults to 25MB; supports optional ?bytes= parameter)
app.get('/download-test', (req, res) => {
  const requested = Number.parseInt(req.query.bytes, 10);
  const totalBytes = Number.isFinite(requested)
    ? Math.min(Math.max(requested, MIN_DOWNLOAD_BYTES), MAX_DOWNLOAD_BYTES)
    : DEFAULT_DOWNLOAD_BYTES;

  let bytesSent = 0;

  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('Content-Length', totalBytes);

  const stream = new Readable({
    read() {
      if (bytesSent >= totalBytes) {
        this.push(null);
        return;
      }
      const remaining = totalBytes - bytesSent;
      const currentChunkSize = Math.min(remaining, CHUNK_SIZE);
      bytesSent += currentChunkSize;
      this.push(RANDOM_CHUNK.subarray(0, currentChunkSize));
    }
  });

  // Cleanly destroy stream only if client aborts before completion
  res.on('close', () => {
    if (!res.writableEnded) {
      stream.destroy();
    }
  });

  stream.pipe(res);
});

app.listen(PORT, () => {
  console.log(`SpeedTest server running on port ${PORT}`);
});

