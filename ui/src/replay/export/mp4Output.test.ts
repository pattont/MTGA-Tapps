// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chunkMetadata, EncodedFrames } from './mp4Encoder';

async function writeFrames(ticks: number[], size: number, durations?: number[]) {
  const config = { codec: 'vp09.00.40.08', width: 1280, height: 720, fps: 30 };
  const frames = new EncodedFrames();
  for (const [i, tick] of ticks.entries()) {
    frames.push({
      data: new Uint8Array(size).fill(i + 1),
      type: i === 0 ? 'key' : 'delta',
      timestamp: Math.round(tick * 1e6 / config.fps),
      duration: Math.round((durations?.[i] ?? 1) * 1e6 / config.fps),
      meta: chunkMetadata('vp9', config, undefined, i > 0),
    });
  }
  expect(frames.bytes).toBe(ticks.length * size);
  const file = await frames.finish('vp9', config);
  expect(file.type).toBe('video/mp4');
  const buffer = await file.arrayBuffer();
  const view = new DataView(buffer);
  // All box names are in the first 64 KB of this small sample table.
  const header = new TextDecoder('latin1').decode(buffer.slice(0, 64 * 1024));
  return { header, view, bytes: new Uint8Array(buffer) };
}

describe('batched MP4 output', () => {
  it('patches the header and preserves decode order across two batches and a partial batch', async () => {
    const size = 1024 * 1024 + 3;
    const ticks = [0, 1, 2, 4, 3, 5, 6, 8, 7];
    const file = await writeFrames(ticks, size);
    expect(file.header.indexOf('moov')).toBeGreaterThan(0);
    expect(file.header.indexOf('moov')).toBeLessThan(file.header.indexOf('mdat'));
    expect(file.header.indexOf('ctts')).toBeGreaterThan(0);
    const start = file.view.getUint32(file.header.indexOf('stco') + 12);
    expect(file.bytes.length - start).toBe(ticks.length * size);
    for (const i of ticks.keys()) {
      const bytes = file.bytes.subarray(start + i * size, start + (i + 1) * size);
      expect(bytes.every((value) => value === i + 1)).toBe(true);
    }
  });

  it('writes the exact hold times and final two ticks into the MP4 sample table', async () => {
    const file = await writeFrames([0, 60, 88, 89], 100, [60, 28, 1, 1]);
    const stts = file.header.indexOf('stts');
    expect(stts).toBeGreaterThan(0);
    const count = file.view.getUint32(stts + 8);
    expect(count).toBe(3);
    const entries = Array.from({ length: count }, (_, i) => [
      file.view.getUint32(stts + 12 + i * 8),
      file.view.getUint32(stts + 16 + i * 8),
    ]);
    expect(entries).toEqual([[1, 60], [1, 28], [2, 1]]);
  });
});
