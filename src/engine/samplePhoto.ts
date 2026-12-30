/**
 * Generates a crisp, realistic-feeling procedural landscape/garden terrace photo
 * directly on an HTML5 Canvas so "Try with a sample photo" works 100% offline.
 * Intentionally rendered slightly underexposed & softly hazy so the local
 * photo analyser suggests brightening it up and "Make it look better" shows
 * an immediately rewarding before/after transformation.
 */
export function createSamplePhotoCanvas(
  width = 1200,
  height = 840
): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return canvas;

  // 1. Late-afternoon coastal sky (slightly moody & dim so brightening shines)
  const skyGrad = ctx.createLinearGradient(0, 0, 0, height * 0.62);
  skyGrad.addColorStop(0, '#2C3E57');
  skyGrad.addColorStop(0.45, '#4A6178');
  skyGrad.addColorStop(0.8, '#7A838A');
  skyGrad.addColorStop(1, '#9E8D7B');
  ctx.fillStyle = skyGrad;
  ctx.fillRect(0, 0, width, height * 0.65);

  // Soft glowing sun disc near horizon
  const sunX = width * 0.72;
  const sunY = height * 0.34;
  const sunHalo = ctx.createRadialGradient(sunX, sunY, 12, sunX, sunY, width * 0.34);
  sunHalo.addColorStop(0, 'rgba(248, 224, 178, 0.72)');
  sunHalo.addColorStop(0.25, 'rgba(222, 185, 138, 0.32)');
  sunHalo.addColorStop(1, 'rgba(222, 185, 138, 0)');
  ctx.fillStyle = sunHalo;
  ctx.fillRect(0, 0, width, height * 0.65);

  // Layered sunlit clouds (each puff drawn in its own path for clean organic edges)
  const drawCloud = (cx: number, cy: number, rx: number, ry: number, alpha: number) => {
    ctx.save();
    ctx.fillStyle = `rgba(222, 216, 208, ${alpha})`;
    const puffs: [number, number, number, number][] = [
      [cx, cy, rx * 0.72, ry],
      [cx - rx * 0.52, cy + ry * 0.22, rx * 0.52, ry * 0.72],
      [cx + rx * 0.54, cy + ry * 0.18, rx * 0.58, ry * 0.76],
      [cx - rx * 0.18, cy - ry * 0.18, rx * 0.45, ry * 0.78],
    ];
    for (const [px, py, prx, pry] of puffs) {
      ctx.beginPath();
      ctx.ellipse(px, py, prx, pry, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  };
  drawCloud(width * 0.24, height * 0.2, 130, 32, 0.28);
  drawCloud(width * 0.52, height * 0.15, 170, 36, 0.22);
  drawCloud(width * 0.82, height * 0.24, 115, 26, 0.25);

  // 2. Distant rolling coastal mountains
  ctx.fillStyle = '#3A4A5B';
  ctx.beginPath();
  ctx.moveTo(0, height * 0.52);
  ctx.bezierCurveTo(
    width * 0.18,
    height * 0.35,
    width * 0.32,
    height * 0.42,
    width * 0.48,
    height * 0.49
  );
  ctx.bezierCurveTo(
    width * 0.64,
    height * 0.38,
    width * 0.84,
    height * 0.41,
    width,
    height * 0.48
  );
  ctx.lineTo(width, height * 0.62);
  ctx.lineTo(0, height * 0.62);
  ctx.closePath();
  ctx.fill();

  // Midground forested hills
  const hillGrad = ctx.createLinearGradient(0, height * 0.42, 0, height * 0.64);
  hillGrad.addColorStop(0, '#2B4039');
  hillGrad.addColorStop(1, '#1E2F29');
  ctx.fillStyle = hillGrad;
  ctx.beginPath();
  ctx.moveTo(0, height * 0.56);
  ctx.bezierCurveTo(
    width * 0.22,
    height * 0.44,
    width * 0.44,
    height * 0.55,
    width * 0.66,
    height * 0.51
  );
  ctx.bezierCurveTo(
    width * 0.82,
    height * 0.47,
    width * 0.92,
    height * 0.52,
    width,
    height * 0.5
  );
  ctx.lineTo(width, height * 0.68);
  ctx.lineTo(0, height * 0.68);
  ctx.closePath();
  ctx.fill();

  // 3. Calm shimmering lake/bay water
  const waterGrad = ctx.createLinearGradient(0, height * 0.54, 0, height * 0.72);
  waterGrad.addColorStop(0, '#3C4D5D');
  waterGrad.addColorStop(1, '#263440');
  ctx.fillStyle = waterGrad;
  ctx.fillRect(0, height * 0.55, width, height * 0.17);

  // Sun reflection ripples on water
  for (let i = 0; i < 28; i++) {
    const ry = height * 0.565 + i * 4.5;
    const rw = Math.max(12, 115 - i * 3 + Math.sin(i * 1.9) * 24);
    const rx = sunX - rw / 2 + Math.cos(i * 2.3) * 14;
    ctx.fillStyle = `rgba(225, 198, 152, ${0.26 - i * 0.007})`;
    ctx.fillRect(rx, ry, rw, 2);
  }

  // 4. Whitewashed stone garden cottage on left bank
  const cotX = width * 0.14;
  const cotY = height * 0.46;
  // Cottage body
  ctx.fillStyle = '#9D968A';
  ctx.fillRect(cotX, cotY, 138, 86);
  // Shaded side wall
  ctx.fillStyle = '#736D63';
  ctx.fillRect(cotX + 96, cotY, 42, 86);
  // Sloped terracotta tile roof
  ctx.fillStyle = '#6E3B2B';
  ctx.beginPath();
  ctx.moveTo(cotX - 12, cotY + 4);
  ctx.lineTo(cotX + 52, cotY - 38);
  ctx.lineTo(cotX + 148, cotY + 4);
  ctx.closePath();
  ctx.fill();
  // Warm lit windows
  ctx.fillStyle = '#C9A15C';
  ctx.fillRect(cotX + 20, cotY + 24, 24, 28);
  ctx.fillRect(cotX + 56, cotY + 24, 24, 28);
  ctx.strokeStyle = '#4B3E34';
  ctx.lineWidth = 2;
  ctx.strokeRect(cotX + 20, cotY + 24, 24, 28);
  ctx.strokeRect(cotX + 56, cotY + 24, 24, 28);
  // Arched wooden door
  ctx.fillStyle = '#4A3122';
  ctx.fillRect(cotX + 108, cotY + 40, 20, 46);

  // Cypress trees beside cottage
  const drawCypress = (tx: number, ty: number, h: number, w: number) => {
    ctx.fillStyle = '#1E3124';
    ctx.beginPath();
    ctx.ellipse(tx, ty - h * 0.45, w, h * 0.55, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#29402E';
    ctx.beginPath();
    ctx.ellipse(tx - w * 0.22, ty - h * 0.48, w * 0.55, h * 0.46, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  drawCypress(cotX - 24, cotY + 86, 130, 18);
  drawCypress(cotX + 162, cotY + 86, 112, 16);
  drawCypress(cotX + 186, cotY + 88, 92, 14);

  // 5. Foreground stone terrace & garden wall
  const floorGrad = ctx.createLinearGradient(0, height * 0.68, 0, height);
  floorGrad.addColorStop(0, '#4E473E');
  floorGrad.addColorStop(1, '#2D2823');
  ctx.fillStyle = floorGrad;
  ctx.fillRect(0, height * 0.69, width, height * 0.31);

  // Low stone balustrade wall
  ctx.fillStyle = '#6B6257';
  ctx.fillRect(0, height * 0.665, width, 28);
  ctx.fillStyle = '#7E7467';
  ctx.fillRect(0, height * 0.655, width, 12);

  // Flagstone joints
  ctx.strokeStyle = 'rgba(26, 22, 18, 0.35)';
  ctx.lineWidth = 2;
  for (let row = 0; row < 5; row++) {
    const y = height * 0.72 + row * 56;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
    for (let col = 0; col < 10; col++) {
      const x = col * 140 + (row % 2) * 70;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x - 18, y + 56);
      ctx.stroke();
    }
  }

  // 6. Terracotta flower pots & vibrant garden blooms (great test for colour & detail!)
  const drawFlowerPot = (px: number, py: number, scale: number) => {
    // Pot shadow
    ctx.fillStyle = 'rgba(15, 12, 10, 0.42)';
    ctx.beginPath();
    ctx.ellipse(px + 10 * scale, py + 58 * scale, 48 * scale, 12 * scale, 0, 0, Math.PI * 2);
    ctx.fill();

    // Terracotta pot body
    const potGrad = ctx.createLinearGradient(px - 36 * scale, py, px + 36 * scale, py);
    potGrad.addColorStop(0, '#8C4B32');
    potGrad.addColorStop(0.65, '#723A25');
    potGrad.addColorStop(1, '#4C2416');
    ctx.fillStyle = potGrad;
    ctx.beginPath();
    ctx.moveTo(px - 38 * scale, py - 8 * scale);
    ctx.lineTo(px + 38 * scale, py - 8 * scale);
    ctx.lineTo(px + 28 * scale, py + 56 * scale);
    ctx.lineTo(px - 28 * scale, py + 56 * scale);
    ctx.closePath();
    ctx.fill();

    // Pot rim
    ctx.fillStyle = '#9C563B';
    ctx.fillRect(px - 43 * scale, py - 18 * scale, 86 * scale, 14 * scale);

    // Foliage leaves
    const leafOffsets = [
      [-32, -34], [-18, -48], [0, -54], [20, -46], [34, -30],
      [-26, -24], [12, -32], [26, -20], [-8, -36],
    ];
    for (const [lx, ly] of leafOffsets) {
      ctx.fillStyle = '#2E4C2E';
      ctx.beginPath();
      ctx.ellipse(
        px + lx * scale,
        py + ly * scale,
        18 * scale,
        11 * scale,
        (lx / 40) * 0.6,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Blossoms (geraniums & marigolds)
    const blooms: [number, number, string][] = [
      [-24, -46, '#B53B38'],
      [-6, -62, '#C84B3E'],
      [18, -54, '#D6892B'],
      [30, -38, '#B83D43'],
      [4, -40, '#DF9F3A'],
      [-14, -34, '#C4533C'],
    ];
    for (const [bx, by, color] of blooms) {
      ctx.fillStyle = color;
      for (let p = 0; p < 5; p++) {
        const ang = (p / 5) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(
          px + (bx + Math.cos(ang) * 6) * scale,
          py + (by + Math.sin(ang) * 6) * scale,
          6.2 * scale,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.fillStyle = '#E6C265';
      ctx.beginPath();
      ctx.arc(px + bx * scale, py + by * scale, 3.2 * scale, 0, Math.PI * 2);
      ctx.fill();
    }
  };

  drawFlowerPot(width * 0.22, height * 0.78, 1.25);
  drawFlowerPot(width * 0.34, height * 0.81, 0.92);
  drawFlowerPot(width * 0.81, height * 0.77, 1.35);

  // 7. Bistro wooden table with ceramic teacup on right-center terrace
  const tx = width * 0.59;
  const ty = height * 0.76;
  ctx.fillStyle = 'rgba(15, 12, 10, 0.38)';
  ctx.beginPath();
  ctx.ellipse(tx, ty + 96, 95, 18, 0, 0, Math.PI * 2);
  ctx.fill();
  // Table leg
  ctx.fillStyle = '#36271D';
  ctx.fillRect(tx - 10, ty + 14, 20, 82);
  // Table top
  ctx.fillStyle = '#5D402D';
  ctx.beginPath();
  ctx.ellipse(tx, ty + 8, 104, 28, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#735039';
  ctx.beginPath();
  ctx.ellipse(tx, ty + 4, 100, 24, 0, 0, Math.PI * 2);
  ctx.fill();

  // Ceramic teacup & saucer
  ctx.fillStyle = '#B8B2A6';
  ctx.beginPath();
  ctx.ellipse(tx - 16, ty + 2, 26, 8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#C9C3B7';
  ctx.fillRect(tx - 30, ty - 20, 28, 20);
  ctx.beginPath();
  ctx.ellipse(tx - 16, ty - 20, 14, 4.5, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#4B2F1D';
  ctx.beginPath();
  ctx.ellipse(tx - 16, ty - 20, 11, 3.2, 0, 0, Math.PI * 2);
  ctx.fill();

  // Subtle dark/hazy photographic veil so Easy Mode analysis immediately spots it
  ctx.fillStyle = 'rgba(30, 38, 48, 0.24)';
  ctx.fillRect(0, 0, width, height);

  return canvas;
}
