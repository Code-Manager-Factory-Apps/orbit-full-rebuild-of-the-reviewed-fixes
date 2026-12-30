// @vitest-environment jsdom
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SEAL_OUTER_RADIUS, seed } from '../../shared/model';
import type { Shape } from '../../shared/fonts';

const { mockShape } = vi.hoisted(() => ({
  mockShape: vi.fn(async (run: { text: string; size: number }, script: 'en' | 'ar'): Promise<Shape> => {
    if (script === 'ar' && run.text === 'مِلْح') {
      return {
        width: 60,
        tags: [],
        warnings: [],
        glyphs: [
          { id: 1, cluster: 0, path: 'M0 0L12 0L12 -14L0 -14Z', x: 0, y: 0, dx: 0, dy: 0, advance: 20 },
          { id: 2, cluster: 0, path: 'M2 6L8 6L8 9L2 9Z', x: 0, y: 0, dx: 0, dy: 0, advance: 0 },
          { id: 3, cluster: 2, path: 'M0 0L12 0L12 -16L0 -16Z', x: 20, y: 0, dx: 0, dy: 0, advance: 20 },
          { id: 4, cluster: 4, path: 'M0 0L12 0L12 -12L0 -12Z', x: 40, y: 0, dx: 0, dy: 0, advance: 20 },
        ],
      };
    }
    const scale = Math.max(0.5, run.size / 60);
    const w = Math.max(40, (run.text.length || 1) * 18 * scale);
    return {
      width: w,
      tags: [],
      warnings: [],
      glyphs: [
        { id: 1, cluster: 0, path: `M0 0L${12 * scale} 0L${12 * scale} ${-14 * scale}L0 ${-14 * scale}Z`, x: 0, y: 0, dx: 0, dy: 0, advance: w / 2 },
        { id: 2, cluster: 1, path: `M0 0L${12 * scale} 0L${12 * scale} ${-14 * scale}L0 ${-14 * scale}Z`, x: w / 2, y: 0, dx: 0, dy: 0, advance: w / 2 },
      ],
    };
  }),
}));

vi.mock('../../shared/fonts', () => ({
  shape: mockShape,
}));

import {
  arabicJoinGuides,
  computeContoursBounds,
  cylinderVisible,
  flattenPath,
  interpolateDoc,
  outlinePlacement,
  sampleBaselinePath,
  sampleCurvePath,
  transformOutline,
} from './geometry';
import { Proof } from './Proof';

let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  if (root) act(() => root.unmount());
  host?.remove();
});

