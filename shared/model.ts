export type Mode = 'en' | 'ar' | 'mix';
export type Fx = 'straight' | 'diagonal' | 'vertical' | 'arc' | 'seal' | 'wave' | 'ribbon' | 'perspective' | 'cylinder' | 'extrusion' | 'overlap' | 'motion';
export type Map = Record<string, number>;

export const SEAL_OUTER_RADIUS = 149.4;

export interface Run {
  text: string;
  font: string;
  size: number;
  weight: number;
  width: number;
  leading: number;
  baseline: number;
  tracking: number;
  pairs: Map;
  axes: Map;
  features: Map;
  elongationBase?: string;
  elongationLevel?: number;
}

export interface Doc {
  mode: Mode;
  en: Run;
  ar: Run;
  fx: Fx;
  p: Map;
  ink: string;
  paper: string;
  align: 'start' | 'center' | 'end';
  layout: 'en' | 'ar' | 'stack' | 'side';
  inline: string;
  grid: string[];
  lesson: string;
}

export interface Pair {
  a: Doc;
  b: Doc;
  failure?: Doc;
  critique: string;
}

export interface Preset { doc: Doc; focus: string }
export interface Clock { t: number; playing: boolean; loop: boolean }
export interface Editor {
  d: Doc;
  set: (patch: Partial<Doc>) => void;
  script: 'en' | 'ar';
  setScript: (s: 'en' | 'ar') => void;
  insert: (s: string) => void;
  clock: Clock;
  tick: (patch: Partial<Clock>) => void;
}

/** Treatment parameters are numeric so controls, history and project files share one exact representation. */
export const defaults: Map = {
  angle: 0, radius: 110, start: -90, amplitude: 18, wavelength: 160, phase: 0,
  topRadius: 110, bottomRadius: 110, bend: 1, perspective: 0.18, cylinderRadius: 110,
  cylinderRotation: 0, depth: 12, depthAngle: 45, light: 315, opacity: 0.65,
  offsetX: 8, offsetY: 8, duration: 1800, hold: 500, zoom: 1, gridSnap: 10,
  handle1: 0, handle2: 0, layer: 0, startAmplitude: 0, startPhase: 0, easing: 1, lineGap: 1.4, magnification: 1, view: 1,
};

const run = (text: string, font: string, size: number, weight: number): Run => ({
  text, font, size, weight, width: 100, leading: 1.25, baseline: 0, tracking: 0,
  pairs: {}, axes: {}, features: {},
});

function makeDoc(mode: Mode, blank = false): Doc {
  const enText = blank || mode === 'ar' ? '' : mode === 'mix' ? 'WAVE' : 'WAVE';
  const arText = blank || mode === 'en' ? '' : mode === 'mix' ? 'مَوْجَة' : 'مَوْجَة';
  return {
    mode,
    en: run(enText, mode === 'mix' ? 'IBM Plex Sans' : 'Bodoni Moda', mode === 'mix' ? 56 : 76, 500),
    ar: run(arText, mode === 'mix' ? 'IBM Plex Sans Arabic' : 'IBM Plex Sans Arabic', mode === 'mix' ? 54 : 62, 500),
    fx: blank ? 'straight' : 'seal',
    p: { ...defaults, ...(mode === 'en' || mode === 'ar' ? { radius: 55, topRadius: 55, bottomRadius: 55 } : {}) },
    ink: '#101331', paper: '#FAF9F4', align: 'center', layout: mode === 'ar' ? 'ar' : mode === 'mix' ? 'stack' : 'en',
    inline: '', grid: [], lesson: mode === 'mix' ? 'circular-wordmark' : '',
  };
}

export function seed(mode: Mode, blank = false): Pair {
  const a = makeDoc(mode, blank);
  const b = structuredClone(a);
  a.p.radius = a.p.topRadius = a.p.bottomRadius = 55;
  b.p.radius = b.p.topRadius = b.p.bottomRadius = 75;
  if (!blank) { a.lesson = 'circular-wordmark'; b.lesson = 'circular-wordmark'; }
  return { a, b, critique: '' };
}

