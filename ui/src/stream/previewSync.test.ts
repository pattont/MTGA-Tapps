import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PALETTE_STORAGE_KEY } from '../palette';
import { STREAM_KIT_STORAGE_KEY, savedOptionsFor, usePreviewOptions } from './previewSync';

function saveFromAnotherTab(value: unknown) {
  window.dispatchEvent(new StorageEvent('storage', { key: STREAM_KIT_STORAGE_KEY, newValue: JSON.stringify(value) }));
}

beforeEach(() => {
  localStorage.clear();
});

afterEach(() => {
  window.history.replaceState(null, '', '/');
});

describe('preview sync', () => {
  it('reads one widget’s saved choices over the defaults', () => {
    const raw = JSON.stringify({ shared: { scale: 150 }, widgets: { record: { hide: ['rank'] } } });
    expect(savedOptionsFor(raw, 'record')).toMatchObject({ scale: 150, hide: ['rank'], bg: 'solid' });
    expect(savedOptionsFor('not json', 'record')).toBeNull();
    expect(savedOptionsFor(null, 'record')).toBeNull();
  });

  it('follows Settings while it is a preview, and rewrites its address', () => {
    const { result } = renderHook(() => usePreviewOptions('?widget=record&demo=1&preview=1'));
    expect(result.current.hide).toEqual([]);
    // A choice saved before records counted calendar days (period) is ignored.
    act(() => saveFromAnotherTab({ shared: { scale: 125 }, widgets: { record: { period: 'today', hide: ['rank', 'deck'] } } }));
    expect(result.current).toMatchObject({ hide: ['rank', 'deck'], scale: 125, demo: true, preview: true });
    expect(window.location.search).toBe('?widget=record&scale=125&hide=rank%2Cdeck&demo=1&preview=1');
  });

  it('takes the page’s palette, else the dashboard’s', () => {
    expect(savedOptionsFor(JSON.stringify({ shared: {}, widgets: {}, palette: 'colorblind' }), 'deck')?.palette).toBe('colorblind');
    expect(savedOptionsFor(JSON.stringify({ shared: {}, widgets: {} }), 'deck')?.palette).toBe('standard');
    localStorage.setItem(PALETTE_STORAGE_KEY, 'colorblind');
    expect(savedOptionsFor(JSON.stringify({ shared: {}, widgets: {} }), 'deck')?.palette).toBe('colorblind');
    // A choice made on the Stream Kit page wins over the dashboard's.
    expect(savedOptionsFor(JSON.stringify({ shared: {}, widgets: {}, palette: 'standard' }), 'deck')?.palette).toBe('standard');
  });

  it('follows the Colors choice while it is a preview', () => {
    const { result } = renderHook(() => usePreviewOptions('?widget=lands&demo=1&preview=1'));
    expect(result.current.palette).toBe('standard');
    act(() => saveFromAnotherTab({ shared: {}, widgets: {}, palette: 'colorblind' }));
    expect(result.current.palette).toBe('colorblind');
    expect(window.location.search).toBe('?widget=lands&palette=colorblind&demo=1&preview=1');
  });

  it('never changes a real (OBS) source', () => {
    const { result } = renderHook(() => usePreviewOptions('?widget=record'));
    act(() => saveFromAnotherTab({ shared: {}, widgets: { record: { hide: ['rank'] } } }));
    expect(result.current.hide).toEqual([]);
  });
});
