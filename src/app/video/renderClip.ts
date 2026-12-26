import type { Clip } from '../../engine/types';

export const FRAME_WIDTH = 720;
export const FRAME_HEIGHT = 1280;

/** Preview and export use the same clip-relative clock, even after seeking. */
export type Framing = number | { at(seconds: number): number };

type Caption = Pick<Clip, 'captions'>['captions'][number];

export function coverCrop(width: number, height: number, position: number) {
  const ratio = FRAME_WIDTH / FRAME_HEIGHT;
  const cropWidth = Math.min(width, height * ratio);
  const cropHeight = Math.min(height, width / ratio);
  const offset = Math.max(0, Math.min(1, position));
  return {
    x: (width - cropWidth) * offset,
    y: (height - cropHeight) * offset,
    width: cropWidth,
    height: cropHeight,
  };
}

export function captionAt(captions: Caption[], seconds: number) {
  return captions.find((cue) => cue.start <= seconds && seconds < cue.end);
}

export function drawFrame(
  ctx: CanvasRenderingContext2D,
  video: HTMLVideoElement,
  captions: Caption[],
  seconds: number,
  cropPosition: Framing,
) {
  if (video.readyState < 2 || !video.videoWidth || !video.videoHeight) return;
  const offset = typeof cropPosition === 'number' ? cropPosition : cropPosition.at(seconds);
  const crop = coverCrop(video.videoWidth, video.videoHeight, offset);
  ctx.drawImage(video, crop.x, crop.y, crop.width, crop.height, 0, 0, FRAME_WIDTH, FRAME_HEIGHT);
  const cue = captionAt(captions, seconds);
  if (!cue?.text.trim()) return;

  const maxWidth = FRAME_WIDTH * 0.82;
  const lineHeight = 50;
  ctx.font = 'bold 40px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const lines = cue.text.split('\n').flatMap((line) => wrapLine(ctx, line, maxWidth - 24));
  const padding = 12;
  const height = lines.length * lineHeight + padding * 2;
  const y = FRAME_HEIGHT * 0.81 - height;
  const width = Math.min(maxWidth, Math.max(...lines.map((line) => ctx.measureText(line).width)) + padding * 2);

  ctx.fillStyle = 'rgba(0,0,0,.87)';
  ctx.beginPath();
  if (typeof ctx.roundRect === 'function') ctx.roundRect((FRAME_WIDTH - width) / 2, y, width, height, 12);
  else ctx.rect((FRAME_WIDTH - width) / 2, y, width, height);
  ctx.fill();
  ctx.fillStyle = '#fff';
  lines.forEach((line, index) => {
    ctx.fillText(line, FRAME_WIDTH / 2, y + padding + lineHeight * (index + 0.5), maxWidth - padding * 2);
  });
}

function wrapLine(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? line + ' ' + word : word;
    if (ctx.measureText(next).width > width && line) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines;
}

const MIME_TYPES = [
  'video/mp4;codecs=avc1.42001f,mp4a.40.2',
  'video/mp4',
  'video/webm;codecs=vp9,opus',
  'video/webm;codecs=vp8,opus',
  'video/webm',
];

export function exportSupported() {
  return typeof AudioContext !== 'undefined'
    && typeof MediaRecorder !== 'undefined'
    && typeof HTMLCanvasElement.prototype.captureStream === 'function'
    && MIME_TYPES.some((type) => MediaRecorder.isTypeSupported(type));
}

export function sourceCoversClip(duration: number, clip: Pick<Clip, 'start' | 'end'>) {
  return Number.isFinite(duration) && clip.start >= 0 && clip.end > clip.start && clip.end <= duration + 0.01;
}

function waitForMedia(video: HTMLVideoElement, event: string, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: Error) => {
      clearTimeout(timeout);
      video.removeEventListener(event, ready);
      video.removeEventListener('error', fail);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const ready = () => finish();
    const fail = () => finish(new Error('This browser could not decode the source video.'));
    const abort = () => finish(new DOMException('Export cancelled.', 'AbortError'));
    const timeout = window.setTimeout(() => finish(new Error('The source video did not finish loading.')), 12000);
    video.addEventListener(event, ready);
    video.addEventListener('error', fail);
    signal.addEventListener('abort', abort);
    if (signal.aborted) abort();
  });
}

function startAudio(audio: AudioContext, signal: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    const finish = (error?: unknown) => {
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      if (error) reject(error);
      else resolve();
    };
    const abort = () => finish(new DOMException('Export cancelled.', 'AbortError'));
    const timeout = window.setTimeout(() => finish(new Error('Audio encoding could not start. Try exporting again.')), 12000);
    signal.addEventListener('abort', abort);
    void audio.resume().then(() => finish(), finish);
  });
}

