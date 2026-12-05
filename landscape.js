/* The signal landscape is drawn once per size change, outside the measurement loop. */
(() => {
  const canvas = document.getElementById('signal-landscape');
  const ctx = canvas?.getContext('2d');
  if (!ctx) return;

  function draw() {
    const { width, height } = canvas.getBoundingClientRect();
    if (!width || !height) return;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * scale);
    canvas.height = Math.round(height * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);

    // Parallel ridges form a perspective mesh. Draw from the back towards the viewer.
    const rows = 100;
    const columns = 255;
    for (let row = 0; row < rows; row++) {
      const depth = row / (rows - 1);
      const rowY = 0.57 + depth * 0.60;
      for (let col = 0; col < columns; col++) {
        const u = col / (columns - 1);
        const x = u * 1.23 - 0.12 + (depth - 0.5) * 0.17;
        const ridge = 0.40 + 0.15 * Math.sin(8 * u - 0.75) + 0.072 * Math.cos(15 * u);
        const distance = (depth - ridge) / 0.19;
        const envelope = 0.16 + 0.38 * Math.exp(-Math.pow((u - 0.62) / 0.17, 2))
          + 0.24 * Math.exp(-Math.pow((u - 0.93) / 0.12, 2));
        const crest = Math.exp(-distance * distance);
        const swell = 0.075 * Math.sin(12 * u + depth * 5) * Math.cos(7 * depth - u);
        const y = rowY - envelope * crest - swell;
        const light = Math.min(1, 0.15 + 0.82 * crest + 0.12 * Math.cos(depth * 14 + u * 9));
        const fade = Math.max(0, Math.min(1, (x + 0.02) * 4));
        const alpha = fade * (0.24 + 0.68 * light) * (1 - 0.44 * depth);
        ctx.fillStyle = 'rgba(' + Math.round(112 + light * 113) + ',' +
          Math.round(67 + light * 121) + ',255,' + alpha + ')';
        const radius = (0.55 + depth * 0.6) * Math.max(0.72, Math.min(width / 710, 1.45));
        ctx.beginPath();
        ctx.arc(x * width, y * height, radius, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  draw();
  if ('ResizeObserver' in window) new ResizeObserver(draw).observe(canvas);
  else window.addEventListener('resize', draw);
})();
