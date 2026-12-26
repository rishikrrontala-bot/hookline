import { describe, expect, it } from 'vitest';
import { buildFaceTrack, type FaceFrame, type FaceSample } from './faceFraming';
import { coverCrop } from './renderClip';

const landscape = 16 / 9;
const face = (x: number, jaw = 0, y = 0.5): FaceSample =>
  ({ x, y, width: 0.16, height: 0.28, jaw });
const frame = (second: number, faces: FaceSample[] = [], cut = false): FaceFrame =>
  ({ second, faces, cut });

describe('automatic face framing', () => {
  it('centers an off-axis face using the same crop geometry as video export', () => {
    const track = buildFaceTrack([frame(0, [face(0.72)])], landscape)!;
    const crop = coverCrop(1920, 1080, track.at(0));
    expect(crop.x + crop.width / 2).toBeCloseTo(1920 * 0.72);
    expect(track.at(-1)).toBe(track.at(12));
  });

  it('pans vertically in a source narrower than 9:16', () => {
    const track = buildFaceTrack([frame(0, [face(0.5, 0, 0.66)])], 1 / 3)!;
    const crop = coverCrop(360, 1080, track.at(0));
    expect(crop.y + crop.height / 2).toBeCloseTo(1080 * 0.66);
  });

  it('keeps the same framing through short misses and interpolates smoothly after motion', () => {
    const track = buildFaceTrack([
      frame(0, [face(0.65)]),
      frame(0.2),
      frame(0.4),
      frame(0.6, [face(0.72)]),
    ], landscape)!;
    expect(track.at(0.4)).toBe(track.at(0));
    expect(track.at(0.5)).toBeGreaterThan(track.at(0.4));
    expect(track.at(0.5)).toBeLessThan(track.at(0.6));
    expect(track.detectedFrames).toBe(2);
  });

  it('switches at a detected cut without starting a pan in the previous shot', () => {
    const track = buildFaceTrack([
      frame(0, [face(0.24)]),
      frame(0.2, [face(0.24)]),
      frame(0.4, [face(0.76)], true),
    ], landscape)!;
    expect(track.at(0.39)).toBeCloseTo(track.at(0.2));
    expect(track.at(0.4) - track.at(0.39)).toBeGreaterThan(0.7);
    expect(track.switches).toEqual([]);
  });

  it('opens on the speaker even when a larger listener is visible', () => {
    const frames = Array.from({ length: 12 }, (_, i) => frame(i * 0.2, [
      { ...face(0.25), width: 0.25 }, face(0.73, i % 2 ? 0.39 : 0),
    ]));
    const track = buildFaceTrack(frames, landscape)!;
    expect(track.at(0)).toBeGreaterThan(0.72);
    expect(track.at(2)).toBeGreaterThan(0.72);
    expect(track.switches).toEqual([]);
  });

  it('cuts between three speakers without panning ahead of a handoff', () => {
    const positions = [0.25, 0.5, 0.75];
    const talkers = [0, 2, 1, 0];
    const frames = Array.from({ length: 48 }, (_, i) => frame(i * 0.2, positions.map((x, person) => ({
      ...face(x),
      lip: person === talkers[Math.floor(i / 12)] && i % 2 ? 0.14 : 0.026,
    }))));
    const track = buildFaceTrack(frames, landscape)!;
    expect(track.switches).toHaveLength(3);
    expect(track.at(1)).toBeLessThan(0.25);
    expect(track.at(3)).toBeGreaterThan(0.75);
    expect(track.at(5.5)).toBeCloseTo(0.5);
    expect(track.at(8)).toBeLessThan(0.25);
    const [first] = track.switches;
    expect(first).toBeGreaterThanOrEqual(2.2);
    expect(first).toBeLessThanOrEqual(2.8);
    expect(track.at(first) - track.at(first - 0.001)).toBeGreaterThan(0.7);
  });

  it('does not label a short camera dissolve as a speaker change', () => {
    const frames = Array.from({ length: 36 }, (_, i) => frame(i / 10, [
      ...(i < 15 ? [face(0.3)] : []),
      ...(i >= 13 ? [face(0.7, i % 2 ? 0.35 : 0)] : []),
    ]));
    const track = buildFaceTrack(frames, landscape)!;
    expect(track.at(2)).toBeGreaterThan(0.7);
    expect(track.switches).toEqual([]);
  });

  it('holds framing through a listener smile and brief isolated reaction', () => {
    const frames = Array.from({ length: 40 }, (_, i) => frame(i * 0.2, [
      face(0.25, i < 9 && i % 2 ? 0.3 : 0),
      { ...face(0.73, i === 18 ? 0.55 : i >= 24 ? 0.35 : 0), width: 0.2 },
    ]));
    const track = buildFaceTrack(frames, landscape)!;
    expect(track.at(7)).toBeLessThan(0.25);
    expect(track.switches).toEqual([]);
  });

  it('rejects an isolated false opening detection before a stable speaker', () => {
    const track = buildFaceTrack([
      frame(0, [face(0.3)]), frame(0.2, [face(0.6)]),
      frame(0.4, [face(0.61)]), frame(0.6, [face(0.6)]),
    ], landscape)!;
    expect(track.at(0)).toBeCloseTo(track.at(0.2));
    expect(track.at(0)).toBeGreaterThan(0.6);
  });

  it('returns no track if there are no reliable faces', () => {
    expect(buildFaceTrack([frame(0), frame(0.2)], landscape)).toBeNull();
  });
});
