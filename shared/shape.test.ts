import { test, vi } from 'vitest';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Run } from './model';
import { addLocal, families, shape } from './fonts';
import { exportPngLayout, prepareSvgForExport, read } from './archive';

const __dirname = dirname(fileURLToPath(import.meta.url));

vi.stubGlobal('fetch', async (url: string) => {
  const name = decodeURIComponent(new URL(url).pathname.split('/').pop()!);
  return new Response(new Uint8Array(await readFile(resolve(__dirname, '../public/fonts', name))));
});

function makeRun(overrides: Partial<Run>): Run {
  return {
    text: 'WAVE',
    font: 'Inter',
    size: 48,
    weight: 400,
    width: 100,
    leading: 1.2,
    baseline: 0,
    tracking: 0,
    pairs: {},
    axes: {},
    features: {},
    ...overrides,
  };
}

test('catalog contains all 8 verified OFL-1.1 families without API secrets', async () => {
  const raw = await readFile(resolve(__dirname, 'catalog.json'), 'utf8');
  assert.equal(families.length, 8);
  assert.ok(!/AIza[0-9A-Za-z_-]{20,}/.test(raw), 'catalog must not contain API secrets');

  const expected = [
    'Bodoni Moda',
    'Inter',
    'Roboto Flex',
    'Amiri',
    'Noto Naskh Arabic',
    'Noto Kufi Arabic',
    'IBM Plex Sans',
    'IBM Plex Sans Arabic',
  ];
  for (const name of expected) {
    const fam = families.find((f) => f.name === name);
    assert.ok(fam, `Missing starter family ${name}`);
    assert.equal(fam.license, 'OFL-1.1');
    assert.ok(fam.designer.length > 0, `${name} should have designer`);
    assert.ok(fam.files.length > 0, `${name} should have at least one TTF URL`);
  }
});

test('Arabic marked words produce real Y-down SVG paths, RTL clusters, and mark offsets', async () => {
  const words = ['مِلْح', 'قَمَر', 'نَجْم', 'نَسِيمُ البَحْرِ'];
  const meemIds = new Set<number>();

  for (const text of words) {
    const res = await shape(makeRun({ text, font: 'Amiri', size: 64 }), 'ar');
    assert.ok(res.glyphs.length > 0, `Expected glyphs for ${text}`);
    assert.ok(res.width > 0, `Expected positive width for ${text}`);
    assert.ok(res.tags.includes('init') && res.tags.includes('mark'), 'Amiri should expose Arabic GSUB/GPOS tags');

    for (const g of res.glyphs) {
      assert.notEqual(g.id, 0, `Unexpected .notdef in ${text}`);
      if (g.path) {
        assert.match(g.path, /^M[-\d.,MLQCZ\s]+$/, `Expected valid SVG path for ${text}`);
      }
    }

    // RTL visual order: clusters should be non-increasing
    for (let i = 1; i < res.glyphs.length; i++) {
      assert.ok(
        res.glyphs[i].cluster <= res.glyphs[i - 1].cluster,
        `Expected RTL cluster order in ${text}`,
      );
    }

    // Track distinct contextual glyph IDs for cluster of م
    const meemCluster = text.indexOf('م');
    const meemGlyph = res.glyphs.find((g) => g.cluster === meemCluster);
    if (meemGlyph) meemIds.add(meemGlyph.id);
  }

  assert.ok(meemIds.size >= 2, `Expected contextual م forms across words, got ${[...meemIds]}`);

  // Uniform tracking on Arabic must warn and not alter width
  const base = await shape(makeRun({ text: 'مِلْح', font: 'Amiri', size: 64, tracking: 0 }), 'ar');
  const tracked = await shape(makeRun({ text: 'مِلْح', font: 'Amiri', size: 64, tracking: 8 }), 'ar');
  assert.equal(tracked.width, base.width);
  assert.ok(tracked.warnings.some((w) => /tracking/i.test(w)));
});

test('Required Arabic ligatures stay intact while optional Latin ligatures toggle', async () => {
  const lamAlefDefault = await shape(makeRun({ text: 'لا', font: 'Amiri' }), 'ar');
  const lamAlefNoLiga = await shape(makeRun({ text: 'لا', font: 'Amiri', features: { liga: 0, init: 0 } }), 'ar');
  assert.ok(lamAlefDefault.glyphs.length >= 1);
  assert.deepEqual(
    lamAlefNoLiga.glyphs.map((g) => g.id),
    lamAlefDefault.glyphs.map((g) => g.id),
    'لا required Arabic shaping must stay intact when optional liga is off',
  );
  assert.ok(lamAlefNoLiga.warnings.some((w) => /init/i.test(w)));

  const shadda = await shape(makeRun({ text: 'شَّ', font: 'Amiri' }), 'ar');
  assert.ok(shadda.glyphs.length >= 2, 'شَّ should include base + mark glyphs');

  const fiOn = await shape(makeRun({ text: 'fi', font: 'IBM Plex Sans', features: { liga: 1 } }), 'en');
  const fiOff = await shape(makeRun({ text: 'fi', font: 'IBM Plex Sans', features: { liga: 0 } }), 'en');
  assert.ok(fiOn.tags.includes('liga'));
  assert.ok(fiOn.glyphs.length <= fiOff.glyphs.length);
});