async function renderProof(props: React.ComponentProps<typeof Proof>) {
  await act(async () => {
    root.render(React.createElement(Proof, props));
  });
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe('continuous outline geometry', () => {
  it('adaptively flattens curves and keeps separate closed contours for holes', () => {
    const contours = flattenPath('M0 0C0 100 100 100 100 0Z M25 25Q50 60 75 25Z', 1);
    expect(contours).toHaveLength(2);
    expect(contours[0].length).toBeGreaterThan(5);
    expect(contours[0][0]).toEqual(contours[0].at(-1));
    expect(contours[1][0]).toEqual(contours[1].at(-1));
  });

  it('maps upper and lower seal arcs with upright opposing tangents and preserved path length', () => {
    const d = seed('mix').a;
    d.fx = 'seal';
    const arcLengthForRadius = (radius: number) => {
      const doc = { ...d, p: { ...d.p, radius, topRadius: radius, start: -90, bend: 1 } };
      const left = flattenPath(transformOutline('M0 0L1 0L1 -1Z', { x: 0, y: 0 }, 'seal', doc, 100))[0][0];
      const right = flattenPath(transformOutline('M0 0L1 0L1 -1Z', { x: 100, y: 0 }, 'seal', doc, 100))[0][0];
      const a1 = Math.atan2(left.y - 180, left.x - 240);
      const a2 = Math.atan2(right.y - 180, right.x - 240);
      return radius * (a2 - a1);
    };
    expect(arcLengthForRadius(55)).toBeCloseTo(100, 1);
    expect(arcLengthForRadius(75)).toBeCloseTo(100, 1);

    for (const [start, bend] of [[-90, 1], [90, -1]]) {
      const path = transformOutline('M0 0L0 -10L5 -10Z', { x: 50, y: 0 }, 'seal',
        { ...d, p: { ...d.p, radius: 75, topRadius: 75, start, bend } }, 100);
      const [base, ascender] = flattenPath(path)[0];
      expect(ascender.y).toBeLessThan(base.y);
    }
  });

  it('keeps glyph advances and shape width fixed while changing a projection', () => {
    const d = seed('en').a;
    d.fx = 'arc';
    const shape: Shape = {
      width: 90,
      tags: [],
      warnings: [],
      glyphs: [
        { id: 1, cluster: 0, path: 'M0 0L10 0L10 10Z', x: 0, y: 0, dx: 0, dy: 0, advance: 20 },
        { id: 2, cluster: 1, path: 'M0 0L10 0L10 10Z', x: 20, y: 0, dx: 0, dy: 0, advance: 30 },
      ],
    };
    const placed = outlinePlacement(shape, d.en, d, 'en');
    expect(placed.width).toBe(90);
    expect(placed.paths.map(g => g.advance)).toEqual([20, 30]);
  });

  it('applies motion, diagonal, vertical, perspective and ribbon parameters', () => {
    const d = seed('en').b;
    const project = (fx: typeof d.fx, patch = {}) => transformOutline('M0 0L10 0L10 -10Z',
      { x: 13, y: 0 }, fx, { ...d, p: { ...d.p, ...patch } }, 100);
    expect(project('vertical')).not.toBe(project('straight'));
    for (const fx of ['diagonal', 'perspective'] as const) {
      expect(project(fx, { angle: 30 })).not.toBe(project(fx));
    }
    for (const key of ['phase', 'amplitude', 'handle1', 'handle2']) {
      expect(project('ribbon', { [key]: 45 })).not.toBe(project('ribbon'));
    }
    expect(project('motion', { amplitude: 0 })).not.toBe(project('motion'));
  });

  it('clips cylinder glyphs on the back and guards perspective scale', () => {
    const d = seed('en').a;
    d.p.cylinderRadius = 70;
    d.p.cylinderRotation = 0;
    expect(cylinderVisible(0, 400, d)).toBe(false);
    expect(cylinderVisible(200, 400, d)).toBe(true);
    d.fx = 'perspective';
    d.p.perspective = 900;
    const mapped = transformOutline('M0 0L10 0L10 10Z', { x: 500, y: 0 }, d.fx, d, 100);
    expect(mapped).not.toMatch(/NaN|Infinity/);
  });

  it('interpolates exact motion endpoints and leaves source strings intact', () => {
    const a = seed('en').a, b = structuredClone(a);
    a.p.radius = 55;
    b.p.radius = 75;
    b.en.size = 92;
    expect(interpolateDoc(a, b, 0).p.radius).toBe(55);
    const end = interpolateDoc(a, b, 1);
    expect(end.p.radius).toBe(75);
    expect(end.en.size).toBe(92);
    expect(end.en.text).toBe(a.en.text);
  });

  it('computes tight contour bounds and shifts baseline/curve/join guides with doc changes', () => {
    const b = computeContoursBounds(['M10 20L50 20L50 60L10 60Z']);
    expect(b).toEqual({ minX: 10, minY: 20, maxX: 50, maxY: 60, width: 40, height: 40 });
    expect(computeContoursBounds([])).toBeNull();

    const d = seed('ar').a;
    d.fx = 'wave';
    d.p.amplitude = 18;
    const base0 = sampleBaselinePath(d, 100, {}, 0);
    const baseShifted = sampleBaselinePath(d, 100, {}, 14);
    expect(baseShifted).not.toBe(base0);

    const curve0 = sampleCurvePath(d, 100, {}, 0);
    const curveAmp = sampleCurvePath({ ...d, p: { ...d.p, amplitude: 36 } }, 100, {}, 0);
    expect(curveAmp).not.toBe(curve0);

    const arShape: Shape = {
      width: 40,
      tags: [],
      warnings: [],
      glyphs: [
        { id: 1, cluster: 0, path: 'M0 0L10 0L10 -10Z', x: 0, y: 0, dx: 0, dy: 0, advance: 20 },
        { id: 2, cluster: 1, path: 'M0 0L10 0L10 -10Z', x: 20, y: 0, dx: 0, dy: 0, advance: 20 },
      ],
    };
    const j1 = arabicJoinGuides(arShape, d.ar, d);
    const j2 = arabicJoinGuides(arShape, { ...d.ar, baseline: 12 }, d);
    expect(j1.points.length).toBe(1);
    expect(j1.path).not.toBe(j2.path);
  });
});

describe('Proof rendering', () => {
  it('renders identical outer ring, center dot, fit=1, and seal crop for radii 55 and 75', async () => {
    const pair = seed('mix');
    await renderProof({ d: pair.a, crop: 'seal' });
    const svgA = host.querySelector('svg.proof-svg')!;
    expect(svgA.getAttribute('viewBox')).toBe('90 30 300 300');
    const ringA = svgA.querySelector('.proof-ring')!;
    const dotA = svgA.querySelector('.proof-lock-dot')!;
    const runA = svgA.querySelector('.proof-run.proof-en')!;
    expect(ringA.getAttribute('r')).toBe(String(SEAL_OUTER_RADIUS));
    expect(ringA.getAttribute('vector-effect')).toBe('non-scaling-stroke');
    expect(dotA.getAttribute('cx')).toBe('240');
    expect(dotA.getAttribute('cy')).toBe('180');
    expect(runA.getAttribute('transform')).toBe('translate(240 180) scale(1) translate(-240 -180)');

    await renderProof({ d: pair.b, crop: 'seal' });
    const svgB = host.querySelector('svg.proof-svg')!;
    const ringB = svgB.querySelector('.proof-ring')!;
    const dotB = svgB.querySelector('.proof-lock-dot')!;
    const runB = svgB.querySelector('.proof-run.proof-en')!;
    expect(ringB.getAttribute('r')).toBe(ringA.getAttribute('r'));
    expect(dotB.getAttribute('cx')).toBe(dotA.getAttribute('cx'));
    expect(dotB.getAttribute('cy')).toBe(dotA.getAttribute('cy'));
    expect(runB.getAttribute('transform')).toBe(runA.getAttribute('transform'));
  });

  it('marks derived vs construction guides and shifts derived guides with size, baseline and curve', async () => {
    const d = seed('ar').a;
    d.fx = 'wave';
    d.p.amplitude = 12;
    await renderProof({ d, guides: ['grid', 'circle', 'baseline', 'bounds', 'path', 'joins'] });

    expect(host.querySelectorAll('[data-guide-kind="construction"]')).toHaveLength(2);
    expect(host.querySelectorAll('[data-guide-kind="derived"]').length).toBeGreaterThanOrEqual(4);

    const bl1 = host.querySelector('.proof-baseline-guide')!.getAttribute('d');
    const b1 = host.querySelector('.proof-bounds')!.getAttribute('width');
    const cv1 = host.querySelector('.proof-path-guide')!.getAttribute('d');

    const d2 = structuredClone(d);
    d2.ar.size = 90;
    d2.ar.baseline = 16;
    d2.p.amplitude = 34;
    await renderProof({ d: d2, guides: ['baseline', 'bounds', 'path'] });

    expect(host.querySelector('.proof-baseline-guide')!.getAttribute('d')).not.toBe(bl1);
    expect(host.querySelector('.proof-bounds')!.getAttribute('width')).not.toBe(b1);
    expect(host.querySelector('.proof-path-guide')!.getAttribute('d')).not.toBe(cv1);
  });

  it('renders single-per-cluster base-glyph highlight with zero circle markers', async () => {
    const d = seed('ar').a;
    d.fx = 'straight';
    d.ar.text = 'مِلْح';
    await renderProof({ d, highlight: 'م' });

    const svg = host.querySelector('svg.proof-svg')!;
    expect(svg.querySelectorAll('circle')).toHaveLength(0);
    const highlights = svg.querySelectorAll('.proof-highlight-glyph');
    expect(highlights).toHaveLength(1);
    expect(highlights[0].getAttribute('data-highlight-cluster')).toBe('0');
    // All 4 shaped glyphs (base + kasra + lam + ha) remain intact in the outline.
    expect(svg.querySelectorAll('.proof-outline > g > path:not(.proof-highlight-glyph)')).toHaveLength(4);
  });

  it('localizes Arabic loading text, isolates inline B-12/→ as LTR, and emits no stray hidden text', async () => {
    const d = seed('ar').a;
    d.inline = 'B-12 →';
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    mockShape.mockImplementationOnce(async () => {
      await gate;
      return { width: 40, tags: [], warnings: [], glyphs: [] };
    });
    await act(async () => {
      root.render(React.createElement(Proof, { d }));
    });
    expect(host.querySelector('.proof-status')?.textContent).toBe('جارٍ تشكيل النص…');

    release();
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });
    const inlineText = host.querySelector('.proof-inline')?.textContent;
    expect(inlineText).toContain('\u2066');
    expect(inlineText).toContain('\u2069');
    expect(host.querySelector('.proof-selectable')).toBeNull();
    expect(host.querySelector('.proof-accessible')).toBeNull();
  });
});
