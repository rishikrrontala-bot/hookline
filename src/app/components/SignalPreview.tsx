import { memo, useState } from 'react';
import type { Analysis } from '../../engine/types';
import { formatTimecode } from '../../engine/ingest';

// Stack contours of the same smoothed score trace in perspective. Only the
// timeline below is a time axis. The ridge is an illustration of the signal.
export const Ridge = memo(function Ridge({ curve }: Pick<Analysis, 'curve'>) {
  const samples = curve.map((_, i) => {
    let sum = 0, weight = 0;
    for (let j = -9; j <= 9; j++) {
      const w = Math.exp(-j * j / 21);
      sum += curve[Math.max(0, Math.min(curve.length - 1, i+j))].v * w;
      weight += w;
    }
    return sum / weight;
  });
  const peak = Math.max(...samples, 0.01);
  return (
    <svg className="ridge" viewBox="0 0 1000 600" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="wire" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fff0b6" />
          <stop offset=".24" stopColor="#ff9d57" />
          <stop offset=".57" stopColor="#ff5518" />
          <stop offset="1" stopColor="#962326" />
        </linearGradient>
        <linearGradient id="bed" x1="0" y1="0" x2="0" y2="1">
          <stop stopColor="#fc5410" stopOpacity=".16" />
          <stop offset=".65" stopColor="#3b0e0a" stopOpacity=".13" />
          <stop offset="1" stopColor="#100c10" stopOpacity="0" />
        </linearGradient>
      </defs>
      {Array.from({length: 68}, (_, i) => {
        const z = i / 67;
        const path = samples.map((v, j) => {
          const t = j / (samples.length - 1);
          const x = t * 1320 - 220 + 175 * z;
          const h = (v / peak) ** 1.65 * Math.exp(-((t - .6) ** 2) * 7);
          const y = 365 + 230*z - h * 460 * Math.sin(.6 + z * 2.5);
          return (j ? 'L' : 'M') + x.toFixed(1) + ' ' + y.toFixed(1);
        }).join('');
        return <path key={i} d={path+' V680 H-250 Z'} fill="url(#bed)" stroke="url(#wire)" strokeWidth="1.3" opacity={Math.sin(.12 + z*3)} />;
      })}
    </svg>
  );
});

export function SignalPreview({ analysis }: { analysis: Analysis }) {
  const { clips, curve, stats } = analysis;
  const [index, setIndex] = useState(0);
  const clip = clips[index];
  const step = (delta: number) => setIndex(i => (i + delta + clips.length) % clips.length);
  return <>
    <Ridge curve={curve} />
    <section className="audition" aria-label="Sample clip preview">
      <div className="audition__head">
        <span>Sample transcript</span>
        <span className="num">{formatTimecode(stats.durationSec)}</span>
      </div>
      <div className="audition__timeline" aria-hidden="true">
        {curve.map(({t,v},i) => <i key={i} className={t >= clip.start && t <= clip.end ? 'hot' : ''} style={{height:(8+92*v)+'%'}} />)}
      </div>
      <div className="audition__foot">
        <div aria-live="polite" aria-atomic="true">
          <div className="audition__time num">Clip {index+1} of {clips.length} <span>{formatTimecode(clip.start)} – {formatTimecode(clip.end)}</span></div>
          <p>{clip.hook}</p>
        </div>
        <div className="audition__keys">
          {[-1,1].map(delta => <button key={delta} type="button" className="btn" aria-label={delta < 0 ? 'Previous sample clip' : 'Next sample clip'} onClick={() => step(delta)}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d={delta<0?'M12 5l-5 5 5 5':'M8 5l5 5-5 5'} stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"/></svg>
          </button>)}
        </div>
      </div>
    </section>
  </>;
}