test('Punctuation, Latin pair kerning, and tracking adjust final x origins and width', async () => {
  for (const text of ['after-party', '7–9 pm', 'Tonight — live', 'B-12']) {
    const res = await shape(makeRun({ text, font: 'Inter', size: 32 }), 'en');
    assert.ok(res.glyphs.length >= text.length - 1);
    assert.ok(res.width > 0);
  }

  const base = await shape(makeRun({ text: 'WAVE', font: 'Bodoni Moda', size: 60 }), 'en');
  const kerned = await shape(
    makeRun({
      text: 'WAVE',
      font: 'Bodoni Moda',
      size: 60,
      pairs: { WA: -6, AV: 4 },
      tracking: 2,
    }),
    'en',
  );
  // 3 inter-glyph gaps * 2px tracking + (-6 + 4) pair adjust = +4px delta
  assert.ok(Math.abs(kerned.width - (base.width + 4)) < 0.02);
});

test('Prices with tabular figures (tnum) align widths of 11.00 and 88.00', async () => {
  const p1 = await shape(makeRun({ text: '11.00', font: 'Inter', features: { tnum: 1 } }), 'en');
  const p2 = await shape(makeRun({ text: '88.00', font: 'Inter', features: { tnum: 1 } }), 'en');
  assert.ok(p1.tags.includes('tnum'), 'Inter should expose tnum');
  assert.ok(Math.abs(p1.width - p2.width) < 0.01, `Expected equal tabular widths: ${p1.width} vs ${p2.width}`);
});

test('Variable axes change glyph outlines', async () => {
  const light = await shape(makeRun({ text: 'WAVE', font: 'Inter', weight: 200, axes: { wght: 200 } }), 'en');
  const heavy = await shape(makeRun({ text: 'WAVE', font: 'Inter', weight: 800, axes: { wght: 800 } }), 'en');
  assert.notEqual(light.glyphs[0].path, heavy.glyphs[0].path, 'Variable weight axis should alter glyph path');
});

test('Fallback, missing glyphs, and unsupported features emit explicit warnings', async () => {
  const fallback = await shape(makeRun({ text: 'WAVE', font: 'DoesNotExist' }), 'en');
  assert.ok(fallback.warnings.some((w) => /fell back/i.test(w)));
  assert.ok(fallback.glyphs.length === 4);

  const unsupportedFeat = await shape(
    makeRun({ text: 'WAVE', font: 'Inter', features: { zzzz: 1 } }),
    'en',
  );
  assert.ok(unsupportedFeat.warnings.some((w) => /zzzz/i.test(w)));

  const missingGlyph = await shape(makeRun({ text: 'A\uFFFF', font: 'Inter' }), 'en');
  assert.ok(missingGlyph.warnings.some((w) => /U\+FFFF/i.test(w)));
});

test('addLocal stores private font in memory only and shapes with stable ref', async () => {
  const makeFile = (bytes: Uint8Array, name: string) => Object.assign(new File([new Uint8Array(bytes).buffer as ArrayBuffer], name), { arrayBuffer: async () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) });
  const badFile = makeFile(new Uint8Array([1, 2, 3, 4]), 'broken.ttf');
  await assert.rejects(() => addLocal(badFile), /not a valid TTF\/OTF/);

  const interUrl = families.find((f) => f.name === 'Inter')!.files[0];
  const bytes = new Uint8Array(await (await fetch(interUrl)).arrayBuffer());
  const localFile = makeFile(bytes, 'PrivateTest.ttf');

  const ref = await addLocal(localFile);
  assert.equal(ref, 'Local: PrivateTest');

  const entry = families.find((f) => f.name === ref);
  assert.ok(entry);
  assert.deepEqual(entry.files, []);
  assert.match(entry.license, /Private/i);

  const shaped = await shape(makeRun({ text: 'WAVE', font: ref }), 'en');
  assert.equal(shaped.glyphs.length, 4);
  assert.equal(shaped.warnings.length, 0);
});


