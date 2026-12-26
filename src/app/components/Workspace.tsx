import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { Analysis, AnalysisOptions } from '../../engine/types';
import { formatTimecode, humanDuration } from '../../engine/ingest';
import { PLATFORM_LABELS } from '../../engine/generate/titles';
import { scheduleToCSV } from '../../engine/schedule';
import { renderThumbnailSVG } from '../../engine/generate/thumbnail';
import { useAnalysis } from '../hooks/useAnalysis';
import { correctedClip, type Corrections } from '../video/captionEdits';
import { transcribeVideo } from '../video/transcribe';
import { Ridge } from './SignalPreview';
import { AttentionStrip } from './AttentionStrip';
import { Logo } from './Logo';
import { ClipDetail } from './ClipDetail';
import { glassLens } from './glassLens';
import sampleSRT from '../../../samples/the-algorithm-episode.srt?raw';
import samplePlain from '../../../samples/founder-interview.txt?raw';

type Panel = 'clips' | 'chapters' | 'schedule' | 'export';
const timingNote = 'Timestamps are estimated from plain text. Check them against the recording before publishing.';
const panels: readonly Panel[] = ['clips', 'chapters', 'schedule', 'export'];
const sampleTitle = 'Why your channel stalled at 900 subscribers';
const defaults = { clipCount: 6, maxClipSec: 60 };

interface VideoTask {
  file: File;
  phase: 'running' | 'failed' | 'cancelled';
  message: string;
}

function isVideo(file: File): boolean {
  return /\.(mp4|m4v|webm|mov)$/i.test(file.name) || /^video\/(mp4|webm|quicktime|x-m4v)$/.test(file.type);
}

function titleFromFile(file: File): string {
  return file.name.replace(/\.[^.]+$/, '').replace(/[-_]+/g, ' ').trim();
}

