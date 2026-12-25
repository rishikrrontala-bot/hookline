import { describe, expect, it } from 'vitest';
import { captionAt, coverCrop, sourceCoversClip } from './renderClip';

describe('vertical clip framing', () => {
  it('keeps the source height and pans across a landscape video', () => {
    expect(coverCrop(1920, 1080, 0)).toEqual({ x: 0, y: 0, width: 607.5, height: 1080 });
    expect(coverCrop(1920, 1080, 1).x).toBe(1312.5);
  });

  it('pans vertically in a tall source and leaves a 9:16 frame intact', () => {
    expect(coverCrop(450, 1000, 1)).toEqual({ x: 0, y: 200, width: 450, height: 800 });
    expect(coverCrop(720, 1280, 1)).toEqual({ x: 0, y: 0, width: 720, height: 1280 });
  });

  it('rejects clips outside the source duration', () => {
    expect(sourceCoversClip(41, { start: 10, end: 41 })).toBe(true);
    expect(sourceCoversClip(40, { start: 10, end: 41 })).toBe(false);
    expect(sourceCoversClip(Infinity, { start: 10, end: 41 })).toBe(false);
  });

  it('shows each cue only in its relative time window', () => {
    const captions = [
      { index: 1, start: 0, end: 0.5, text: 'Beginning' },
      { index: 2, start: 0.5, end: 1.5, text: 'Continuation' },
    ];
    expect(captionAt(captions, 0)?.text).toBe('Beginning');
    expect(captionAt(captions, 0.5)?.text).toBe('Continuation');
    expect(captionAt(captions, 1.5)).toBeUndefined();
  });
});
