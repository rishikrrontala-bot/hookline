import { useEffect, useRef, useState } from 'react';
import type { Clip } from '../../engine/types';
import {
  drawFrame,
  exportSupported,
  FRAME_HEIGHT,
  FRAME_WIDTH,
  renderClip,
  sourceCoversClip,
} from './renderClip';
import { useFraming } from './useFraming';
import './video.css';

type Download = { url: string; name: string };

function formatClock(seconds: number) {
  const whole = Math.floor(seconds);
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

export function ClipVideo({ file, clip, onCorrect }: { file: File; clip: Clip; onCorrect: (index: number, text: string) => void }) {
  const media = useRef<HTMLVideoElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const activeExport = useRef<AbortController | null>(null);
  const [url, setUrl] = useState('');
  const [duration, setDuration] = useState<number | null>(null);
  const [position, setPosition] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(true);
  const [error, setError] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [download, setDownload] = useState<Download | null>(null);
  const [notice, setNotice] = useState('');
  const length = clip.end - clip.start;
  const ready = duration !== null && sourceCoversClip(duration, clip);
  const exporting = progress !== null;
  const { auto, setAuto, scan, busy, path, manual, setManual } = useFraming(file, clip.start, clip.end, ready);
  const crop = path ?? manual;
  const switches = path?.switches ?? [];

  function changeFraming(next: boolean) {
    if (next === auto) return;
    if (!next && path) setManual(path.at(position));
    setAuto(next);
    setDownload(null);
    setNotice('');
  }

  useEffect(() => {
    const objectUrl = URL.createObjectURL(file);
    setUrl(objectUrl);
    setDuration(null);
    setProgress(null);
    setError('');
    setNotice('');
    setMuted(true);
    setDownload(null);
    setPosition(0);
    setPlaying(false);
    return () => {
      activeExport.current?.abort();
      activeExport.current = null;
      URL.revokeObjectURL(objectUrl);
    };
  }, [file]);

  useEffect(() => () => {
    if (download) URL.revokeObjectURL(download.url);
  }, [download]);

  useEffect(() => {
    const video = media.current;
    const ctx = canvas.current?.getContext('2d', { alpha: false });
    if (!video || !ctx || !url) return;
    let frame = 0;

    function paint() {
      if (!video || !ctx) return;
      const position = Math.max(0, video.currentTime - clip.start);
      if (video.currentTime >= clip.end && !video.paused) {
        video.pause();
        setPosition(length);
        return;
      }
      drawFrame(ctx, video, clip.captions, Math.min(position, Math.max(0, length - 0.001)), crop);
      if (playing && !video.paused) frame = requestAnimationFrame(paint);
    }
    function repaint() {
      cancelAnimationFrame(frame);
      paint();
    }
    video.addEventListener('loadeddata', repaint);
    video.addEventListener('seeked', repaint);
    repaint();
    return () => {
      cancelAnimationFrame(frame);
      video.removeEventListener('loadeddata', repaint);
      video.removeEventListener('seeked', repaint);
    };
  }, [clip, crop, length, playing, url]);

  function loadPreview() {
    const video = media.current;
    if (!video) return;
    if (!video.videoWidth || !video.videoHeight) {
      setError('The linked file has no readable video frames.');
      return;
    }
    setDuration(video.duration);
    if (sourceCoversClip(video.duration, clip)) {
      video.currentTime = clip.start;
    }
  }

  function updatePosition() {
    const video = media.current;
    if (!video) return;
    setPosition(Math.max(0, Math.min(length, video.currentTime - clip.start)));
  }

  function seekTo(second: number) {
    const video = media.current;
    if (!video || !ready || exporting) return;
    const next = Math.max(0, Math.min(length, second));
    video.currentTime = Math.min(clip.start + next, video.duration);
    setPosition(next);
  }

  async function togglePlay() {
    const video = media.current;
    if (!video || !ready) return;
    if (!video.paused) {
      video.pause();
      return;
    }
    if (video.currentTime < clip.start || video.currentTime + 0.025 >= clip.end) video.currentTime = clip.start;
    try {
      setError('');
      await video.play();
    } catch {
      setError('Could not play this video. Try a different source file.');
    }
  }

  async function exportVideo() {
    if (!url || !ready || busy || activeExport.current) return;
    const controller = new AbortController();
    activeExport.current = controller;
    media.current?.pause();
    setError('');
    setNotice('');
    setDownload(null);
    setProgress(0);
    try {
      const { blob, extension } = await renderClip(url, clip, crop, controller.signal, setProgress);
      if (!controller.signal.aborted) {
        setDownload({ url: URL.createObjectURL(blob), name: `hookline-${clip.id}-vertical.${extension}` });
        setNotice('Video ready to download.');
      }
    } catch (reason) {
      if (!controller.signal.aborted) {
        setError(reason instanceof Error ? reason.message : 'Could not finish this video export.');
      }
    } finally {
      if (activeExport.current === controller) {
        if (controller.signal.aborted) setNotice('Video export cancelled.');
        activeExport.current = null;
        setProgress(null);
      }
    }
  }

  const supported = exportSupported();
  const cropDirection = (media.current?.videoWidth ?? 0) / (media.current?.videoHeight || 1) < FRAME_WIDTH / FRAME_HEIGHT
    ? 'Up / down'
    : 'Left / right';

  return (
    <section className="clip-video" aria-label="Vertical video">
      <div className="clip-video__screen">
        <video
          ref={media}
          className="clip-video__source"
          src={url || undefined}
          preload="auto"
          playsInline
          muted={muted}
          aria-hidden="true"
          onLoadedData={loadPreview}
          onTimeUpdate={updatePosition}
          onSeeked={updatePosition}
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => setPlaying(false)}
          onError={() => setError('This browser cannot read the linked video. Try an MP4 encoded with H.264.')}
        />
        <canvas
          ref={canvas}
          className="clip-video__frame"
          width={FRAME_WIDTH}
          height={FRAME_HEIGHT}
          role="img"
          aria-label="Vertical video crop with captions"
        />
        {!ready && <p className="clip-video__placeholder">{error || duration !== null ? 'Preview unavailable' : 'Opening video…'}</p>}
      </div>
      <div className="clip-video__control">
        <h4>Vertical video</h4>
        <p className="clip-video__note">720 × 1280 with burned-in captions and source audio.</p>
        {duration !== null && !ready && (
          <p role="alert" className="clip-video__error">This clip ends at {clip.end.toFixed(1)} seconds. The linked video runs for {duration.toFixed(1)} seconds. Choose the video that matches your transcript.</p>
        )}
        <div className="clip-video__transport">
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => void togglePlay()} disabled={!ready || exporting}>
            {playing ? 'Pause' : 'Play'}
          </button>
          <button type="button" className="btn btn--ghost btn--sm" onClick={() => setMuted((value) => !value)} disabled={!ready || exporting}>
            {muted ? 'Unmute' : 'Mute'}
          </button>
          <span className="num">{formatClock(position)} / {formatClock(length)}</span>
        </div>
        <label className="clip-video__range">
          <span>Seek within clip</span>
          <input
            type="range"
            min={0}
            max={length}
            step={0.01}
            value={position}
            aria-valuetext={`${position.toFixed(1)} seconds of ${length.toFixed(1)}`}
            disabled={!ready || exporting}
            onChange={(event) => seekTo(Number(event.currentTarget.value))}
          />
        </label>
        <div className="framing">
          <div className="framing__modes" role="group" aria-label="Vertical framing">
            <button type="button" disabled={exporting} aria-pressed={auto} onClick={() => changeFraming(true)}>
              <svg width="17" height="17" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true">
                <path d="M2 7V3h5m6 0h5v4m0 6v4h-5m-6 0H2v-4" />
                <circle cx="10" cy="9" r="3" /><path d="M5 15q5-5 10 0" />
              </svg>
              Follow speaker
            </button>
            <button type="button" disabled={exporting} aria-pressed={!auto} onClick={() => changeFraming(false)}>Manual crop</button>
          </div>
          {auto && <p className="clip-video__note" role="status">
            {scan.status === 'scanning' ? 'Finding faces… ' + scan.percent + '%'
              : scan.status === 'tracked' ? switches.length
                ? `Tracking active. ${switches.length} speaker ${switches.length === 1 ? 'switch' : 'switches'} detected.`
                : 'Tracking active. No speaker switches detected.'
              : scan.status === 'empty' ? 'No clear face found. Using a fixed crop.'
              : 'Tracking unavailable. Using a fixed crop. Switch to manual to adjust.'}
          </p>}
          {switches.length > 0 && (
            <details className="framing__switches">
              <summary>Review speaker switches</summary>
              <p className="clip-video__note">Jump just before a switch in the preview.</p>
              <ul className="framing__switch-list">
                {switches.map((second) => {
                  const tenths = Math.round(second * 10);
                  const time = formatClock(tenths / 10) + '.' + (tenths % 10);
                  return (
                    <li key={second}>
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm"
                        aria-label={`Seek before speaker switch at ${time}`}
                        disabled={!ready || exporting}
                        onClick={() => seekTo(second - 0.75)}
                      >
                        {time}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </details>
          )}
          {(!auto || (!busy && !path)) && (
            <label className="clip-video__range">
              <span>Crop position <span className="clip-video__hint">{cropDirection}</span></span>
              <input
                type="range" min={0} max={100} value={Math.round(manual * 100)}
                disabled={!ready || exporting}
                onChange={event => {
                  setManual(Number(event.currentTarget.value) / 100);
                  setDownload(null);
                  setNotice('');
                }}
              />
            </label>
          )}
        </div>
        <details className="clip-video__editor">
          <summary>Review and edit captions</summary>
          <p className="clip-video__note">Select a line to preview it. Changes apply to this clip and its downloads until you run analysis again.</p>
          <div className="clip-video__lines">
            {clip.captions.map(cue => (
              <label key={cue.index}>
                <span className="num">{formatClock(cue.start)}</span>
                <textarea
                  rows={2}
                  maxLength={70}
                  className="input"
                  aria-label={'Caption ' + cue.index}
                  defaultValue={cue.text}
                  disabled={exporting}
                  onFocus={() => {
                    const video = media.current;
                    if (!video || !ready) return;
                    video.pause();
                    video.currentTime = clip.start + cue.start + 0.01;
                  }}
                  onChange={event => {
                    setDownload(null);
                    setNotice('');
                    onCorrect(cue.index, event.target.value);
                  }}
                  onBlur={event => { event.target.value = cue.text; }}
                />
              </label>
            ))}
          </div>
        </details>
        <div className="clip-video__actions">
          <button type="button" className="btn btn--primary btn--sm" disabled={!ready || busy || exporting || !supported} onClick={() => void exportVideo()}>
            {exporting ? 'Exporting…' : 'Export video'}
          </button>
          {exporting && (
            <button type="button" className="btn btn--ghost btn--sm" onClick={() => activeExport.current?.abort()}>
              Cancel export
            </button>
          )}
          {download && (
            <a className="btn btn--ghost btn--sm" href={download.url} download={download.name}>
              Download {download.name.endsWith('.mp4') ? 'MP4' : 'WebM'}
            </a>
          )}
        </div>
        {exporting && (
          <label className="clip-video__progress">
            <span>Rendering {progress}%</span>
            <progress max={100} value={progress} />
          </label>
        )}
        <p className="clip-video__note">
          {supported ? 'Export runs in this tab and takes roughly the length of the clip. Keep the tab visible.' : 'This browser supports preview when its video codec is available. Export requires MediaRecorder.'}
        </p>
        <p className="visually-hidden" role="status">{notice}</p>
        {error && <p role="alert" className="clip-video__error">{error}</p>}
      </div>
    </section>
  );
}
