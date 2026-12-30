// @vitest-environment jsdom
import 'fake-indexeddb/auto';
import React, { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { defaults, describeFailureChange, SEAL_OUTER_RADIUS, seed, type Mode } from './model';
import { useProject } from './history';

let host: HTMLDivElement;
let root: Root;
let current: ReturnType<typeof useProject>;
function Harness({ mode }: { mode: Mode }) {
  current = useProject(mode);
  return null;
}
function mount(mode: Mode) {
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
  act(() => root.render(React.createElement(Harness, { mode })));
}
afterEach(() => { if (root) act(() => root.unmount()); host?.remove(); });
beforeEach(() => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const entries = new Map<string, string>();
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => { entries.set(key, String(value)); },
    removeItem: (key: string) => { entries.delete(key); },
    clear: () => { entries.clear(); },
  } });
  indexedDB.deleteDatabase('keyval-store');
});

describe('ORBIT project model', () => {
  it('keeps an explicit load across a mode change and saves the loaded draft', () => {
    mount('en');
    const imported = seed('ar');
    imported.b.ar.text = 'بوابة';
    act(() => {
      root.render(React.createElement(Harness, { mode: 'ar' }));
      current.load(imported);
    });
    expect(current.pair).toEqual(imported);
    expect(JSON.parse(localStorage.getItem('orbit:draft:ar')!)).toEqual(imported);
  });

  it('creates exact 55 and 75 unit circular seal seeds and SEAL_OUTER_RADIUS', () => {
    expect(SEAL_OUTER_RADIUS).toBe(149.4);
    const pair = seed('mix');
    expect(pair.a.p.radius).toBe(55);
    expect(pair.b.p.radius).toBe(75);
    expect(seed('en').a.p.radius).toBe(55);
    expect(seed('ar').b.p.radius).toBe(75);
    expect(pair.a.en.text).toBe('WAVE');
    expect(pair.a.ar.text).toBe('مَوْجَة');
  });

  it('keeps script modes isolated and blank canvases script clean', () => {
    expect(seed('en', true).b.ar.text).toBe('');
    expect(seed('ar', true).b.en.text).toBe('');
    expect(seed('mix', true).b.en.text).toBe('');
    mount('en');
    act(() => current.edit({ en: { ...current.pair.b.en, text: 'TIDE' } }));
    act(() => root.render(React.createElement(Harness, { mode: 'ar' })));
    expect(current.pair.b.ar.text).toBe('مَوْجَة');
    act(() => current.edit({ ar: { ...current.pair.b.ar, text: 'نَجْم' } }));
    act(() => root.render(React.createElement(Harness, { mode: 'en' })));
    expect(current.pair.b.en.text).toBe('TIDE');
    act(() => root.render(React.createElement(Harness, { mode: 'ar' })));
    expect(current.pair.b.ar.text).toBe('نَجْم');
  });

  it('stores first failure so it survives Undo/Redo and clears on pin/swap/reset/load', () => {
    mount('en');
    const original = current.pair.b;
    act(() => current.edit({ fx: 'wave', p: { ...current.pair.b.p, amplitude: 75.25 } }));
    act(() => current.act('fail'));
    expect(current.pair.failure?.p.amplitude).toBe(75.25);
    act(() => current.act('undo'));
    expect(current.pair.b.p.amplitude).toBe(defaults.amplitude);
    expect(current.pair.failure?.p.amplitude).toBe(75.25);
    act(() => current.act('redo'));
    expect(current.pair.b.p.amplitude).toBe(75.25);
    expect(current.pair.failure?.p.amplitude).toBe(75.25);
    expect(original.p.amplitude).toBe(defaults.amplitude);

    act(() => current.act('pin'));
    expect(current.pair.failure).toBeUndefined();
    act(() => current.act('fail'));
    expect(current.pair.failure).toBeDefined();
    act(() => current.act('swap'));
    expect(current.pair.failure).toBeUndefined();
    act(() => current.act('fail'));
    act(() => current.act('reset'));
    expect(current.pair.failure).toBeUndefined();
    act(() => current.act('fail'));
    act(() => current.load(seed('en')));
    expect(current.pair.failure).toBeUndefined();
  });

  it('reports actual changed values in describeFailureChange', () => {
    const pair = seed('en');
    const failed = structuredClone(pair.b);
    failed.fx = 'wave';
    failed.p.amplitude = 48;
    const currentWave = structuredClone(pair.b);
    currentWave.fx = 'wave';
    currentWave.p.amplitude = 18;

    const msg = describeFailureChange(failed, currentWave, pair.a);
    expect(msg).toContain('wave');
    expect(msg).toContain('amplitude');
    expect(msg).toContain('48');
    expect(msg).not.toContain('angle');

    const arMsg = describeFailureChange(failed, currentWave, pair.a, true);
    expect(arMsg).toContain('السعة');
    expect(arMsg).toContain('48');

    const sameAsCurrent = describeFailureChange(failed, failed, pair.a);
    expect(sameAsCurrent).toContain('treatment');
  });

  it('supports optional Run.elongationBase and Run.elongationLevel', () => {
    const pair = seed('ar');
    pair.b.ar.elongationBase = 'موجة';
    pair.b.ar.elongationLevel = 2;
    expect(pair.b.ar.elongationBase).toBe('موجة');
    expect(pair.b.ar.elongationLevel).toBe(2);
  });

  it('pins, swaps and resets whole documents without mutating earlier snapshots', () => {
    mount('en');
    act(() => current.edit({ en: { ...current.pair.b.en, text: 'BEND' } }));
    act(() => current.act('pin'));
    expect(current.pair.a.en.text).toBe('BEND');
    act(() => current.edit({ en: { ...current.pair.b.en, text: 'WARP' } }));
    act(() => current.act('swap'));
    expect(current.pair.a.en.text).toBe('WARP');
    expect(current.pair.b.en.text).toBe('BEND');
    act(() => current.act('reset'));
    expect(current.pair).toEqual(seed('en'));
  });
});
