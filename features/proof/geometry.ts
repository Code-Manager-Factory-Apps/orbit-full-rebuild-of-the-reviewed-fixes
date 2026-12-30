import type { Doc, Fx, Run } from '../../shared/model';
import type { Shape } from '../../shared/fonts';

export type Point = { x: number; y: number };
export type Contour = Point[];
export type GeometryOptions = { width?: number; height?: number; centerX?: number; centerY?: number; scaleX?: number };
export type Bounds = { minX: number; minY: number; maxX: number; maxY: number; width: number; height: number };

const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, n));
const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const fmt = (n: number) => Number.isFinite(n) ? String(Math.round(n * 1000) / 1000) : '0';

/** Parse HarfBuzz's M/L/Q/C/Z outlines and flatten curves to a bounded screen-space error. */
export function flattenPath(path: string, tolerance = 0.65): Contour[] {
  const tokens = path.match(/[MLQCZ]|[-+]?(?:\d*\.\d+|\d+\.?\d*)(?:[eE][-+]?\d+)?/g) || [];
  const contours: Contour[] = [];
  let contour: Contour = [];
  let at: Point = { x: 0, y: 0 };
  let start: Point = at;
  let i = 0;
  const take = () => Number(tokens[i++]);
  const put = (p: Point) => { contour.push(p); at = p; };
  const flush = () => { if (contour.length > 1) contours.push(contour); contour = []; };
  const quad = (a: Point, c: Point, b: Point, depth = 0) => {
    const chord = distance(a, b);
    const flat = distance(c, mid(a, b)) <= tolerance || depth > 12;
    if (flat || chord < 0.05) { put(b); return; }
    const ac = mid(a, c), cb = mid(c, b), center = mid(ac, cb);
    quad(a, ac, center, depth + 1); quad(center, cb, b, depth + 1);
  };
  const cubic = (a: Point, c1: Point, c2: Point, b: Point, depth = 0) => {
    const flat = Math.max(distance(c1, mid(a, b)), distance(c2, mid(a, b))) <= tolerance || depth > 12;
    if (flat || distance(a, b) < 0.05) { put(b); return; }
    const a1 = mid(a, c1), c = mid(c1, c2), b2 = mid(c2, b);
    const a2 = mid(a1, c), b1 = mid(c, b2), center = mid(a2, b1);
    cubic(a, a1, a2, center, depth + 1); cubic(center, b1, b2, b, depth + 1);
  };
  while (i < tokens.length) {
    const op = tokens[i++];
    if (op === 'M') { flush(); at = { x: take(), y: take() }; start = at; contour = [at]; }
    else if (op === 'L') put({ x: take(), y: take() });
    else if (op === 'Q') { const c = { x: take(), y: take() }, b = { x: take(), y: take() }; quad(at, c, b); }
    else if (op === 'C') { const c1 = { x: take(), y: take() }, c2 = { x: take(), y: take() }, b = { x: take(), y: take() }; cubic(at, c1, c2, b); }
    else if (op === 'Z') { if (contour.length && distance(at, start) > 0.001) contour.push(start); flush(); at = start; }
  }
  flush();
  return contours;
}

export function contoursToPath(contours: Contour[]): string {
  return contours.filter(c => c.length > 1).map(c => `M${fmt(c[0].x)},${fmt(c[0].y)}${c.slice(1).map(p => `L${fmt(p.x)},${fmt(p.y)}`).join('')}Z`).join('');
}