test('Arabic embedded gate codes shape as LTR runs and retain their logical code order', async () => {
  for (const text of ['بوابة B-12', 'أين البوابة (B-12)؟']) {
    const mixed = await shape(makeRun({ text, font: 'IBM Plex Sans Arabic', size: 48 }), 'ar');
    const latin = await shape(makeRun({ text: 'B-12', font: 'IBM Plex Sans', size: 48 }), 'en');
    assert.ok(mixed.glyphs.length > latin.glyphs.length, `Arabic and code both shape for ${text}`);
    assert.ok(mixed.width > 0);
    assert.equal(mixed.warnings.filter((w) => /tracking/i.test(w)).length, 0);
    const codeStart = text.indexOf('B-12');
    const codeGlyphs = mixed.glyphs.filter((g) => g.cluster >= codeStart && g.cluster < codeStart + 4);
    assert.equal(codeGlyphs.length, 4, `B-12 should be four LTR glyphs in ${text}`);
    assert.deepEqual(codeGlyphs.map((g) => g.cluster), [codeStart, codeStart + 1, codeStart + 2, codeStart + 3]);
  }
  const isolated = await shape(makeRun({ text: 'أين البوابة ⁦B-12⁩؟', font: 'IBM Plex Sans Arabic' }), 'ar');
  assert.ok(isolated.glyphs.some((g) => g.cluster > 10));
});

test('export preparation removes hidden and guide content and inlines SVG styles', () => {
  document.head.innerHTML = '<style>.ring{fill:none;stroke:#283dd5}.hide{display:none}</style>';
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('viewBox', '0 0 480 360');
  svg.innerHTML = '<circle class="ring" r="100"/><text class="hide">secret</text><text data-guide-kind="derived">guide</text><text>جارٍ تشكيل النص…</text>';
  const cleaned = prepareSvgForExport(svg);
  assert.match(cleaned, /stroke:\s*rgb\(40, 61, 213\)|stroke:#283dd5/i);
  assert.doesNotMatch(cleaned, /secret|guide|جارٍ تشكيل النص/);
});

test('split, single, and overlay PNG canvases preserve the SVG 4:3 viewBox ratio', async () => {
  const dimensions: number[][] = [];
  const originalCreate = document.createElement.bind(document);
  vi.spyOn(document, 'createElement').mockImplementation(((name: string, options?: ElementCreationOptions) => {
    const el = originalCreate(name, options);
    if (name === 'canvas') {
      Object.defineProperty(el, 'getContext', { value: () => ({ scale() {}, drawImage() {} }) });
      Object.defineProperty(el, 'toBlob', { value: (cb: (b: Blob) => void) => cb(new Blob(['png'])) });
      const canvas = el as HTMLCanvasElement;
      const width = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'width')!;
      const height = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, 'height')!;
      Object.defineProperty(canvas, 'width', { get: () => width.get!.call(canvas), set: (v) => { width.set!.call(canvas, v); dimensions[0] = dimensions[0] || []; dimensions[0][0] = v; } });
      Object.defineProperty(canvas, 'height', { get: () => height.get!.call(canvas), set: (v) => { height.set!.call(canvas, v); dimensions[0] = dimensions[0] || []; dimensions[0][1] = v; } });
    }
    return el;
  }) as typeof document.createElement);
  vi.stubGlobal('Image', class { onload: (() => void) | null = null; onerror: (() => void) | null = null; set src(_v: string) { this.onload?.(); } });
  const makeSvg = () => { const el = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); el.setAttribute('viewBox', '0 0 480 360'); return el; };
  for (const view of ['split', 'single', 'overlay'] as const) {
    dimensions.length = 0;
    await exportPngLayout([makeSvg(), makeSvg()], view);
    const [w, h] = dimensions[0];
    assert.equal(w / h, view === 'split' ? 8 / 3 : 4 / 3);
    if (view === 'split') assert.equal((w / 2) / h, 4 / 3);
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

test('JSON import round-trips failure, critique, and Arabic elongation source', async () => {
  const pair = { a: { ...((await import('./model')).seed('ar').a) }, b: (await import('./model')).seed('ar').b, critique: 'Keep the joining readable.', failure: (await import('./model')).seed('ar').b };
  pair.failure.ar.elongationBase = 'مـوجة';
  pair.failure.ar.elongationLevel = 2;
  const json = JSON.stringify({ format: 'orbit-project', version: 1, pair });
  const file = { text: async () => json } as File;
  const loaded = await read(file);
  assert.equal(loaded.critique, pair.critique);
  assert.equal(loaded.failure?.ar.elongationBase, 'مـوجة');
  assert.equal(loaded.failure?.ar.elongationLevel, 2);
});
