import { del, get, set } from 'idb-keyval';
import type { Pair } from './model';

const MANIFEST_KEY = 'orbit:archive:names';
const DB_PREFIX = 'orbit:archive:project:';
const clone = <T,>(x: T): T => structuredClone(x);
const isPair = (x: unknown): x is Pair => {
  if (!x || typeof x !== 'object') return false;
  const p = x as Partial<Pair>;
  return !!p.a && !!p.b && typeof p.critique === 'string' && ['en', 'ar', 'mix'].includes(String(p.a.mode)) && ['en', 'ar', 'mix'].includes(String(p.b.mode));
};
function readNames(): string[] {
  try {
    const data: unknown = JSON.parse(localStorage.getItem(MANIFEST_KEY) ?? '[]');
    return Array.isArray(data) ? [...new Set(data.filter((n): n is string => typeof n === 'string' && !!n.trim()))] : [];
  } catch { return []; }
}
function writeNames(names: string[]) { localStorage.setItem(MANIFEST_KEY, JSON.stringify([...new Set(names)])); }
function key(name: string) { return `${DB_PREFIX}${name.trim()}`; }
function ensureName(name: string) {
  if (!name.trim()) throw new TypeError('Give this project a name.');
  if (name.trim().length > 120) throw new RangeError('Project names must be 120 characters or fewer.');
}

export async function names(): Promise<string[]> { return readNames().sort((a, b) => a.localeCompare(b)); }
export async function save(name: string, pair: Pair): Promise<void> {
  ensureName(name);
  if (!isPair(pair)) throw new TypeError('Cannot save an invalid project pair.');
  const cleanedName = name.trim();
  await set(key(cleanedName), clone(pair));
  try { writeNames([...readNames().filter(n => n !== cleanedName), cleanedName]); }
  catch (error) { await del(key(cleanedName)); throw error; }
}
export async function reopen(name: string): Promise<Pair> {
  ensureName(name);
  const value: unknown = await get(key(name.trim()));
  if (!isPair(value)) throw new Error(value === undefined ? `Saved project “${name}” was not found.` : `Saved project “${name}” is damaged.`);
  return clone(value);
}
export async function remove(name: string): Promise<void> {
  ensureName(name);
  await del(key(name.trim()));
  writeNames(readNames().filter(n => n !== name.trim()));
}

function portablePair(pair: Pair): Pair {
  const result = clone(pair);
  const cleanDoc = (doc: Pair['a']) => {
    for (const script of ['en', 'ar'] as const) {
      const font = doc[script].font;
      if (/^(data:|blob:|local:|file:)/i.test(font)) doc[script].font = 'Local font — reselect after import';
    }
  };
  cleanDoc(result.a); cleanDoc(result.b);
  if (result.failure) cleanDoc(result.failure);
  return result;
}

export function prepareSvgForExport(
  source: SVGSVGElement | string,
  opts: { transparentPaper?: boolean } = {},
): string {
  const markup = typeof source === 'string' ? source : new XMLSerializer().serializeToString(source);
  const parsed = new DOMParser().parseFromString(markup, 'image/svg+xml');
  const svg = parsed.documentElement as unknown as SVGSVGElement;
  if (!svg || svg.localName !== 'svg') throw new TypeError('PNG export requires an SVG document.');

  // Inline browser-resolved declarations so the image remains styled outside the page.
  if (typeof source !== 'string' && typeof getComputedStyle === 'function') {
    const sourceNodes = [source, ...Array.from(source.querySelectorAll('*'))];
    const targetNodes = [svg, ...Array.from(svg.querySelectorAll('*'))];
    sourceNodes.forEach((node, i) => {
      const target = targetNodes[i] as SVGElement | undefined;
      if (!target || !(node instanceof Element)) return;
      const computed = getComputedStyle(node);
      const declarations: string[] = [];
      for (let j = 0; j < computed.length; j++) {
        const name = computed.item(j);
        const value = computed.getPropertyValue(name);
        if (value) declarations.push(`${name}:${value}`);
      }
      if (declarations.length) target.setAttribute('style', declarations.join(';'));
    });
  }
  svg.querySelectorAll('style, script, [data-guide-kind], .proof-guide, .guide, .status, [role="status"]').forEach((el) => el.remove());
  svg.querySelectorAll('text, tspan, g, path, circle, rect, line, polygon, polyline, ellipse').forEach((el) => {
    const style = (el.getAttribute('style') || '').toLowerCase();
    const hidden = el.hasAttribute('hidden') || el.getAttribute('aria-hidden') === 'true' ||
      el.getAttribute('display') === 'none' || /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:[;\s]|$))/.test(style);
    if (hidden) el.remove();
  });
  svg.querySelectorAll('text, tspan').forEach((el) => {
    if (/^(?:shaping|جارٍ تشكيل النص…?)$/i.test((el.textContent || '').trim())) el.remove();
  });
  if (!opts.transparentPaper) {
    const paper = parsed.createElementNS('http://www.w3.org/2000/svg', 'rect');
    paper.setAttribute('x', '0'); paper.setAttribute('y', '0');
    paper.setAttribute('width', '100%'); paper.setAttribute('height', '100%');
    paper.setAttribute('fill', '#FAF9F4');
    svg.insertBefore(paper, svg.firstChild);
  }
  return new XMLSerializer().serializeToString(svg);
}