export async function renderClip(
  url: string,
  clip: Clip,
  cropPosition: Framing,
  signal: AbortSignal,
  report: (progress: number) => void,
) {
  if (!exportSupported()) throw new Error('Video export is unavailable in this browser.');
  signal.throwIfAborted();
  const audio = new AudioContext();
  const video = document.createElement('video');
  video.playsInline = true;
  video.preload = 'auto';
  const canvas = document.createElement('canvas');
  canvas.width = FRAME_WIDTH;
  canvas.height = FRAME_HEIGHT;
  let recorder: MediaRecorder | undefined;
  let stream: MediaStream | undefined;
  let source: MediaElementAudioSourceNode | undefined;
  let destination: MediaStreamAudioDestinationNode | undefined;

  try {
    // Resume during the export click. Audio is sent only to the recording stream.
    const resume = startAudio(audio, signal);
    void resume.catch(() => undefined);
    const loaded = waitForMedia(video, 'loadeddata', signal);
    video.src = url;
    await loaded;
    if (!video.videoWidth || !video.videoHeight) throw new Error('The source file has no readable video frames.');
    if (!sourceCoversClip(video.duration, clip)) throw new Error('The selected clip extends beyond the source video.');
    if (Math.abs(video.currentTime - clip.start) > 0.001) {
      const seek = waitForMedia(video, 'seeked', signal);
      video.currentTime = clip.start;
      await seek;
    }

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Could not prepare the vertical video frame.');
    drawFrame(ctx, video, clip.captions, 0, cropPosition);
    stream = canvas.captureStream(30);
    destination = audio.createMediaStreamDestination();
    source = audio.createMediaElementSource(video);
    source.connect(destination);
    for (const track of destination.stream.getAudioTracks()) stream.addTrack(track);
    // A disconnected source cannot reach the speakers.
    await resume;
    signal.throwIfAborted();
    if (audio.state !== 'running') throw new Error('Could not start audio encoding. Try exporting again.');

    for (const mimeType of MIME_TYPES) {
      if (!MediaRecorder.isTypeSupported(mimeType)) continue;
      try {
        recorder = new MediaRecorder(stream, {
          mimeType,
          videoBitsPerSecond: 4_000_000,
          audioBitsPerSecond: 128_000,
        });
        break;
      } catch {
        // Container support is sometimes reported even when its encoder is unavailable.
      }
    }
    if (!recorder) throw new Error('No supported video encoder is available in this browser.');

    const blob = await recordPlayback(recorder, video, clip, ctx, cropPosition, signal, report);
    const extension = recorder.mimeType.startsWith('video/mp4') ? 'mp4' : 'webm';
    return { blob, extension };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    if (recorder?.state === 'recording') recorder.stop();
    stream?.getTracks().forEach((track) => track.stop());
    destination?.stream.getTracks().forEach((track) => track.stop());
    source?.disconnect();
    await audio.close().catch(() => undefined);
  }
}

function recordPlayback(
  recorder: MediaRecorder,
  video: HTMLVideoElement,
  clip: Clip,
  ctx: CanvasRenderingContext2D,
  cropPosition: Framing,
  signal: AbortSignal,
  report: (progress: number) => void,
) {
  return new Promise<Blob>((resolve, reject) => {
    const chunks: Blob[] = [];
    const end = Math.min(clip.end, video.duration);
    const length = end - clip.start;
    let frame = 0;
    let started = false;
    let completed = false;
    let settled = false;
    let lastProgress = -1;

    function cleanup() {
      if (settled) return false;
      settled = true;
      cancelAnimationFrame(frame);
      clearTimeout(timeout);
      signal.removeEventListener('abort', abort);
      document.removeEventListener('visibilitychange', visibility);
      recorder.removeEventListener('dataavailable', data);
      recorder.removeEventListener('stop', stopped);
      recorder.removeEventListener('error', fail);
      video.removeEventListener('playing', playing);
      video.removeEventListener('ended', ended);
      video.removeEventListener('error', fail);
      video.pause();
      return true;
    }

    function rejectUnlessSettled(error: Error) {
      if (cleanup()) reject(error);
    }

    function abort() {
      rejectUnlessSettled(new DOMException('Export cancelled.', 'AbortError'));
    }

    function fail() {
      rejectUnlessSettled(new Error('Video encoding stopped early. Try another browser or source file.'));
    }

    function visibility() {
      if (document.hidden) {
        rejectUnlessSettled(new Error('Keep Hookline visible while exporting. Start the export again.'));
      }
    }

    function data(event: BlobEvent) {
      if (event.data.size) chunks.push(event.data);
    }

    function stopped() {
      if (!completed || !chunks.length) {
        fail();
        return;
      }
      if (cleanup()) resolve(new Blob(chunks, { type: recorder.mimeType }));
    }

    function finish() {
      if (completed || settled) return;
      completed = true;
      cancelAnimationFrame(frame);
      video.pause();
      if (recorder.state === 'recording') recorder.stop();
      else fail();
    }

    function ended() {
      if (video.currentTime + 0.012 < end) fail();
      else finish();
    }

    function tick() {
      if (settled || completed) return;
      if (video.currentTime >= end) {
        finish();
        return;
      }
      const offset = Math.max(0, video.currentTime - clip.start);
      drawFrame(ctx, video, clip.captions, offset, cropPosition);
      const progress = Math.min(99, Math.floor((offset / length) * 100));
      if (progress !== lastProgress) {
        report(progress);
        lastProgress = progress;
      }
      frame = requestAnimationFrame(tick);
    }

    function playing() {
      if (started || settled) return;
      try {
        recorder.start(1000);
        started = true;
        tick();
      } catch {
        fail();
      }
    }

    const timeout = window.setTimeout(fail, (length + 15) * 1000);
    video.addEventListener('playing', playing);
    video.addEventListener('ended', ended);
    video.addEventListener('error', fail);
    recorder.addEventListener('dataavailable', data);
    recorder.addEventListener('stop', stopped);
    recorder.addEventListener('error', fail);
    signal.addEventListener('abort', abort);
    document.addEventListener('visibilitychange', visibility);
    if (signal.aborted) abort();
    else if (document.hidden) visibility();
    else void video.play().catch(fail);
  });
}
