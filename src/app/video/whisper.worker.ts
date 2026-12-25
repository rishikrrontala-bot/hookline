import { env, pipeline } from '@huggingface/transformers';
import wasm from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.jsep.wasm?url';
import { windows, RATE, toTranscript, type Segment } from './speech';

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
    const recognize = await pipeline('automatic-speech-recognition', 'onnx-community/whisper-tiny.en', {
      revision: '794207fec2761281fe63a23a94b7e9f53a4efbc1',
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
    // Retry a missed span once with shorter context. A model can return
    // no timestamp tokens even when the input contains speech.
    async function decode(audio: Float32Array, offset: number, retry: boolean): Promise<void> {
      if (!audio.some(v => Math.abs(v) > 0.003)) return;
      const output = await recognize(audio, { return_timestamps: true });
      const result = Array.isArray(output) ? output[0] : output;
      const length = audio.length / RATE;
      if (retry && !result.chunks?.length && length > 8) {
        const middle = Math.floor(audio.length / 2);
        await decode(audio.subarray(0, middle), offset, false);
        await decode(audio.subarray(middle), offset + middle / RATE, false);
        return;
      }
      for (const { text, timestamp: [start, end] } of result.chunks ?? []) {
        chunks.push({ text, timestamp: [offset + start, offset + Math.min(end ?? length, length)] });
      }
    }
    for (const {audio, offset} of windows(data)) {
      progress('Transcribing English speech · ' + Math.floor(offset) + ' of ' + Math.ceil(duration) + ' seconds processed');
      await decode(audio, offset, true);
    }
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
