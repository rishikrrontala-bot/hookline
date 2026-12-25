import { RATE } from './speech';

// Read only the audio track in small buffers. Avoid loading an entire video
// into an ArrayBuffer or retaining decoded video frames during recognition.
async function extract(file: File, signal: AbortSignal, notify: (message: string) => void) {
  const { Input, ALL_FORMATS, BlobSource, AudioBufferSink } = await import('mediabunny');
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  const close = () => input.dispose();
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    const video = await input.getPrimaryVideoTrack();
    if (!video || !document.createElement('video').canPlayType(await input.getMimeType())) {
      throw new Error('This browser cannot play the video. Try an H.264 MP4 with AAC audio.');
    }
    const track = await input.getPrimaryAudioTrack();
    if (!track) throw new Error('This video has no audio track. Choose a recording with speech.');
    if (!await track.canDecode()) throw new Error('Cannot decode the audio. Try Chrome with an AAC or Opus audio track.');
    const duration = Math.min(await track.computeDuration(), await video.computeDuration());
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Could not read the audio duration.');
    if (duration > 7200) throw new Error('Choose a video up to two hours long or import a transcript.');
    const samples = new Float32Array(Math.ceil(duration * RATE));
    let reported = -1;
    for await (const { buffer, timestamp } of new AudioBufferSink(track).buffers()) {
      signal.throwIfAborted();
      const channels = Array.from({ length: buffer.numberOfChannels }, (_, i) => buffer.getChannelData(i));
      const ratio = buffer.sampleRate / RATE;
      const from = Math.max(0, Math.round(timestamp * RATE));
      const to = Math.min(samples.length, Math.round((timestamp + buffer.duration) * RATE));
      for (let j = from; j < to; j++) {
        const a = Math.max(0, Math.floor((j - timestamp * RATE) * ratio));
        const b = Math.min(buffer.length, Math.max(a + 1, Math.floor((j + 1 - timestamp * RATE) * ratio)));
        if (b <= a) continue;
        let sum = 0;
        for (const channel of channels) for (let k = a; k < b; k++) sum += channel[k];
        samples[j] = sum / ((b-a) * channels.length);
      }
      const percent = Math.floor(to / samples.length * 100);
      if (percent !== reported) notify('Reading audio · ' + percent + '%');
      reported = percent;
    }
    if (!samples.some(v => Math.abs(v) > .003)) throw new Error('The audio is silent. Choose a recording with speech.');
    return samples;
  } finally {
    signal.removeEventListener('abort', close);
    close();
  }
}

export async function transcribeVideo(file: File, signal: AbortSignal, notify: (message: string) => void): Promise<string> {
  notify('Opening video…');
  const samples = await extract(file, signal, notify);
  signal.throwIfAborted();
  const worker = new Worker(new URL('./whisper.worker.ts', import.meta.url), {type:'module'});
  let cancel: () => void;
  try {
    return await new Promise<string>((resolve, reject) => {
      cancel = () => reject(signal.reason);
      signal.addEventListener('abort', cancel, { once: true });
      worker.onerror = () => reject(new Error('Speech recognition stopped. Retry in a current version of Chrome.'));
      worker.onmessage = ({data}) => {
        if (data.message) notify(data.message);
        else if (data.error) reject(new Error(data.error));
        else resolve(data.srt);
      };
      worker.postMessage(samples, [samples.buffer]);
    });
  } finally {
    signal.removeEventListener('abort', cancel!);
    worker.terminate();
  }
}
