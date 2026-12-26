import { env, pipeline } from '@huggingface/transformers';
import wasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import { windows, RATE, speechGaps, toTranscript, type Segment } from './speech';

env.allowLocalModels = false;
const runtime = env.backends.onnx.wasm!;
runtime.numThreads = 1;
runtime.wasmPaths = { wasm: new URL(wasm, self.location.href).href };
let lastMessage = '';
function progress(message: string) {
  if (message !== lastMessage) self.postMessage({ message });
  lastMessage = message;
}

self.onmessage = async ({ data }: MessageEvent<Float32Array>) => {
  let loading = true;
  try {
    progress('Loading the English speech model…');
    const recognize = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-base.en', {
      revision: '51eefc0af78b103839eda9e7e4f4186acc6517fe',
      device: 'wasm', dtype: 'q8',
      progress_callback: event => {
        if (event.status === 'progress' && event.file.endsWith('.onnx')) {
          const part = event.file.startsWith('onnx/encoder') ? 'encoder' : 'decoder';
          progress('Loading speech ' + part + ' · ' + Math.round(event.loaded / 1e6) + ' MB');
        }
      },
    });
    loading = false;
    const chunks: Segment[] = [];
    const duration = data.length / RATE;
    async function decode(audio: Float32Array): Promise<Segment[]> {
      const output = await recognize(audio, { return_timestamps: true });
      const result = Array.isArray(output) ? output[0] : output;
      const length = audio.length / RATE;
      return (result.chunks ?? []).flatMap(({ text, timestamp: [start, end] }, index, group) => {
        const boundedEnd = Math.min(end ?? group[index + 1]?.timestamp[0] ?? length, length);
        if (start < 0 || boundedEnd <= start || !text.trim() || /^\[.*\]$/.test(text.trim())) return [];
        return [{ text, timestamp: [start, boundedEnd] } as Segment];
      }).sort((a, b) => a.timestamp[0] - b.timestamp[0]);
    }

    function append(segments: Segment[], offset: number) {
      for (const segment of segments) {
        chunks.push({
          text: segment.text,
          timestamp: [segment.timestamp[0] + offset, (segment.timestamp[1] ?? 0) + offset],
        });
      }
    }

    for (const { audio, offset } of windows(data)) {
      const seconds = Math.floor(offset) + ' of ' + Math.ceil(duration) + ' seconds';
      progress('Transcribing English speech · ' + seconds + ' processed');
      if (!audio.some(v => Math.abs(v) > 0.003)) continue;
      const recognized = await decode(audio);
      append(recognized, offset);
      // Whisper can skip a whole window or drop speech near the edge.
      // Revisit only uncovered spans with audible energy.
      for (const [start, end] of speechGaps(audio, recognized)) {
        progress('Checking missed speech · ' + seconds);
        const from = Math.ceil(start * RATE);
        const to = Math.floor(end * RATE);
        const length = to - from;
        const parts = Math.ceil(length / (RATE * 8));
        for (let part = 0; part < parts; part++) {
          const begin = from + Math.round(length * part / parts);
          const finish = from + Math.round(length * (part + 1) / parts);
          const retryAudio = audio.subarray(begin, finish);
          const retryOffset = offset + begin / RATE;
          if (!speechGaps(retryAudio, []).length) continue;
          const retry = await decode(retryAudio);
          if (retry.length) {
            append(retry, retryOffset);
          } else {
            // A short pass without timestamp tokens can recover text that
            // Whisper transcribed but failed to align. Keep it within this
            // small known gap, with approximate timing.
            const output = await recognize(retryAudio, { return_timestamps: false });
            const result = Array.isArray(output) ? output[0] : output;
            const text = result.text.trim();
            if (text) append([{ text, timestamp: [0, retryAudio.length / RATE] }], retryOffset);
          }
        }
      }
    }
    chunks.sort((a, b) => a.timestamp[0] - b.timestamp[0]);
    const srt = toTranscript(chunks, duration);
    if (!srt) throw new Error('No English speech was detected. Try a clearer recording or import subtitles.');
    self.postMessage({ srt });
  } catch (err) {
    console.error('Speech processing failed', err);
    self.postMessage({ error: loading
      ? 'Could not load the speech model. Check your connection and retry, or import subtitles.'
      : err instanceof Error ? err.message : 'Transcription failed. Try another recording.' });
  }
};
