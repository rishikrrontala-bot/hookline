import { describe, expect, it } from 'vitest';
import { RATE, toTranscript, windows } from './speech';
import { ingest } from '../../engine/ingest';
import { analyze } from '../../engine/pipeline';
import { correctedClip } from './captionEdits';

const srt = toTranscript([
  { timestamp: [0, 4.9999], text: 'Our first studio was a kitchen.' },
  { timestamp: [5, 11], text: 'We filmed the whole show using two phones.' },
], 10);

describe('video transcription', () => {
  it('keeps every sample once, splitting near pauses inside the model context', () => {
    const audio = new Float32Array(67 * RATE).fill(0.2);
    audio.fill(0, 23 * RATE, 24 * RATE);
    const batches = [...windows(audio)];
    expect(batches[1].offset).toBeGreaterThan(23);
    expect(batches[1].offset).toBeLessThan(24);
    expect(batches.every(b => b.audio.length <= RATE * 29)).toBe(true);
    expect(batches.reduce((n,b) => n + b.audio.length, 0)).toEqual(audio.length);
  });
  it('rounds across a second boundary and caps model timestamps at EOF', () => {
    expect(srt).toContain('00:00:05,000');
    expect(ingest(srt).durationSec).toBe(10);
    expect(ingest(srt).hasRealTimings).toBe(true);
  });
  it('filters silence tags and incomplete or reversed timestamps', () => {
    expect(toTranscript([{timestamp:[0,1], text:'[Music]'}, {timestamp:[2,1], text:'bad'}], 2)).toBe('');
    expect(toTranscript([{timestamp:[1,null], text:'Last sentence.'}], 3)).toContain('00:00:03,000');
  });
  it('can make one short video cut without changing transcript-only defaults', () => {
    expect(analyze(srt).clips).toHaveLength(0);
    const result = analyze(srt, {videoSource:true});
    expect(result.clips).toHaveLength(1);
    expect(result.clips[0].durationSec).toBe(10);
    const updated = correctedClip(result.clips[0], {1:'Our first studio'});
    expect(updated.srt).toContain('Our first studio');
    expect(updated.vtt).toContain('Our first studio');
    expect(updated.captions[0].text).toBe('Our first studio');
    expect(updated.captions[0].end).toBe(result.clips[0].captions[0].end);
  });
});