function baselinePoint(x: number, y: number, fx: Fx, d: Doc, opts: Required<GeometryOptions>, totalWidth: number): { p: Point; angle: number; hidden?: boolean } {
  const p = d.p, cx = opts.centerX, cy = opts.centerY, u = (x - totalWidth / 2) / Math.max(1, totalWidth);
  if (fx === 'arc' || fx === 'seal') {
    const radius = Math.max(24, Math.abs((fx === 'seal' ? p.topRadius : p.radius) || 110));
    const theta = ((p.start ?? -90) + u * (totalWidth / radius) * 180 / Math.PI * (p.bend ?? 1)) * Math.PI / 180;
    const normal = (p.bend < 0 ? y : -y);
    return { p: { x: cx + (radius + normal) * Math.cos(theta), y: cy + (radius + normal) * Math.sin(theta) }, angle: theta + Math.PI / 2 };
  }
  if (fx === 'wave' || fx === 'motion') {
    const amp = clamp(p.amplitude || 0, -90, 90), wave = Math.max(8, Math.abs(p.wavelength || 160)), phase = (p.phase || 0) * Math.PI / 180;
    const k = 2 * Math.PI / wave, yy = amp * Math.sin(k * (x - totalWidth / 2) + phase);
    return { p: { x: cx + x - totalWidth / 2, y: cy + yy + y }, angle: Math.atan(amp * k * Math.cos(k * (x - totalWidth / 2) + phase)) };
  }
  if (fx === 'ribbon') {
    const t = clamp(x / Math.max(1, totalWidth), 0, 1), bend = clamp(p.bend ?? 1, -3, 3);
    const dx = totalWidth, phase = (p.phase || 0) * Math.PI / 180;
    const amplitude = p.amplitude ?? 18;
    const dy = bend * 28 + amplitude * Math.cos(phase);
    const shift = amplitude * Math.sin(phase);
    const h1 = dy + shift + (p.handle1 ?? 0), h2 = -dy + shift + (p.handle2 ?? 0);
    const curve = (q: number) => ({
      x: (1 - q) ** 3 * -dx / 2 + 3 * (1 - q) ** 2 * q * -dx / 6 + 3 * (1 - q) * q ** 2 * dx / 6 + q ** 3 * dx / 2,
      y: 3 * (1 - q) ** 2 * q * h1 + 3 * (1 - q) * q ** 2 * h2,
    });
    const a = curve(t), b = curve(t + 0.001);
    const angle = Math.atan2(b.y - a.y, b.x - a.x);
    return { p: { x: cx + a.x - y * Math.sin(angle), y: cy + a.y + y * Math.cos(angle) }, angle };
  }
  if (fx === 'perspective') {
    const amount = clamp(p.perspective || 0, -0.75, 0.75), scale = clamp(1 - amount * u, 0.35, 2.4);
    const angle = (p.angle ?? 0) * Math.PI / 180;
    const dx = x - totalWidth / 2;
    return {
      p: {
        x: cx + (dx * Math.cos(angle) - y * Math.sin(angle)) * scale,
        y: cy + (dx * Math.sin(angle) + y * Math.cos(angle)) * scale,
      },
      angle,
    };
  }
  if (fx === 'cylinder') {
    const r = Math.max(30, Math.abs(p.cylinderRadius || 110)), theta = (x - totalWidth / 2) / r + (p.cylinderRotation || 0) * Math.PI / 180;
    const visible = Math.cos(theta) >= 0;
    const scale = Math.max(0.06, Math.cos(theta));
    return { p: { x: cx + r * Math.sin(theta) + y * Math.sin(theta), y: cy + y }, angle: Math.atan2(Math.sin(theta), Math.max(0.001, Math.cos(theta))), hidden: !visible || scale < 0.055 };
  }
  return { p: { x: cx + x - totalWidth / 2, y: cy + y }, angle: 0 };
}

function projectPoint(x: number, y: number, fx: Fx, d: Doc, full: Required<GeometryOptions>, totalWidth: number): { p: Point; hidden?: boolean } {
  if (fx === 'diagonal' || fx === 'vertical') {
    const angle = (d.p.angle || 0) * Math.PI / 180 + (fx === 'vertical' ? Math.PI / 2 : 0);
    const dx = x - totalWidth / 2;
    return {
      p: {
        x: full.centerX + dx * Math.cos(angle) - y * Math.sin(angle),
        y: full.centerY + dx * Math.sin(angle) + y * Math.cos(angle),
      },
    };
  }
  if (fx === 'extrusion' || fx === 'overlap' || fx === 'straight') {
    return { p: { x: full.centerX + x - totalWidth / 2, y: full.centerY + y } };
  }
  const res = baselinePoint(x, y, fx, d, full, totalWidth);
  return { p: res.p, hidden: res.hidden };
}