export function Workspace({ onExit, initialSample = false }: { onExit: () => void; initialSample?: boolean }) {
  const [raw, setRaw] = useState(initialSample ? sampleSRT : '');
  const [title, setTitle] = useState(initialSample ? sampleTitle : '');
  const [clipCount, setClipCount] = useState(defaults.clipCount);
  const [maxSec, setMaxSec] = useState(defaults.maxClipSec);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [panel, setPanel] = useState<Panel>('clips');
  const [dragging, setDragging] = useState(false);
  const [videoDragging, setVideoDragging] = useState(false);
  const [videoFile, setVideoFile] = useState<File | null>(null);
  const [videoTask, setVideoTask] = useState<VideoTask | null>(null);
  const videoController = useRef<AbortController | null>(null);
  const videoInput = useRef<HTMLInputElement>(null);
  const videoChooser = useRef<HTMLButtonElement>(null);
  const [apiKey, setApiKey] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [fileError, setFileError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const transcriptInput = useRef<HTMLTextAreaElement>(null);
  const readVersion = useRef(0);
  const scrollToResults = useRef(false);
  const [runSettings, setRunSettings] = useState<AnalysisOptions | null>(null);

  const [edits, setEdits] = useState<Record<string, Corrections>>({});
  const { state, analysis: original, error, enhancing, enhanceError, run, reset, enhance } = useAnalysis();
  const analysis = useMemo(() => original && ({
    ...original, clips: original.clips.map(clip => correctedClip(clip, edits[clip.id])),
  }), [original, edits]);
  const resultsRef = useRef<HTMLHeadingElement>(null);

  const abortVideo = useCallback(() => {
    const current = videoController.current;
    videoController.current = null;
    current?.abort();
  }, []);

  useEffect(() => abortVideo, [abortVideo]);

  const replaceTranscript = useCallback((text: string, sourceTitle?: string, sourceVideo: File | null = null) => {
    readVersion.current += 1;
    abortVideo();
    setVideoTask(null);
    setVideoFile(sourceVideo);
    setRaw(text);
    if (sourceTitle !== undefined) setTitle(sourceTitle);
    setFileError(null);
    reset();
  }, [abortVideo, reset]);

  const loadSample = useCallback((which: 'srt' | 'plain') => {
    if (which === 'srt') replaceTranscript(sampleSRT, sampleTitle);
    else replaceTranscript(samplePlain, 'Founder interview — shipping under constraint');
  }, [replaceTranscript]);

  const startRun = useCallback((text: string, settings: AnalysisOptions) => {
    if (!text.trim()) return;
    setEdits({});
    setSelectedId(null);
    setPanel('clips');
    setFileError(null);
    setRunSettings(settings);
    scrollToResults.current = true;
    run(text, settings);
  }, [run]);

  const start = () => startRun(raw, { videoSource: Boolean(videoFile), clipCount, maxClipSec: maxSec, sourceTitle: title.trim() || undefined });

  async function loadVideo(file: File | undefined) {
    if (!file) return;
    readVersion.current += 1;
    abortVideo();
    setFileError(null);
    if (!isVideo(file) || !file.size) {
      setVideoTask({
        file,
        phase: 'failed',
        message: file.size ? 'Choose an MP4, WebM, or MOV video.' : 'This video file is empty. Choose another file.',
      });
      return;
    }

    const controller = new AbortController();
    videoController.current = controller;
    const nextTitle = (!raw.trim() && title.trim()) || titleFromFile(file);
    const options = { videoSource: true, clipCount, maxClipSec: maxSec, sourceTitle: nextTitle || undefined };
    setVideoTask({ file, phase: 'running', message: 'Preparing video…' });

    try {
      const transcript = await transcribeVideo(file, controller.signal, (message) => {
        if (videoController.current === controller) setVideoTask({ file, phase: 'running', message });
      });
      if (videoController.current !== controller) return;
      if (!transcript.trim()) throw new Error('No speech was detected. Try a video with clear English speech.');
      videoController.current = null;
      replaceTranscript(transcript, nextTitle, file);
      startRun(transcript, options);
    } catch (err) {
      if (videoController.current !== controller) return;
      videoController.current = null;
      const message = err instanceof Error ? err.message : 'Could not transcribe this video.';
      setVideoTask({ file, phase: 'failed', message });
    }
  }

  function cancelTranscription() {
    if (videoTask?.phase !== 'running') return;
    abortVideo();
    setVideoTask({ ...videoTask, phase: 'cancelled', message: 'Transcription cancelled.' });
    videoChooser.current?.focus();
  }

  useEffect(() => {
    if (initialSample) startRun(sampleSRT, { ...defaults, sourceTitle: sampleTitle });
  }, [initialSample, startRun]);

  useEffect(() => {
    if (state !== 'done' || !analysis?.clips.length || !scrollToResults.current) return;
    scrollToResults.current = false;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    resultsRef.current?.focus({ preventScroll: true });
    resultsRef.current?.scrollIntoView({ behavior: reduced ? 'auto' : 'smooth', block: 'start' });
  }, [state, analysis]);

  /** Shared by the drop zone and the file picker. */
  const loadFile = useCallback(async (file: File | undefined | null) => {
    if (!file) return;
    const version = ++readVersion.current;
    if (file.size > 12_000_000) {
      setFileError('That file exceeds 12 MB. Choose a smaller transcript.');
      return;
    }
    try {
      const text = await file.text();
      if (version !== readVersion.current) return;
      if (/[\u0000-\u0008\u000E-\u001F]/.test(text.slice(0, 2000))) {
        setFileError(`${file.name} does not look like text. Choose an SRT, VTT, or TXT transcript.`);
        return;
      }
      if (!text.trim()) {
        setFileError(`${file.name} is empty. Choose a transcript with spoken text.`);
        return;
      }
      replaceTranscript(text, titleFromFile(file));
    } catch {
      if (version === readVersion.current) setFileError(`Could not read ${file.name}. Try choosing it again.`);
    }
  }, [replaceTranscript]);

  function dropTranscript(e: React.DragEvent) {
    if (!e.dataTransfer.types.includes('Files')) return;
    e.preventDefault();
    setDragging(false);
    const file = e.dataTransfer.files[0];
    if (file && isVideo(file)) void loadVideo(file);
    else void loadFile(file);
  }

  const selected = analysis?.clips.find((c) => c.id === selectedId) ?? analysis?.clips[0] ?? null;

  // Restore the horizontal list without scrolling the entire page.
  const clipList = useRef<HTMLOListElement>(null);
  useLayoutEffect(() => {
    const list = clipList.current;
    const item = list?.querySelector<HTMLElement>('[aria-current="true"]');
    if (!list || !item) return;
    const align = () => {
      if (list.scrollWidth <= list.clientWidth) return;
      list.scrollLeft += item.getBoundingClientRect().left - list.getBoundingClientRect().left - 8;
    };
    align();
    const observer = new ResizeObserver(align);
    observer.observe(list);
    return () => observer.disconnect();
  }, [panel, selected?.id]);

  // Counted the way the engine counts, so the input and the result never
  // disagree: subtitle indices and timecodes are not words.
  const wordCount = useMemo(() => {
    const spoken = raw
      .replace(/^\s*\d+\s*$/gm, '')
      .replace(/^.*-->.*$/gm, '')
      .replace(/^\s*WEBVTT.*$/gm, '')
      .replace(/^\s*\(?\[?\d{1,2}:\d{2}(:\d{2})?\]?\)?[\s\-–—:]*/gm, '');
    const words = spoken.toLowerCase().match(/[a-z0-9][a-z0-9'’-]*/g);
    return words ? words.length : 0;
  }, [raw]);

  const transcribing = videoTask?.phase === 'running';
  const settingsChanged = analysis && runSettings && (
    runSettings.clipCount !== clipCount ||
    runSettings.maxClipSec !== maxSec ||
    (runSettings.sourceTitle ?? '') !== title.trim()
  );

  return (
    <div className="ws">
      <header className="ws__bar">
        <div className="shell ws__bar-inner">
          <button type="button" className="ws__back" onClick={onExit}>
            <span className="ws__back-arrow" aria-hidden="true">←</span>
            <Logo size={24} />
            <span className="visually-hidden">Back to the overview</span>
          </button>
          {analysis && state === 'done' ? (
            <p className="ws__summary num">
              {humanDuration(analysis.stats.durationSec)} <span aria-hidden="true">/</span> {analysis.stats.clipCount} clips
            </p>
          ) : null}
        </div>
      </header>

      <main id="main" tabIndex={-1}>
        <section className="ws__input shell" aria-labelledby="studio-heading">
          <div className="ws__intro">
            <div>
              <h1 id="studio-heading">Clip studio</h1>
              <p>Find the strongest clips in a video or transcript and prepare them to publish.</p>
            </div>
            <p className="ws__privacy">
              <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.45" aria-hidden="true">
                <rect x="4.5" y="8.5" width="11" height="8" rx="2" />
                <path d="M7 8.5V6a3 3 0 0 1 6 0v2.5M10 11.5v2" />
              </svg>
              Analysis stays in this browser
            </p>
          </div>
          <section
            className={`ws__video${videoDragging ? ' is-dragging' : ''}`}
            aria-labelledby="video-heading"
            onDragOver={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              event.dataTransfer.dropEffect = 'copy';
              setVideoDragging(true);
            }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) {
                setVideoDragging(false);
              }
            }}
            onDrop={(event) => {
              if (!event.dataTransfer.types.includes('Files')) return;
              event.preventDefault();
              setVideoDragging(false);
              void loadVideo(event.dataTransfer.files[0]);
            }}
          >
            <span className="ws__video-icon" aria-hidden="true">
              <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4.5" width="18" height="15" rx="3" />
                <path d="m10 9 5 3-5 3z" />
              </svg>
            </span>
            <div className="ws__video-copy">
              <h2 id="video-heading">{videoFile ? 'Video attached' : 'Start with a video'}</h2>
              {videoFile ? (
                <p className="ws__video-name" title={videoFile.name}>{videoFile.name}</p>
              ) : (
                <p id="video-formats">Drop an MP4, WebM, or MOV with English speech. Up to 2 hours. First use downloads a 77 MB speech model plus runtime files.</p>
              )}
            </div>
            <div className="ws__video-actions">
              <input
                ref={videoInput}
                type="file"
                accept=".mp4,.m4v,.webm,.mov,video/mp4,video/webm,video/quicktime"
                hidden
                onChange={(e) => { void loadVideo(e.target.files?.[0]); e.target.value = ''; }}
              />
              <button
                ref={videoChooser}
                className={`btn ${videoFile || transcribing ? 'btn--ghost' : 'btn--primary'}`}
                type="button"
                aria-describedby={videoFile ? undefined : 'video-formats'}
                onClick={() => videoInput.current?.click()}
              >
                {videoFile || transcribing ? 'Choose another video' : 'Choose video'}
              </button>
              {transcribing && (
                <button className="btn btn--ghost" type="button" onClick={cancelTranscription}>
                  Cancel
                </button>
              )}
              {videoTask && !transcribing && isVideo(videoTask.file) && videoTask.file.size > 0 && (
                <button className="btn btn--ghost" type="button" onClick={() => void loadVideo(videoTask.file)}>
                  Retry
                </button>
              )}
            </div>
            {videoTask && (
              <div className="ws__video-status" data-phase={videoTask.phase}>
                <p className="ws__video-name" title={videoTask.file.name}>{videoTask.file.name}</p>
                <p role={videoTask.phase === 'failed' ? 'alert' : 'status'}>
                  {videoTask.message}
                  {transcribing && ' Hookline will analyse the transcript when it’s ready.'}
                </p>
              </div>
            )}
          </section>

          <div className="ws__input-grid">
            <div
              className={`drop${dragging ? ' is-dragging' : ''}`}
              onDragOver={(e) => {
                if (!e.dataTransfer.types.includes('Files')) return;
                e.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={dropTranscript}
            >
              <div className="drop__head">
                <label htmlFor="transcript">Transcript</label>
                {raw && (
                  <button
                    className="ws__text-button"
                    type="button"
                    onClick={() => { replaceTranscript('', ''); transcriptInput.current?.focus(); }}
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                ref={transcriptInput}
                id="transcript"
                className="drop__area"
                placeholder="Paste your transcript here, or choose a file below."
                aria-describedby="transcript-format"
                value={raw}
                onChange={(e) => replaceTranscript(e.target.value, undefined, e.target.value.trim() ? videoFile : null)}
                spellCheck={false}
              />
              {videoFile && (
                <p className="ws__transcript-note">
                  Review names and timestamps. Running analysis again resets individual caption edits.
                </p>
              )}
              <div className="drop__foot">
                <p id="transcript-format">
                  {wordCount ? <span className="num">{wordCount.toLocaleString()} words</span> : 'SRT, VTT, or plain text'}
                </p>
                <div className="drop__samples">
                  {/* A drop zone is unusable on a phone — there is nothing to drag
                      from — so the picker is the only way in on mobile. */}
                  <input
                    ref={fileInput}
                    type="file"
                    accept=".srt,.vtt,.txt,.sbv,text/plain"
                    hidden
                    onChange={(e) => { void loadFile(e.target.files?.[0]); e.target.value = ''; }}
                  />
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => fileInput.current?.click()}>
                    Choose file
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => loadSample('srt')}>
                    SRT sample
                  </button>
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => loadSample('plain')}>
                    Text sample
                  </button>
                </div>
              </div>
            </div>

            <aside className="controls" aria-labelledby="settings-heading">
              <h2 id="settings-heading">Clip settings</h2>
              <div className="controls__field">
                <label className="label" htmlFor="ws-title">Recording title</label>
                <input
                  id="ws-title"
                  className="input"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Used in descriptions"
                />
              </div>

              <div className="controls__field">
                <label className="label" htmlFor="ws-clips">
                  Clips <span className="num controls__val">{clipCount}</span>
                </label>
                <input
                  id="ws-clips" type="range" min={3} max={12} step={1}
                  value={clipCount} onChange={(e) => setClipCount(Number(e.target.value))}
                />
              </div>

              <div className="controls__field">
                <label className="label" htmlFor="ws-max">
                  Max length <span className="num controls__val">{maxSec}s</span>
                </label>
                <input
                  id="ws-max" type="range" min={20} max={180} step={5}
                  value={maxSec} onChange={(e) => setMaxSec(Number(e.target.value))}
                />
              </div>

              <button
                type="button"
                className="btn btn--primary btn--block"
                onClick={start}
                disabled={!raw.trim() || state === 'running' || transcribing}
              >
                {state === 'running' ? 'Analysing…' : analysis ? 'Analyse again' : 'Analyse recording'}
              </button>

              {settingsChanged && <p className="controls__status" role="status">Run analysis again to apply these settings.</p>}

              <details className="controls__opt">
                <summary>Rewrite with Claude (optional)</summary>
                <p className="controls__note">
                  With your API key, Hookline sends clip text to Anthropic to rewrite hooks and titles.
                  Analysis and downloads work without a key.
                </p>
                <div className="controls__key">
                  <input
                    className="input"
                    type={showKey ? 'text' : 'password'}
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder="sk-ant-…"
                    autoComplete="off"
                    spellCheck={false}
                    aria-label="Anthropic API key"
                  />
                  <button type="button" className="btn btn--ghost btn--sm" onClick={() => setShowKey((s) => !s)}>
                    {showKey ? 'Hide' : 'Show'}
                  </button>
                </div>
                <button
                  type="button"
                  className="btn btn--ghost btn--block"
                  disabled={!apiKey || !analysis || enhancing}
                  onClick={() => enhance(apiKey)}
                >
                  {enhancing ? 'Rewriting…' : 'Rewrite hooks and titles'}
                </button>
                {enhanceError && <p className="controls__error">{enhanceError} — deterministic output kept.</p>}
              </details>
            </aside>
          </div>

          {(fileError || error) && <p className="ws__error" role="alert">{fileError ?? error}</p>}
        </section>

        {state === 'running' && <p className="shell" role="status">Analysing transcript…</p>}

        {state === 'done' && analysis && selected && (
          <div className="ws__results" role="region" aria-label="Analysis results">
            <section className="ws__terrain" aria-hidden="true">
              <Ridge curve={analysis.curve} />
            </section>

            <section className="shell ws__curve" aria-label="Attention curve">
              <div className="ws__curve-head">
                <h2 ref={resultsRef} tabIndex={-1}>Attention across the recording</h2>
                <p className="ws__legend">
                  <span className="key key--heat" /> selected clip
                  <span className="key key--cyan" /> topic boundary
                </p>
              </div>
              {!analysis.source.hasRealTimings && <p className="timing-note">{timingNote}</p>}
              {videoFile && analysis.source.hasRealTimings && (
                <p className="timing-note">Select a clip to follow the speaker, review captions and export video.</p>
              )}
              <AttentionStrip analysis={analysis} selectedId={selected.id} onSelect={id => { setSelectedId(id); setPanel('clips'); }} />
            </section>

            <OutputNav analysis={analysis} panel={panel} onSelect={setPanel} />

            <section className="shell ws__panel">
              {panel === 'clips' && (
                <div className="ws__clips">
                  <ol className="cliplist" ref={clipList}>
                    {analysis.clips.map((clip) => (
                      <li key={clip.id}>
                        <button
                          type="button"
                          className={`cliplist__item${clip.id === selected.id ? ' is-active' : ''}`}
                          onClick={() => setSelectedId(clip.id)}
                          aria-current={clip.id === selected.id}
                        >
                          <span className="cliplist__rank num">{String(clip.rank).padStart(2, '0')}</span>
                          <span className="cliplist__body">
                            <span className="cliplist__hook">{clip.hook}</span>
                            <span className="cliplist__meta num">
                              {formatTimecode(clip.start)} · {clip.durationSec.toFixed(0)}s
                            </span>
                          </span>
                          <span
                            className="cliplist__score num"
                            style={{ '--heat': `${clip.score / 100}` } as React.CSSProperties}
                          >
                            {clip.score.toFixed(0)}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                  <ClipDetail
                    clip={selected}
                    analysis={analysis}
                    videoFile={videoFile}
                    onCorrect={(index, text) => setEdits(prev => ({
                      ...prev, [selected.id]: { ...prev[selected.id], [index]: text },
                    }))}
                  />
                </div>
              )}

              {panel === 'chapters' && <Chapters analysis={analysis} />}
              {panel === 'schedule' && <Schedule analysis={analysis} />}
              {panel === 'export' && videoFile && (
                <p className="timing-note">For a captioned video, <button type="button" className="btn btn--ghost" onClick={() => setPanel('clips')}>Return to clips</button> and choose Export video.</p>
              )}
              {panel === 'export' && <Export analysis={analysis} title={runSettings?.sourceTitle ?? ''} />}
            </section>
          </div>
        )}
      </main>
    </div>
  );
}

function OutputNav({ analysis, panel, onSelect }: {
  analysis: Analysis;
  panel: Panel;
  onSelect: (panel: Panel) => void;
}) {
  const track = useRef<HTMLDivElement>(null);
  const lens = useRef<ReturnType<typeof glassLens> | null>(null);
  useLayoutEffect(() => {
    if (!track.current) return;
    const control = glassLens(track.current);
    lens.current = control;
    return () => { control.destroy(); lens.current = null; };
  }, []);

  useLayoutEffect(() => {
    const button = track.current?.querySelector<HTMLButtonElement>('[aria-pressed="true"]');
    if (button) lens.current?.select(button);
  }, [panel]);

  const labels = {
    clips: `Clips (${analysis.clips.length})`,
    chapters: `Chapters (${analysis.seo.chapters.length})`,
    schedule: `Schedule (${analysis.schedule.length})`,
    export: 'Export',
  };

  return (
    <nav className="shell" aria-label="Output">
      <div ref={track} className="panels glass-track">
        {panels.map((item) => (
          <button
            key={item}
            type="button"
            className="panels__tab"
            onClick={() => onSelect(item)}
            aria-pressed={panel === item}
          >
            {labels[item]}
          </button>
        ))}
      </div>
    </nav>
  );
}

function Chapters({ analysis }: { analysis: Analysis }) {
  const text = analysis.seo.chapters.map((c) => `${c.timecode} ${c.label}`).join('\n');
  return (
    <div className="two-col">
      <div className="stack">
        <h3>Chapters for the source video</h3>
        <p className="prose">
          Cut at the same lexical-cohesion boundaries the clip selector uses, so each marker sits where
          the subject actually changes rather than on a round number.
        </p>
        <ol className="chapters">
          {analysis.seo.chapters.map((c) => (
            <li key={c.start} className="chapters__row">
              <span className="chapters__time num">{c.timecode}</span>
              <span className="chapters__label">{c.label}</span>
            </li>
          ))}
        </ol>
        <Download name="chapters.txt" body={text} type="text/plain">Download chapters.txt</Download>
      </div>
      <div className="stack">
        <h3>Channel metadata</h3>
        {analysis.seo.titles.map((t, i) => (
          <div className="field" key={i}>
            <div className="field__head">
              <span className="label">Title option {i + 1}</span>
              <span className="field__count num">{t.length}/70</span>
            </div>
            <p className="field__value">{t}</p>
          </div>
        ))}
        <div className="field field--multi">
          <span className="label">Description</span>
          <pre className="field__pre">{analysis.seo.description}</pre>
        </div>
        <div className="field">
          <span className="label">Tags</span>
          <ul className="tags">
            {analysis.seo.tags.map((t) => <li key={t} className="tags__tag">{t}</li>)}
          </ul>
        </div>
      </div>
    </div>
  );
}

function Schedule({ analysis }: { analysis: Analysis }) {
  const byId = new Map(analysis.clips.map((c) => [c.id, c]));
  return (
    <div className="stack">
      <div className="ws__curve-head">
        <h3>A week of posts</h3>
        <Download name="schedule.csv" body={scheduleToCSV(analysis.schedule, analysis.clips)} type="text/csv">
          Download schedule.csv
        </Download>
      </div>
      <div className="schedule-scroll" tabIndex={0} role="region" aria-label="Posting schedule">
        <table className="table">
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Platform</th>
              <th scope="col">Clip</th>
              <th scope="col">Why this slot</th>
            </tr>
          </thead>
          <tbody>
            {analysis.schedule.map((s, i) => {
              const clip = byId.get(s.clipId);
              return (
                <tr key={i}>
                  <td className="num table__when">
                    <span className="table__day">{s.dayLabel.slice(0, 3)}</span>
                    <span className="table__time">{s.time}</span>
                  </td>
                  <td>{PLATFORM_LABELS[s.platform]}</td>
                  <td className="table__clip">{clip?.hook}</td>
                  <td className="table__why">{s.rationale}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Export({ analysis, title }: { analysis: Analysis; title: string }) {
  const chapters = analysis.seo.chapters.map((c) => `${c.timecode} ${c.label}`).join('\n');
  const manual = analysis.stats.estimatedManualMinutes;

  const bundle = useMemo(() => {
    const parts: string[] = [
      `# ${title || 'Recording'} — HOOKLINE output`, '',
      `${humanDuration(analysis.stats.durationSec)} · ${analysis.stats.wordCount.toLocaleString()} words · ${analysis.stats.clipCount} clips`, '',
      ...(!analysis.source.hasRealTimings ? [timingNote, ''] : []),
      '## Chapters', '', chapters, '',
      '## Clips', '',
    ];
    for (const c of analysis.clips) {
      parts.push(
        `### ${c.id} — ${formatTimecode(c.start)}–${formatTimecode(c.end)} (score ${c.score.toFixed(1)})`, '',
        `**Hook** ${c.hook}`, '',
        ...c.titles.map((t) => `- ${PLATFORM_LABELS[t.platform]}: ${t.text.replace(/\n/g, ' ')}`),
        '', `**Description**`, '', c.description, '',
        `**Hashtags** ${c.hashtags.join(' ')}`, '',
        `**Thumbnail** ${c.thumbnail.overlay} — grab at ${formatTimecode(c.thumbnail.frameAtSec)}`, '',
        '```srt', c.srt.trim(), '```', '',
      );
    }
    return parts.join('\n');
  }, [analysis, title, chapters]);

  return (
    <div className="two-col">
      <div className="stack">
        <h3>Download files</h3>
        {!analysis.source.hasRealTimings && <p className="timing-note">{timingNote}</p>}
        <p className="prose">
          Everything below was produced by the run above. The CLI in this repository writes the same
          package to a directory, including an ffmpeg script that renders each clip vertically with
          the captions burned in.
        </p>
        <div className="exports">
          <Download name="hookline-output.md" body={bundle} type="text/markdown">Clip notes and captions (Markdown)</Download>
          <Download name="schedule.csv" body={scheduleToCSV(analysis.schedule, analysis.clips)} type="text/csv">schedule.csv</Download>
          <Download name="chapters.txt" body={chapters} type="text/plain">chapters.txt</Download>
          <Download name="analysis.json" body={JSON.stringify({ hasRealTimings: analysis.source.hasRealTimings, stats: analysis.stats, clips: analysis.clips, seo: analysis.seo, schedule: analysis.schedule }, null, 2)} type="application/json">analysis.json</Download>
          {analysis.clips.map((c) => (
            <Download key={c.id} name={`${c.id}.srt`} body={c.srt} type="text/plain">{c.id}.srt</Download>
          ))}
          {analysis.clips.map((c) => (
            <Download key={`${c.id}-t`} name={`${c.id}-thumbnail.svg`} body={renderThumbnailSVG(c, c.rank)} type="image/svg+xml">
              {c.id} thumbnail
            </Download>
          ))}
        </div>
      </div>
      <div className="stack">
        <h3>Included in this run</h3>
        <ul className="ledger">
          <li><span className="num">{analysis.stats.clipCount}</span> clips found and trimmed to topic boundaries</li>
          <li><span className="num">{analysis.clips.reduce((n, c) => n + c.titles.length, 0)}</span> platform titles inside their character limits</li>
          <li><span className="num">{analysis.clips.reduce((n, c) => n + c.captions.length, 0)}</span> caption cues with estimated timing</li>
          <li><span className="num">{analysis.seo.chapters.length}</span> chapter markers</li>
          <li><span className="num">{analysis.schedule.length}</span> scheduled posts with placement reasons</li>
        </ul>
        <p className="ledger__note">
          At twelve minutes of manual work per clip — finding it, trimming, writing the hook, titles
          per platform, description, tags, captions, thumbnail and calendar slot — that is roughly{' '}
          <strong className="num">{Math.floor(manual / 60)}h {manual % 60}m</strong>. It is an estimate of
          effort replaced, not a claim about reach.
        </p>
      </div>
    </div>
  );
}

function Download({
  name, body, type, children,
}: { name: string; body: string; type: string; children: React.ReactNode }) {
  const go = () => {
    const blob = new Blob([body], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    URL.revokeObjectURL(url);
  };
  return <button type="button" className="btn btn--ghost btn--sm" onClick={go}>{children}</button>;
}
