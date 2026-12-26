export const RATE = 16000;
export type Segment = { text: string; timestamp: [number, number | null] };

// Cut near a pause, keeping each window inside Whisper's 30-second context.
export function* windows(samples: Float32Array) {
  let start = 0;
  while (start < samples.length) {
    let end = samples.length;
    if (end - start > 29 * RATE) {
      let best = Infinity;
      const radius = RATE / 10;
      for (let at = start + 28 * RATE; at >= start + 21 * RATE; at -= radius / 2) {
        let energy = 0;
        for (let i = at - radius; i < at + radius; i += 4) energy += samples[i] ** 2;
        if (energy < best) { end = at; best = energy; }
      }
    }
    yield { audio: samples.subarray(start, end), offset: start / RATE };
    start = end;
  }
}

function stamp(ms: number) {
  const pad = (n: number, size = 2) => String(Math.floor(n)).padStart(size, '0');
  return pad(ms/3600000) + ':' + pad(ms/60000%60) + ':' + pad(ms/1000%60) + ',' + pad(ms%1000, 3);
}

export function toTranscript(chunks: Segment[], duration: number) {
  const lines: string[] = [];
  let last = 0;
  chunks.forEach(({ text, timestamp: [a,b] }, i) => {
    const start = Math.max(last, Math.round(a * 1000));
    const end = Math.round(1000 * Math.min(duration, b ?? chunks[i+1]?.timestamp[0] ?? duration));
    const clean = text.replace(/\s+/g, ' ').trim();
    if (!clean || !Number.isFinite(start + end) || end <= start || /^\[.*\]$/.test(clean)) return;
    lines.push([lines.length + 1, stamp(start) + ' --> ' + stamp(end), clean].join('\n'));
    last = end;
  });
  return lines.join('\n\n');
}

/** Locate uncovered stretches with enough audible material for a bounded retry. */
export function speechGaps(samples: Float32Array, segments: Segment[]) {
  const duration = samples.length / RATE;
  const ranges: [number, number][] = [];
  let coveredThrough = 0;
  for (const [index, segment] of segments.entries()) {
    const [start, end] = segment.timestamp;
    if (start > coveredThrough) ranges.push([coveredThrough, start]);
    coveredThrough = Math.max(coveredThrough, end ?? segments[index + 1]?.timestamp[0] ?? duration);
  }
  if (coveredThrough < duration) ranges.push([coveredThrough, duration]);

  const block = RATE / 10;
  return ranges.filter(([start, end]) => {
    if (end - start < 2) return false;
    let voicedBlocks = 0;
    for (let from = Math.ceil(start * RATE); from + block <= end * RATE; from += block) {
      let squares = 0;
      for (let i = from; i < from + block; i += 4) squares += samples[i] ** 2;
      if (squares / (block / 4) > 0.005 ** 2) voicedBlocks++;
      if (voicedBlocks >= 5) return true;
    }
    return false;
  });
}