function svgSize(svg: SVGSVGElement): { width: number; height: number } {
  const vb = svg.viewBox?.baseVal;
  if (vb && vb.width > 0 && vb.height > 0) return { width: vb.width, height: vb.height };
  const width = Number(svg.getAttribute('width')) || 480;
  const height = Number(svg.getAttribute('height')) || 360;
  return { width, height };
}

export async function exportPngLayout(
  svgs: SVGSVGElement[],
  view: 'split' | 'single' | 'overlay',
): Promise<Blob> {
  const sources = svgs.slice(0, 2);
  if (!sources.length) throw new Error('PNG export needs at least one proof SVG.');
  const { width: vbW, height: vbH } = svgSize(sources[0]);
  const logicalWidth = view === 'split' ? vbW * 2 : vbW;
  const logicalHeight = vbH;
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(logicalWidth * 2);
  canvas.height = Math.round(logicalHeight * 2);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('PNG export is unavailable because canvas could not be created.');
  ctx.scale(2, 2);
  const imageFor = (svg: SVGSVGElement) => new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => reject(new Error('A specimen SVG could not be rendered for PNG export.'));
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(prepareSvgForExport(svg))}`;
  });
  const images = await Promise.all(sources.map(imageFor));
  const drawContained = (image: HTMLImageElement, svg: SVGSVGElement, x: number) => {
    const source = svgSize(svg);
    const scale = Math.min(vbW / source.width, vbH / source.height);
    const width = source.width * scale;
    const height = source.height * scale;
    ctx.drawImage(image, x + (vbW - width) / 2, (vbH - height) / 2, width, height);
  };
  if (view === 'split') {
    images.forEach((image, i) => drawContained(image, sources[i], i * vbW));
  } else {
    images.forEach((image) => drawContained(image, sources[images.indexOf(image)], 0));
  }
  return new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('Canvas could not produce a PNG.')), 'image/png'));
}

export async function download(
  kind: 'png' | 'txt' | 'json',
  pair: Pair,
  svgs: SVGSVGElement[] = [],
  opts: { view?: 'split' | 'single' | 'overlay' } = {},
): Promise<void> {
  let blob: Blob;
  let filename: string;
  if (kind === 'json') {
    blob = new Blob([JSON.stringify({ format: 'orbit-project', version: 1, pair: portablePair(pair) }, null, 2)], { type: 'application/json' });
    filename = 'orbit-project.json';
  } else if (kind === 'txt') {
    const line = (label: string, doc: Pair['a']) => `${label}\nEnglish: ${doc.en.text}\nArabic: ${doc.ar.text}\nMode: ${doc.mode} | Treatment: ${doc.fx}\nFonts: ${doc.en.font}; ${doc.ar.font}\n`;
    blob = new Blob([`${line('A — pinned proof', pair.a)}\n${line('B — working proof', pair.b)}\n${pair.failure ? line('First failure', pair.failure) + '\n' : ''}Critique: ${pair.critique || '(none)'}`], { type: 'text/plain;charset=utf-8' });
    filename = 'orbit-transcript.txt';
  } else {
    blob = await exportPngLayout(svgs, opts.view || 'split');
    filename = 'orbit-comparison.png';
  }
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a'); anchor.href = url; anchor.download = filename; anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

export async function read(file: File): Promise<Pair> {
  let value: unknown;
  try { value = JSON.parse(await file.text()); }
  catch { throw new Error('This file is not valid project JSON.'); }
  const candidate = value && typeof value === 'object' && 'pair' in value ? (value as { pair: unknown }).pair : value;
  if (!isPair(candidate)) throw new Error('This file does not contain a valid ORBIT project.');
  return clone(candidate);
}
