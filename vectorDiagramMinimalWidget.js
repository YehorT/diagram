/**
 *
 * Usage (ES module):
 *   import { mountVectorDiagramMinimalWidget } from './vectorDiagramMinimalWidget.js';
 *
 * Usage (browser global after module load):
 *   <script type="module">
 *     import './vectorDiagramMinimalWidget.js';
 *     mountVectorDiagramMinimalWidget(document.getElementById('host'), { data: {...}, visibility: {...} });
 *   </script>
 *
 * @see bottom of file for a fuller example in comments.
 */

// --- Inline math (no external phasor module) --------------------------------

function normalizeSignedDeg(deg) {
  if (!Number.isFinite(deg)) return 0;
  let angle = ((deg % 360) + 360) % 360;
  if (angle > 180) angle -= 360;
  return angle;
}

function degToRad(degrees) {
  return (degrees * Math.PI) / 180;
}

function formatOneDecimal(n) {
  if (!Number.isFinite(n)) return '0.0';
  return (Math.round(n * 10) / 10).toFixed(1);
}

/** @param {Record<string, unknown>} d */
function pickNum(d, key) {
  const v = Number(d[key]);
  return Number.isFinite(v) ? v : 0;
}

const INV_SQRT3 = 1 / Math.sqrt(3);
const LINE_TO_PHASE_ANGLE_SHIFT_DEG = -30;

/**
 * @param {Record<string, unknown>} raw
 * @returns {{ key: string, magnitude: number, angleDeg: number }[]}
 */