export function transformOutline(path: string, origin: Point, fx: Fx, d: Doc, totalWidth: number, opts: GeometryOptions = {}): string {
  const full: Required<GeometryOptions> = { scaleX: 1, width: 480, height: 360, centerX: 240, centerY: 180, ...opts };
  // Long straight edges also curve under non-linear projections.
  const curved = ['arc', 'seal', 'wave', 'motion', 'ribbon', 'cylinder'].includes(fx);
  const subdivide = (point: Point, index: number, contour: Contour) => {
    if (!curved || !index) return [point];
    const prev = contour[index - 1];
    const steps = clamp(Math.ceil(Math.abs(point.x - prev.x) / 4), 1, 128);
    return Array.from({ length: steps }, (_, k) => ({
      x: prev.x + (point.x - prev.x) * (k + 1) / steps,
      y: prev.y + (point.y - prev.y) * (k + 1) / steps,
    }));
  };
  const contours = flattenPath(path).map(contour => contour.flatMap(subdivide).map(pt =>
    projectPoint(origin.x + pt.x * full.scaleX, origin.y + pt.y, fx, d, full, totalWidth).p));
  return contoursToPath(contours);
}

/** Compute tight bounding box from SVG path strings or flattened contours. */
export function computeContoursBounds(inputs: Array<string | Contour>): Bounds | null {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  const visit = (pt: Point) => {
    if (!Number.isFinite(pt.x) || !Number.isFinite(pt.y)) return;
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  };
  for (const item of inputs) {
    if (typeof item === 'string') {
      for (const contour of flattenPath(item)) contour.forEach(visit);
    } else {
      item.forEach(visit);
    }
  }
  if (!Number.isFinite(minX)) return null;
  return { minX, minY, maxX, maxY, width: maxX - minX, height: maxY - minY };
}

function sampleProjectedSpan(d: Doc, totalWidth: number, startX: number, endX: number, yOffset: number, steps: number, opts: GeometryOptions): string {
  const full: Required<GeometryOptions> = { scaleX: 1, width: 480, height: 360, centerX: 240, centerY: 180, ...opts };
  const span = Math.max(1, totalWidth);
  const parts: string[] = [];
  let penDown = false;
  for (let i = 0; i <= steps; i++) {
    const x = startX + (endX - startX) * (i / steps);
    const { p, hidden } = projectPoint(x, yOffset, d.fx, d, full, span);
    if (hidden) { penDown = false; continue; }
    parts.push(`${penDown ? 'L' : 'M'}${fmt(p.x)},${fmt(p.y)}`);
    penDown = true;
  }
  return parts.join('');
}

/** Sample the typographic baseline path derived from the active treatment and run baseline offset. */
export function sampleBaselinePath(d: Doc, totalWidth: number, opts: GeometryOptions = {}, yOffset = 0, steps = 48): string {
  const span = Math.max(1, totalWidth);
  return sampleProjectedSpan(d, span, 0, span, yOffset, steps, opts);
}

/** Sample the carrier curve path for the active treatment, extending slightly past text bounds on open curves. */
export function sampleCurvePath(d: Doc, totalWidth: number, opts: GeometryOptions = {}, yOffset = 0, steps = 64): string {
  const span = Math.max(1, totalWidth);
  const pad = (d.fx === 'arc' || d.fx === 'seal' || d.fx === 'wave' || d.fx === 'motion') ? 16 : 0;
  return sampleProjectedSpan(d, span, -pad, span + pad, yOffset, steps, opts);
}

