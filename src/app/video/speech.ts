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