const PARAM_LABELS: Record<string, [string, string]> = {
  radius: ['radius', 'نصف القطر'],
  topRadius: ['top radius', 'نصف القطر العلوي'],
  bottomRadius: ['bottom radius', 'نصف القطر السفلي'],
  angle: ['angle', 'الزاوية'],
  start: ['start angle', 'زاوية البداية'],
  amplitude: ['amplitude', 'السعة'],
  wavelength: ['wavelength', 'الطول الموجي'],
  phase: ['phase', 'الطور'],
  bend: ['bend', 'الانحناء'],
  perspective: ['perspective', 'المنظور'],
  cylinderRadius: ['cylinder radius', 'نصف قطر الأسطوانة'],
  cylinderRotation: ['cylinder rotation', 'دوران الأسطوانة'],
  depth: ['depth', 'العمق'],
  depthAngle: ['depth angle', 'زاوية العمق'],
  light: ['light', 'الإضاءة'],
  opacity: ['opacity', 'الشفافية'],
  offsetX: ['offset X', 'الإزاحة الأفقية'],
  offsetY: ['offset Y', 'الإزاحة العمودية'],
  duration: ['duration', 'المدة'],
  hold: ['hold', 'التوقف'],
  lineGap: ['line gap', 'تباعد الأسطر'],
};

const RUN_FIELDS: Array<{ key: keyof Pick<Run, 'size' | 'weight' | 'width' | 'leading' | 'baseline' | 'tracking' | 'elongationLevel'>; en: string; ar: string }> = [
  { key: 'size', en: 'size', ar: 'الحجم' },
  { key: 'weight', en: 'weight', ar: 'السماكة' },
  { key: 'width', en: 'width', ar: 'العرض' },
  { key: 'leading', en: 'leading', ar: 'تباعد الأسطر' },
  { key: 'baseline', en: 'baseline', ar: 'خط الأساس' },
  { key: 'tracking', en: 'tracking', ar: 'التباعد' },
  { key: 'elongationLevel', en: 'elongation', ar: 'التطويل' },
];

function diffRun(failRun: Run, refRun: Run, prefix: string, isAr: boolean, out: string[]) {
  if (failRun.font !== refRun.font) out.push(`${prefix}${isAr ? 'الخط' : 'font'} ${refRun.font} → ${failRun.font}`);
  if (failRun.text !== refRun.text) out.push(`${prefix}${isAr ? 'النص' : 'text'} ${refRun.text || '∅'} → ${failRun.text || '∅'}`);
  for (const field of RUN_FIELDS) {
    const fv = failRun[field.key];
    const rv = refRun[field.key];
    if (fv !== rv && (fv !== undefined || rv !== undefined)) {
      out.push(`${prefix}${isAr ? field.ar : field.en} ${rv ?? 0} → ${fv ?? 0}`);
    }
  }
}

/** Describes the actual parameters or typography values that differ for the marked failure state. */
export function describeFailureChange(failure: Doc, current: Doc, baseline: Doc, isAr = false): string {
  const compareDocs = (ref: Doc): string[] => {
    const diffs: string[] = [];
    if (failure.fx !== ref.fx) diffs.push(`${isAr ? 'المعالجة' : 'treatment'} ${ref.fx} → ${failure.fx}`);
    const keys = new Set([...Object.keys(defaults), ...Object.keys(failure.p), ...Object.keys(ref.p)]);
    for (const k of keys) {
      const fv = failure.p[k] ?? defaults[k];
      const rv = ref.p[k] ?? defaults[k];
      if (fv !== rv) {
        const label = PARAM_LABELS[k] ? (isAr ? PARAM_LABELS[k][1] : PARAM_LABELS[k][0]) : k;
        diffs.push(`${label} ${rv} → ${fv}`);
      }
    }
    diffRun(failure.en, ref.en, failure.mode === 'mix' ? 'EN ' : '', isAr, diffs);
    diffRun(failure.ar, ref.ar, failure.mode === 'mix' ? 'AR ' : '', isAr, diffs);
    if (failure.layout !== ref.layout) diffs.push(`${isAr ? 'التخطيط' : 'layout'} ${ref.layout} → ${failure.layout}`);
    if (failure.align !== ref.align) diffs.push(`${isAr ? 'المحاذاة' : 'align'} ${ref.align} → ${failure.align}`);
    return diffs;
  };

  let diffs = compareDocs(current);
  if (!diffs.length) diffs = compareDocs(baseline);
  if (!diffs.length) return `${failure.fx} (${isAr ? 'دون تغيير' : 'unchanged'})`;
  return `${failure.fx} (${diffs.slice(0, 3).join(', ')})`;
}