/** Derive Arabic inter-glyph join points and baseline tick segments from shaped glyphs. */
export function arabicJoinGuides(shape: Shape, run: Run, d: Doc, opts: GeometryOptions = {}): { points: Point[]; path: string } {
  const scaleX = clamp(run.width / 100, 0.35, 2.5);
  const span = Math.max(1, shape.width * scaleX);
  const full: Required<GeometryOptions> = { scaleX, width: 480, height: 360, centerX: 240, centerY: 180, ...opts };
  const baseGlyphs = shape.glyphs.filter(g => g.path && g.advance > 0);
  const points: Point[] = [];
  const segments: string[] = [];
  const maxGap = Math.max(4, run.size * 0.28);

  for (let i = 1; i < baseGlyphs.length; i++) {
    const prev = baseGlyphs[i - 1];
    const curr = baseGlyphs[i];
    const gap = Math.abs(curr.x - (prev.x + prev.advance));
    if (gap <= maxGap) {
      const joinX = curr.x * scaleX;
      const center = projectPoint(joinX, run.baseline, d.fx, d, full, span);
      if (center.hidden) continue;
      points.push(center.p);
      const left = projectPoint(joinX - 4, run.baseline, d.fx, d, full, span);
      const right = projectPoint(joinX + 4, run.baseline, d.fx, d, full, span);
      if (!left.hidden && !right.hidden) {
        segments.push(`M${fmt(left.p.x)},${fmt(left.p.y)}L${fmt(right.p.x)},${fmt(right.p.y)}`);
      }
    }
  }

  if (!segments.length && baseGlyphs.length > 0) {
    const baseline = sampleBaselinePath(d, span, full, run.baseline, 24);
    if (baseline) segments.push(baseline);
  }
  return { points, path: segments.join('') };
}

export function cylinderVisible(x: number, width: number, d: Doc): boolean {
  const r = Math.max(30, Math.abs(d.p.cylinderRadius || 110));
  return Math.cos((x - width / 2) / r + (d.p.cylinderRotation || 0) * Math.PI / 180) >= 0;
}

export function interpolateDoc(a: Doc, b: Doc, t: number, easing: 'linear' | 'ease' | 'ease-in' | 'ease-out' = 'ease'): Doc {
  let u = clamp(t, 0, 1);
  if (easing === 'ease') u = u * u * (3 - 2 * u);
  else if (easing === 'ease-in') u *= u;
  else if (easing === 'ease-out') u = 1 - (1 - u) ** 2;
  const p = { ...a.p };
  for (const key of new Set([...Object.keys(a.p), ...Object.keys(b.p)])) p[key] = (a.p[key] ?? 0) + ((b.p[key] ?? 0) - (a.p[key] ?? 0)) * u;
  const blendRun = (x: Run, y: Run): Run => ({
    ...x,
    size: x.size + (y.size - x.size) * u,
    weight: x.weight + (y.weight - x.weight) * u,
    width: x.width + (y.width - x.width) * u,
    leading: x.leading + (y.leading - x.leading) * u,
    baseline: x.baseline + (y.baseline - x.baseline) * u,
    tracking: x.tracking + (y.tracking - x.tracking) * u,
    pairs: Object.fromEntries(Array.from(new Set([...Object.keys(x.pairs), ...Object.keys(y.pairs)]), k => [k, (x.pairs[k] || 0) + ((y.pairs[k] || 0) - (x.pairs[k] || 0)) * u])),
  });
  return { ...a, p, en: blendRun(a.en, b.en), ar: blendRun(a.ar, b.ar) };
}

export function outlinePlacement(shape: Shape, run: Run, d: Doc, script: 'en' | 'ar', opts: GeometryOptions = {}) {
  // The shaper already accounts for tracking and pair spacing.
  const scaleX = clamp(run.width / 100, 0.35, 2.5);
  const width = Math.max(1, shape.width * scaleX);
  return {
    width,
    paths: shape.glyphs.map(g => {
      const x = g.x * scaleX;
      return {
        ...g,
        x,
        advance: g.advance * scaleX,
        d: transformOutline(g.path, { x, y: g.y + run.baseline }, d.fx, d, width, { ...opts, scaleX }),
      };
    }),
  };
}
