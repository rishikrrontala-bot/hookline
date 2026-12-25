import { useEffect, useMemo, useRef, useState } from 'react';
import { analyze, corpusMean } from '../../engine/pipeline';
import { formatTimecode } from '../../engine/ingest';
import { SIGNAL_LABELS, SIGNAL_DESCRIPTIONS, SIGNAL_WEIGHTS } from '../../engine/signals';
import { PLATFORM_LABELS } from '../../engine/generate/titles';
import { PATTERN_LABELS } from '../../engine/generate/hooks';
import { renderThumbnailSVG } from '../../engine/generate/thumbnail';
import type { SignalName } from '../../engine/types';
import { SignalPreview } from './SignalPreview';
import { Logo } from './Logo';
import sampleSRT from '../../../samples/the-algorithm-episode.srt?raw';

const SIGNAL_ORDER: SignalName[] = ['hook', 'curiosity', 'emotion', 'concrete', 'salience', 'payoff', 'pace', 'quotable'];

/** Reveals a section once, on first intersection. Never re-runs on scroll back. */
function useRevealOnce<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    const node = ref.current;
    if (!node || shown) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) { setShown(true); return; }

    const io = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) { setShown(true); io.disconnect(); } },
      { rootMargin: '-12% 0px -12% 0px' },
    );
    io.observe(node);
    return () => io.disconnect();
  }, [shown]);

  return { ref, shown };
}