function mapRawToLineVoltages(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return [
    { key: 'U12', magnitude: pickNum(d, 'voltageU12'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleUL1toUL1')) },
    { key: 'U23', magnitude: pickNum(d, 'voltageU23'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleUL2toUL1')) },
    { key: 'U31', magnitude: pickNum(d, 'voltageU31'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleUL3toUL1')) },
  ];
}

/**
 * @param {{ key: string, magnitude: number, angleDeg: number }[]} lineVectors
 */
function mapLineToPhaseVoltages(lineVectors) {
  const list = Array.isArray(lineVectors) ? lineVectors : [];
  const byKey = {};
  for (const v of list) {
    if (v && typeof v.key === 'string') byKey[v.key] = v;
  }
  const pairs = [
    ['U12', 'U1'],
    ['U23', 'U2'],
    ['U31', 'U3'],
  ];
  return pairs.map(([lineKey, phaseKey]) => {
    const v = byKey[lineKey];
    const lineMag = Number(v?.magnitude);
    const lineAng = Number(v?.angleDeg);
    const mag = Number.isFinite(lineMag) ? lineMag * INV_SQRT3 : 0;
    const rawAng = (Number.isFinite(lineAng) ? lineAng : 0) + LINE_TO_PHASE_ANGLE_SHIFT_DEG;
    return {
      key: phaseKey,
      magnitude: mag,
      angleDeg: normalizeSignedDeg(rawAng),
    };
  });
}

/**
 * @param {Record<string, unknown>} raw
 */
function mapRawToCurrents(raw) {
  const d = raw && typeof raw === 'object' ? raw : {};
  return [
    { key: 'I1', magnitude: pickNum(d, 'currentL1'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleIL1')) },
    { key: 'I2', magnitude: pickNum(d, 'currentL2'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleIL2')) },
    { key: 'I3', magnitude: pickNum(d, 'currentL3'), angleDeg: normalizeSignedDeg(pickNum(d, 'angleIL3')) },
  ];
}

// --- Drawing ----------------------------------------------------------------

const LINE_COLORS = ['#b91c1c', '#15803d', '#1d4ed8'];
const PHASE_COLORS = ['rgba(185, 28, 28, 0.72)', 'rgba(21, 128, 61, 0.72)', 'rgba(29, 78, 216, 0.72)'];
const CURRENT_COLORS = ['#ca8a04', '#7c3aed', '#db2777'];
const GRID_CIRCLE = 'rgba(148, 163, 184, 0.38)';
const GRID_AXIS = 'rgba(100, 116, 139, 0.55)';
const LABEL_AXIS_MUTED = 'rgba(100, 116, 139, 0.75)';

function strokeArrow(ctx, x0, y0, x1, y1, color, lineWidth, shaftDash) {
  const lw = lineWidth != null ? lineWidth : 2.5;
  const dash = shaftDash === undefined ? null : shaftDash;
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1) return;
  const ux = dx / len;
  const uy = dy / len;
  const headLen = Math.min(16, Math.max(10, len * 0.12));
  const headHalfW = headLen * 0.42;
  const bx = x1 - ux * headLen;
  const by = y1 - uy * headLen;
  const px = -uy;
  const py = ux;
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (dash && dash.length) ctx.setLineDash(dash);
  else ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x0, y0);
  ctx.lineTo(bx, by);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(bx + px * headHalfW, by + py * headHalfW);
  ctx.lineTo(bx - px * headHalfW, by - py * headHalfW);
  ctx.closePath();
  ctx.fill();
}

function tipFromPolar(angleDeg, lenPx, cx, cy) {
  const rad = degToRad(normalizeSignedDeg(angleDeg));
  return {
    x: cx + lenPx * Math.cos(rad),
    y: cy - lenPx * Math.sin(rad),
  };
}

function maxFiniteAmongMagnitudes(vectors, fallback) {
  let m = 0;
  for (const v of vectors) {
    const x = Number(v.magnitude);
    if (Number.isFinite(x) && x > m) m = x;
  }
  return m <= 0 ? fallback : m;
}

/** Точка підпису біля кінця вектора: уздовж напрямку + зсув перпендикулярно. */
function outwardLabelPoint(angleDeg, lenPx, cx, cy, alongPx, i, staggerMul, staggerBias) {
  const rad = degToRad(normalizeSignedDeg(angleDeg));
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  const x = cx + lenPx * cos;
  const y = cy - lenPx * sin;
  const outX = cos;
  const outY = -sin;
  const stagger = (i - 1) * staggerMul + staggerBias;
  return {
    lx: x + outX * alongPx + (-outY) * stagger,
    ly: y + outY * alongPx + outX * stagger,
  };
}

/** φ = ∠U − ∠I (°), (−180°, 180], як у повній діаграмі. */
function phaseDifferenceDeg(angleUDeg, angleIDeg) {
  if (!Number.isFinite(angleUDeg) || !Number.isFinite(angleIDeg)) return 0;
  return normalizeSignedDeg(angleUDeg - angleIDeg);
}

/** Кут для ctx.arc: напрямок +Re, +Im вгору на екрані. */
function canvasArcAngleFromElectricalDeg(angleDeg) {
  const r = degToRad(normalizeSignedDeg(angleDeg));
  return Math.atan2(-Math.sin(r), Math.cos(r));
}

/** Короткий обхід на колі між двома напрямками (рад). */
function signedCanvasSweepRad(aRad, bRad) {
  let d = bRad - aRad;
  while (d <= -Math.PI) d += 2 * Math.PI;
  while (d > Math.PI) d -= 2 * Math.PI;
  return d;
}

/** Колір дуги/підпису φ: >0 індуктивність (відставання), <0 ємність (випередження). */
function phiAccentColor(phiDegUI) {
  const phi = normalizeSignedDeg(Number(phiDegUI) || 0);
  if (phi > 0) return '#dc2626';
  if (phi < 0) return '#15803d';
  return '#64748b';
}

const MIN_VECTOR_PX_FOR_PHI_ARC = 2;
const DIAGRAM_BG = '#f8fafc';

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {number} w
 * @param {number} h
 * @param {number} cx
 * @param {number} cy
 * @param {number} R
 */
function renderPolarGrid(ctx, w, h, cx, cy, R) {
  const circleCount = 4;
  ctx.save();
  ctx.strokeStyle = GRID_CIRCLE;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  for (let i = 1; i <= circleCount; i++) {
    const rr = (R * i) / circleCount;
    ctx.beginPath();
    ctx.arc(cx, cy, rr, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();

  const pad = 8;
  ctx.save();
  ctx.strokeStyle = GRID_AXIS;
  ctx.lineWidth = 1;
  ctx.setLineDash([]);
  ctx.beginPath();
  ctx.moveTo(pad, cy);
  ctx.lineTo(w - pad, cy);
  ctx.moveTo(cx, pad);
  ctx.lineTo(cx, h - pad);
  ctx.stroke();
  ctx.restore();

  ctx.save();
  /* Лише кутові позначки на межі сітки (Re/Im прибрано — достатньо відліку по градусах). */
  const edgeGap = Math.max(10, R * 0.045);
  const extraOut = Math.max(16, R * 0.06);
  ctx.font = '500 10px system-ui, -apple-system, sans-serif';
  ctx.fillStyle = LABEL_AXIS_MUTED;

  const eastX = cx + R + edgeGap + extraOut;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('0°', eastX, cy);

  ctx.textBaseline = 'bottom';
  ctx.fillText('90°', cx, cy - R - edgeGap - extraOut);

  ctx.textAlign = 'right';
  ctx.textBaseline = 'middle';
  ctx.fillText('180°', cx - R - edgeGap - extraOut, cy);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'top';
  ctx.fillText('−90°', cx, cy + R + edgeGap + extraOut);

  ctx.restore();
}

/**
 * @param {CanvasRenderingContext2D} ctx
 * @param {string[]} lines
 * @param {number} lx
 * @param {number} ly
 * @param {string} font
 * @param {string} fill
 * @param {number} lineH
 */
function drawLabelStack(ctx, lines, lx, ly, font, fill, lineH) {
  ctx.save();
  ctx.font = font;
  ctx.fillStyle = fill;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  let ty = ly - ((lines.length - 1) * lineH) / 2;
  for (const line of lines) {
    ctx.fillText(line, lx, ty);
    ty += lineH;
  }
  ctx.restore();
}

/**
 * @param {{ key: string, magnitude?: number, angleDeg?: number }[]} vectors
 * @param {number} scale
 * @param {string[]} colors
 * @param {number} [minLenPx] — якщо задано, стрілки коротші за це значення (px) пропускаються
 */
function renderVectorArrows(ctx, cx, cy, vectors, scale, colors, lineWidth, shaftDash, minLenPx) {
  const list = Array.isArray(vectors) ? vectors : [];
  list.forEach((v, i) => {
    const mag = Number(v.magnitude) || 0;
    const ang = Number(v.angleDeg) || 0;
    const L = mag * scale;
    if (minLenPx != null && L < minLenPx) return;
    const t = tipFromPolar(ang, L, cx, cy);
    strokeArrow(ctx, cx, cy, t.x, t.y, colors[i % colors.length], lineWidth, shaftDash);
  });
}

/**
 * @param {{ alongPx: number, staggerMul: number, staggerBias: number, font: string, fill: string, lineH: number }} style
 * @param {number} [minLenPx] — якщо задано, підписи для коротших векторів пропускаються
 */
function renderVectorLabelStacks(ctx, cx, cy, vectors, scale, showLab, style, minLenPx) {
  const list = Array.isArray(vectors) ? vectors : [];
  list.forEach((v, i) => {
    const mag = Number(v.magnitude) || 0;
    const ang = Number(v.angleDeg) || 0;
    const L = mag * scale;
    if (minLenPx != null && L < minLenPx) return;
    const { lx, ly } = outwardLabelPoint(ang, L, cx, cy, style.alongPx, i, style.staggerMul, style.staggerBias);
    const label = String(v.key);
    const magStr = formatOneDecimal(mag);
    const angStr = formatOneDecimal(normalizeSignedDeg(ang));
    const lines = showLab ? [label, magStr, `${angStr}°`] : [label];
    drawLabelStack(ctx, lines, lx, ly, style.font, style.fill, style.lineH);
  });
}

/** Пари Uₙ / Iₙ для дуг φ (φ_UI = ∠U − ∠I). */
function computePhasePairsForArcs(phaseVectors, currentVectors) {
  const pv = Array.isArray(phaseVectors) ? phaseVectors : [];
  const cv = Array.isArray(currentVectors) ? currentVectors : [];
  const out = [];
  for (let i = 0; i < 3; i++) {
    const u = pv[i];
    const c = cv[i];
    const magU = Number(u?.magnitude);
    const magI = Number(c?.magnitude);
    const angleDegU = normalizeSignedDeg(Number(u?.angleDeg) || 0);
    const angleDegI = normalizeSignedDeg(Number(c?.angleDeg) || 0);
    out.push({
      phaseIndex: i + 1,
      angleDegU,
      angleDegI,
      magU: Number.isFinite(magU) ? magU : 0,
      magI: Number.isFinite(magI) ? magI : 0,
    });
  }
  return out;
}

/**
 * Дуги фазового зсуву між Uₙ та Iₙ (порівняння напруги й струму по фазах).
 * @param {string} backgroundFill
 */
function renderUIPhaseShiftArcs(
  ctx,
  cx,
  cy,
  refR,
  voltageScale,
  currentScale,
  backgroundFill,
  phaseVectors,
  currentVectors,
) {
  const rows = computePhasePairsForArcs(phaseVectors, currentVectors);
  const baseR = refR * 0.16;
  const stepR = refR * 0.048;

  ctx.save();
  ctx.setLineDash([]);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  for (let i = 0; i < rows.length; i++) {
    const { phaseIndex, angleDegU, angleDegI, magU, magI } = rows[i];
    const lenU = magU * voltageScale;
    const lenI = magI * currentScale;
    if (lenU < MIN_VECTOR_PX_FOR_PHI_ARC || lenI < MIN_VECTOR_PX_FOR_PHI_ARC) continue;

    const phiUI = phaseDifferenceDeg(angleDegU, angleDegI);
    if (Math.abs(phiUI) < 1e-4) continue;
    const radiusPx = baseR + i * stepR;
    const thetaU = canvasArcAngleFromElectricalDeg(angleDegU);
    const thetaI = canvasArcAngleFromElectricalDeg(angleDegI);
    const delta = signedCanvasSweepRad(thetaU, thetaI);
    const anticlockwise = delta < 0;

    const strokeColor = phiAccentColor(phiUI);
    ctx.beginPath();
    ctx.strokeStyle = strokeColor;
    ctx.globalAlpha = 0.92;
    ctx.lineWidth = 2;
    ctx.arc(cx, cy, radiusPx, thetaU, thetaU + delta, anticlockwise);
    ctx.stroke();

    const dElectricalDeg = normalizeSignedDeg(angleDegI - angleDegU);
    const midElectricalDeg = normalizeSignedDeg(angleDegU + dElectricalDeg / 2);
    const midElectricalRad = degToRad(midElectricalDeg);
    const labR = radiusPx + 16;
    const lx = cx + labR * Math.cos(midElectricalRad);
    const ly = cy - labR * Math.sin(midElectricalRad);
    const text = `φ${phaseIndex} = ${formatOneDecimal(phiUI)}°`;

    ctx.font = '600 11px system-ui, -apple-system, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = backgroundFill;
    ctx.globalAlpha = 1;
    ctx.strokeText(text, lx, ly);
    ctx.fillStyle = strokeColor;
    ctx.fillText(text, lx, ly);
    ctx.lineWidth = 2;
  }
  ctx.restore();
}

function renderDiagram(data, visibility, ctx, w, h) {
  const cx = w / 2;
  const cy = h / 2;
  const R = Math.min(w, h) * 0.42;

  const showLine = visibility.showLineVoltages !== false;
  const showPhase = visibility.showPhaseVoltages !== false;
  const showCur = visibility.showCurrents !== false;
  const showLab = visibility.showLabels !== false;

  const lineVectors = mapRawToLineVoltages(data);
  const phaseVectors = mapLineToPhaseVoltages(lineVectors);
  const currentVectors = mapRawToCurrents(data);

  const maxLine = maxFiniteAmongMagnitudes(lineVectors, 1);
  const maxCur = maxFiniteAmongMagnitudes(currentVectors, 1);
  const voltageScale = (R * 0.88) / maxLine;
  const currentScale = (R * 0.62) / maxCur;

  ctx.clearRect(0, 0, w, h);
  ctx.fillStyle = DIAGRAM_BG;
  ctx.fillRect(0, 0, w, h);

  renderPolarGrid(ctx, w, h, cx, cy, R);

  if (showLine) {
    renderVectorArrows(ctx, cx, cy, lineVectors, voltageScale, LINE_COLORS, 2.5, null);
  }
  if (showPhase) {
    renderVectorArrows(ctx, cx, cy, phaseVectors, voltageScale, PHASE_COLORS, 1.35, [5, 4]);
  }
  if (showCur) {
    renderVectorArrows(ctx, cx, cy, currentVectors, currentScale, CURRENT_COLORS, 2.15, null, 1);
  }

  const showPhiArcs = visibility.showUIPhaseShiftArcs !== false;
  if (showPhiArcs && showPhase && showCur) {
    renderUIPhaseShiftArcs(ctx, cx, cy, R, voltageScale, currentScale, DIAGRAM_BG, phaseVectors, currentVectors);
  }

  if (showLine) {
    renderVectorLabelStacks(ctx, cx, cy, lineVectors, voltageScale, showLab, {
      alongPx: 14,
      staggerMul: 14,
      staggerBias: 0,
      font: '600 12px system-ui, sans-serif',
      fill: '#0f172a',
      lineH: 15,
    });
  }
  if (showPhase) {
    renderVectorLabelStacks(ctx, cx, cy, phaseVectors, voltageScale, showLab, {
      alongPx: 12,
      staggerMul: 12,
      staggerBias: -18,
      font: '600 11px system-ui, sans-serif',
      fill: 'rgba(51, 65, 85, 0.92)',
      lineH: 14,
    });
  }
  if (showCur) {
    renderVectorLabelStacks(
      ctx,
      cx,
      cy,
      currentVectors,
      currentScale,
      showLab,
      {
        alongPx: 11,
        staggerMul: 11,
        staggerBias: 22,
        font: '600 10.5px system-ui, sans-serif',
        fill: '#4c1d95',
        lineH: 13,
      },
      1,
    );
  }
}

// --- Scoped CSS (injected inside container; unique id per mount) ------------

function buildScopedCss(uid) {
  return `
/* Ізоляція від глобальних стилів сторінки (reset лише всередині віджета). */
#${uid}, #${uid} * {
  box-sizing: border-box;
}
#${uid} {
  display: flex;
  flex-direction: column;
  width: 100%;
  /* На широкій сторінці без колонок канвас розтягується на весь viewport — обмежуємо зручний розмір. */
  max-width: min(100%, var(--vvdmin-max-width, 44rem));
  margin-inline: auto;
  /* У батька без висоти 100% не працює — тримаємо мінімальну висоту та зону діаграми. */
  height: 100%;
  min-height: 336px;
  min-width: 0;
  gap: 12px;
  padding: 10px;
  font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  color: #0f172a;
  line-height: 1.45;
  isolation: isolate;
}
#${uid} .vvdmin-diagram-wrap {
  flex: 1 1 auto;
  min-width: 0;
  /* Якщо батько без висоти, flex-grow не дає зростання — лише мінімальний блок гарантує діаграму. */
  min-height: 288px;
  position: relative;
  overflow: hidden;
}
#${uid} .vvdmin-canvas {
  display: block;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: none;
  vertical-align: top;
  background: #f8fafc;
  border-radius: 8px;
  border: 1px solid #e2e8f0;
}
#${uid} .vvdmin-config {
  flex: 0 0 auto;
  min-width: 0;
  margin: 0;
  padding: 10px 12px;
  background: #fff;
  border: 1px solid #e2e8f0;
  border-radius: 10px;
  font-size: 0.875rem;
  line-height: 1.45;
  max-height: min(40vh, 20rem);
  overflow-y: auto;
  flex-shrink: 0;
}
#${uid} .vvdmin-config-title {
  margin: 0 0 0.5rem;
  padding: 0;
  font-size: 0.7rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  color: #64748b;
}
#${uid} .vvdmin-config-row {
  display: flex;
  align-items: flex-start;
  gap: 0.4rem;
  margin: 0 0 0.45rem;
}
#${uid} .vvdmin-config-row:last-child { margin-bottom: 0; }
#${uid} .vvdmin-config-row input[type="checkbox"] {
  width: 1em;
  height: 1em;
  margin: 0.2rem 0 0;
  flex-shrink: 0;
  accent-color: #34495e;
}
#${uid} .vvdmin-config-row label {
  cursor: pointer;
  font-weight: 500;
  color: #334155;
  margin: 0;
}
`;
}

/**
 * @typedef {Object} MinimalWidgetVisibility
 * @property {boolean} [showLineVoltages]
 * @property {boolean} [showPhaseVoltages]
 * @property {boolean} [showCurrents]
 * @property {boolean} [showLabels]
 * @property {boolean} [showUIPhaseShiftArcs] — дуги φₙ = ∠Uₙ−∠Iₙ (порівняння фазної напруги й струму)
 */

/**
 * @typedef {Object} MinimalWidgetOptions
 * @property {Record<string, unknown>} [data]
 * @property {MinimalWidgetVisibility} [visibility]
 */

/**
 * @typedef {Object} MinimalWidgetApi
 * @property {(next?: MinimalWidgetOptions) => void} update
 * @property {() => void} resize
 * @property {() => void} destroy
 */

/**
 * Mount a minimal vector diagram + visibility configurator into `container`.
 * Only mutates nodes inside `container`. Styles are scoped under a unique id inside that subtree.
 *
 * Корінь має мінімальну висоту й мінімальну висоту зони діаграми, тож віджет коректний
 * без спеціальних стилів на сторінці. Максимальну ширину діаграми можна змінити:
 * на батькові — `style="--vvdmin-max-width: 100%"` (на всю ширину контейнера) або інше значення.
 * Якщо потрібно заповнити весь екран (100vh), задайте батьківському контейнеру явну висоту
 * або flex: 1 у колонковому flex-батькові.
 *
 * @param {HTMLElement} container
 * @param {MinimalWidgetOptions} [options]
 * @returns {MinimalWidgetApi}
 */
function mountVectorDiagramMinimalWidget(container, options) {
  if (!(container instanceof HTMLElement)) {
    throw new TypeError('mountVectorDiagramMinimalWidget: container must be an HTMLElement');
  }

  const opts = options && typeof options === 'object' ? options : {};

  const visDefaults = {
    showLineVoltages: true,
    showPhaseVoltages: true,
    showCurrents: true,
    showLabels: true,
    showUIPhaseShiftArcs: true,
  };

  /** @type {Record<string, unknown>} */
  let data = opts.data && typeof opts.data === 'object' ? { ...opts.data } : {};
  /** @type {MinimalWidgetVisibility} */
  let visibility = { ...visDefaults, ...(opts.visibility && typeof opts.visibility === 'object' ? opts.visibility : {}) };

  const uid =
    'vvdmin_' +
    (typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID().replace(/-/g, '')
      : Math.random().toString(36).slice(2, 12));

  const root = document.createElement('div');
  root.id = uid;
  root.className = 'vvdmin-root';
  root.setAttribute('data-vector-diagram-minimal-widget', '');

  const styleEl = document.createElement('style');
  styleEl.type = 'text/css';
  styleEl.textContent = buildScopedCss(uid);

  const diagramWrap = document.createElement('div');
  diagramWrap.className = 'vvdmin-diagram-wrap';

  const canvas = document.createElement('canvas');
  canvas.className = 'vvdmin-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute(
    'aria-label',
    'Векторна діаграма: лінійні напруги, фазні напруги, струми',
  );

  const configEl = document.createElement('div');
  configEl.className = 'vvdmin-config';

  const title = document.createElement('p');
  title.className = 'vvdmin-config-title';
  title.textContent = 'Налаштування';
  configEl.appendChild(title);

  const checks = [
    { key: 'showLineVoltages', id: uid + '_ln', label: 'Лінійні напруги U12, U23, U31' },
    { key: 'showPhaseVoltages', id: uid + '_ph', label: 'Фазні напруги U1, U2, U3' },
    { key: 'showCurrents', id: uid + '_cu', label: 'Струми I1, I2, I3' },
    {
      key: 'showUIPhaseShiftArcs',
      id: uid + '_phi',
      label: 'Фазовий зсув φ між U та I',
    },
    { key: 'showLabels', id: uid + '_lb', label: 'Підписи (модуль і кут)' },
  ];

  /** @type {Record<string, HTMLInputElement>} */
  const inputs = {};

  for (const row of checks) {
    const wrap = document.createElement('div');
    wrap.className = 'vvdmin-config-row';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.id = row.id;
    input.checked = visibility[row.key] !== false;
    const label = document.createElement('label');
    label.htmlFor = row.id;
    label.textContent = row.label;
    wrap.appendChild(input);
    wrap.appendChild(label);
    configEl.appendChild(wrap);
    inputs[row.key] = input;
  }

  root.appendChild(styleEl);
  diagramWrap.appendChild(canvas);
  root.appendChild(diagramWrap);
  root.appendChild(configEl);
  container.appendChild(root);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    root.remove();
    throw new Error('mountVectorDiagramMinimalWidget: 2D canvas context unavailable');
  }

  let raf = 0;
  const ac = new AbortController();
  const { signal } = ac;

  function draw() {
    const w = Math.max(1, Math.floor(diagramWrap.clientWidth));
    const h = Math.max(1, Math.floor(diagramWrap.clientHeight));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    renderDiagram(data, visibility, ctx, w, h);
  }

  function scheduleDraw() {
    if (raf) cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => {
      raf = 0;
      draw();
    });
  }

  const ro = new ResizeObserver(() => scheduleDraw());
  ro.observe(diagramWrap);

  for (const row of checks) {
    inputs[row.key].addEventListener(
      'change',
      () => {
        visibility[row.key] = inputs[row.key].checked;
        scheduleDraw();
      },
      { signal },
    );
  }

  function syncCheckboxesFromState() {
    for (const row of checks) {
      inputs[row.key].checked = visibility[row.key] !== false;
    }
  }

  scheduleDraw();

  return {
    update(next) {
      const n = next && typeof next === 'object' ? next : {};
      if (n.data != null && typeof n.data === 'object') {
        data = { ...data, ...n.data };
      }
      if (n.visibility != null && typeof n.visibility === 'object') {
        visibility = { ...visDefaults, ...visibility, ...n.visibility };
        syncCheckboxesFromState();
      }
      scheduleDraw();
    },
    resize() {
      scheduleDraw();
    },
    destroy() {
      ro.disconnect();
      ac.abort();
      if (raf) cancelAnimationFrame(raf);
      raf = 0;
      root.remove();
    },
  };
}

globalThis.mountVectorDiagramMinimalWidget = mountVectorDiagramMinimalWidget;
export { mountVectorDiagramMinimalWidget };

/*
 * =============================================================================
 * Usage example
 * =============================================================================
 *
 * const container = document.getElementById("diagram-container");
 *
 * const widget = mountVectorDiagramMinimalWidget(container, {
 *   data: {
 *     voltageU12: 6224.4,
 *     voltageU23: 6199.2,
 *     voltageU31: 6189.6,
 *     angleUL1toUL1: 0,
 *     angleUL2toUL1: 123.2,
 *     angleUL3toUL1: -116.7,
 *     currentL1: 234.3,
 *     currentL2: 0,
 *     currentL3: 234.06,
 *     angleIL1: 0,
 *     angleIL2: -120,
 *     angleIL3: 120,
 *   },
 *   visibility: {
 *     showLineVoltages: true,
 *     showPhaseVoltages: true,
 *     showCurrents: true,
 *     showUIPhaseShiftArcs: true,
 *     showLabels: true,
 *   },
 * });
 *
 * widget.update({ data: { voltageU12: 4000 } });
 * widget.destroy();
 *
 * =============================================================================
 */