export function Landing({ onEnter }: { onEnter: () => void }) {
  // The demo analysis is the real thing, run in this tab. Every figure on this
  // page is read out of it — nothing here is written copy pretending to be data.
  const demo = useMemo(() => analyze(sampleSRT, {
    clipCount: 6, maxClipSec: 60, sourceTitle: 'Why your channel stalled at 900 subscribers',
  }), []);
  const baseline = useMemo(() => corpusMean(demo), [demo]);
  const hero = demo.clips[0];
  const signals = useRevealOnce<HTMLElement>();
  const boundaries = useRevealOnce<HTMLElement>();

  return (
    <>
      <header className="masthead">
        <div className="shell masthead__inner">
          <Logo size={32} />
          <nav aria-label="Overview">
            <a href="#measurement">How it works</a>
            <a href="#output">Sample output</a>
            <a href="https://github.com/rishikrrontala-bot/hookline" target="_blank" rel="noreferrer noopener">GitHub</a>
          </nav>
          <button type="button" className="btn" onClick={onEnter}>Open workspace</button>
        </div>
      </header>
      <main id="main" tabIndex={-1}>
        <section className="hero">
          <div className="shell hero__content">
            <div className="hero__copy">
              <h1>Find your<br/>best clips.</h1>
              <p>Turn an English video into ranked vertical clips. Hookline transcribes the speech, adds captions and lets you preview each cut before downloading.</p>
              <div className="hero__actions">
                <button type="button" className="btn btn--primary btn--lg" onClick={onEnter}>Start clipping</button>
                <a className="btn btn--lg" href="#sample">
                  <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor"><path d="M4 2.8Q4 1.5 5.2 2.2L14 7.4Q15 8 14 8.6L5.2 13.8Q4 14.5 4 13.2Z"/></svg>
                  Try a transcript
                </a>
              </div>
              <small><svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><rect x="4" y="8" width="12" height="10" rx="2"/><path d="M6 8V6a4 4 0 018 0v2M10 12v2"/></svg>Your video stays in your browser. No sign-up.</small>
            </div>
            <SignalPreview analysis={demo} />
          </div>
        </section>

      {/* ── The measurement ──────────────────────────────────────────────── */}
      <section
        id="measurement"
        className={`section signals-section${signals.shown ? ' is-shown' : ''}`}
        ref={signals.ref}
      >
        <div className="shell">
          <div className="section__head">
            <h2>Eight signals, scored per sentence</h2>
            <p className="section__lede prose">
              Hookline scores each sentence, then smooths the scores into an attention curve.
              The bars show how much each signal contributes. The markers show the sample transcript’s
              average for each signal. The scores estimate attention from language alone.
            </p>
          </div>

          <ol className="readout">
            {SIGNAL_ORDER.map((key, i) => (
              <li className="readout__row" key={key} style={{ '--i': i } as React.CSSProperties}>
                <h3 className="readout__name">{SIGNAL_LABELS[key]}</h3>
                <span className="readout__weight num" title="Share of the composite score">
                  {(SIGNAL_WEIGHTS[key] * 100).toFixed(0)}%
                </span>
                <span className="readout__meter" aria-hidden="true">
                  <span
                    className="readout__model"
                    style={{ transform: `scaleX(${signals.shown ? SIGNAL_WEIGHTS[key] / 0.2 : 0})` }}
                  />
                  <span className="readout__actual" style={{ left: `${baseline[key] * 100}%` }} />
                </span>
                <span className="readout__actual-val num">{(baseline[key] * 100).toFixed(0)}</span>
                <p className="readout__desc">{SIGNAL_DESCRIPTIONS[key]}</p>
              </li>
            ))}
          </ol>

          <p className="readout__key">
            <span className="key key--heat" /> weight in the composite score
            <span className="key key--cyan" /> this recording&rsquo;s own average, 0&ndash;100
          </p>

          <p className="section__foot">
            Values shown are this recording's own averages. The pace signal is withheld entirely
            when a transcript arrives without real timings, rather than scored on synthetic ones.
          </p>
        </div>
      </section>

      {/* ── Boundaries ───────────────────────────────────────────────────── */}
      <section
        className={`section boundaries-section${boundaries.shown ? ' is-shown' : ''}`}
        ref={boundaries.ref}
      >
        <div className="shell boundaries__grid">
          <div>
            <h2>Where does the topic change?</h2>
            <p className="prose">
              Duration is the wrong unit to cut on. HOOKLINE slides two windows across the transcript
              and measures how much vocabulary they share — where that overlap collapses, the subject
              has changed. Those valleys are the only places a clip is allowed to start or end.
            </p>
            <p className="prose">
              The same boundaries produce the chapter markers for the source video, so the two
              outputs never disagree about where a topic began.
            </p>

            <ol className="chapters chapters--inline">
              {demo.seo.chapters.map((c) => (
                <li key={c.start} className="chapters__row">
                  <span className="chapters__time num">{c.timecode}</span>
                  <span className="chapters__label">{c.label}</span>
                </li>
              ))}
            </ol>
          </div>

          <figure className="boundaries__figure">
            <svg viewBox="0 0 400 220" className="cohesion" role="img" aria-label="Lexical cohesion between adjacent windows across the recording. The marked valleys are the detected topic boundaries.">
              <defs>
                <linearGradient id="cohesionFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor="var(--cyan-500)" stopOpacity="0.28" />
                  <stop offset="100%" stopColor="var(--cyan-500)" stopOpacity="0" />
                </linearGradient>
              </defs>
              {(() => {
                // The measurement itself: block similarity at each sentence gap.
                // Valleys are where the vocabulary on either side stops
                // overlapping — which is where the boundaries below sit.
                const [from, to] = demo.cohesionRange;
                const usable = demo.cohesion.slice(from, to).map((v, i) => ({ v, i: i + from }));
                if (usable.length < 4) return null;

                const lo = Math.min(...usable.map((p) => p.v));
                const hi = Math.max(...usable.map((p) => p.v));
                const span = Math.max(1e-6, hi - lo);

                const pts = usable.map((p, k) => ({
                  x: (k / (usable.length - 1)) * 400,
                  y: 196 - ((p.v - lo) / span) * 168,
                }));
                const d = pts.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
                return (
                  <>
                    <path d={`${d} L 400 220 L 0 220 Z`} fill="url(#cohesionFill)" />
                    <path d={d} fill="none" stroke="var(--cyan-400)" strokeWidth="1.25" vectorEffect="non-scaling-stroke" />
                  </>
                );
              })()}
              {demo.boundaries.map((b, i) => {
                const [from, to] = demo.cohesionRange;
                const x = ((b.sentenceIndex - from) / Math.max(1, to - from - 1)) * 400;
                return (
                  <g key={i} className="cohesion__cut" style={{ '--i': i } as React.CSSProperties}>
                    <line x1={x} y1="8" x2={x} y2="220" />
                    <circle cx={x} cy="8" r="2.5" />
                  </g>
                );
              })}
            </svg>
            <figcaption className="figure__caption">
              <span className="label">Block similarity, window {'\u00b1'}{Math.max(3, Math.min(8, Math.round(demo.stats.sentenceCount / 28)))} sentences</span>
              <span className="figure__note">
                {demo.boundaries.length} valleys deep enough to cut on, across {demo.stats.sentenceCount} sentences
              </span>
            </figcaption>
          </figure>
        </div>
      </section>

      {/* ── Output ───────────────────────────────────────────────────────── */}
      {hero && (
        <section id="output" className="section output-section">
          <div className="shell">
            <div className="section__head">
              <h2>Inside the top-ranked clip</h2>
              <p className="section__lede prose">
                Compare the titles for each platform, check caption timing and find the frame
                to use for the thumbnail. These suggestions come from the sample transcript.
              </p>
            </div>

            <div className="showcase">
              <div className="showcase__thumb" dangerouslySetInnerHTML={{ __html: renderThumbnailSVG(hero, hero.rank) }} />

              <div className="showcase__body">
                <p className="showcase__stamp num">
                  {formatTimecode(hero.start)}–{formatTimecode(hero.end)} · {hero.durationSec.toFixed(0)}s ·{' '}
                  {PATTERN_LABELS[hero.hookPattern]} · score {hero.score.toFixed(0)}
                </p>
                <p className="showcase__hook">{hero.hook}</p>

                <dl className="showcase__fields">
                  {hero.titles.map((t) => (
                    <div className="showcase__field" key={t.platform}>
                      <dt>{PLATFORM_LABELS[t.platform]}</dt>
                      <dd>
                        <span className="showcase__lines">
                          {t.text.split('\n').filter(Boolean).map((line, i) => (
                            <span key={i}>{line}</span>
                          ))}
                        </span>
                        <span className="showcase__count num">{t.chars}/{t.limit}</span>
                      </dd>
                    </div>
                  ))}
                  <div className="showcase__field">
                    <dt>Hashtags</dt>
                    <dd>{hero.hashtags.join(' ')}</dd>
                  </div>
                  <div className="showcase__field">
                    <dt>Captions</dt>
                    <dd>{hero.captions.length} caption cues with estimated timing (SRT and VTT)</dd>
                  </div>
                  <div className="showcase__field">
                    <dt>Thumbnail</dt>
                    <dd>Overlay “{hero.thumbnail.overlay}”, grab at {formatTimecode(hero.thumbnail.frameAtSec)}</dd>
                  </div>
                </dl>
              </div>
            </div>

            <ul className="deliverables">
              {[
                ['Clips', 'Cut at topic boundaries, ranked, non-overlapping'],
                ['Hooks', "Rewritten from the speaker's own words — nothing invented"],
                ['Titles', 'Per platform, inside each character limit'],
                ['Captions', 'SRT and VTT, wrapped for a vertical safe area'],
                ['Chapters', 'For the source video, from the same boundaries'],
                ['Thumbnails', '9:16 layout proofs with overlay text and grab timecode'],
                ['Schedule', 'A week of slots, each with the reason it landed there'],
                ['Vertical video', 'Upload a video to crop, preview and export captioned clips'],
              ].map(([term, desc]) => (
                <li key={term}>
                  <h3>{term}</h3>
                  <p>{desc}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* ── Close ────────────────────────────────────────────────────────── */}
      <section className="section close-section">
        <div className="shell close">
          <h2>Start with a recording.</h2>
          <p className="prose">
            Choose a video with English speech, or paste a transcript for text-only results. Video processing runs in your browser.
          </p>
          <button type="button" className="btn btn--primary btn--lg" onClick={onEnter}>
            Open the workspace
          </button>
          <p className="close__note">
            Also available as a CLI: <code>npm run cli -- transcript.srt --out ./week</code> writes the
            whole package to disk, using the identical engine.
          </p>
        </div>
      </section>

      <footer className="footer">
        <div className="shell footer__inner">
          <Logo size={22} />
          <p className="footer__note">
            Built by Rishik Rontala. The examples use transcripts written for Hookline.
          </p>
          <a
            className="masthead__link"
            href="https://github.com/rishikrrontala-bot/hookline"
            target="_blank"
            rel="noreferrer noopener"
          >
            Source
          </a>
        </div>
      </footer>
    </main>
    </>
  );
}
