import { useCallback, useEffect, useRef, useState } from 'react';
import { analyze } from '../../engine/pipeline';
import { enhanceWithClaude } from '../../engine/enhance';
import type { Analysis, AnalysisOptions } from '../../engine/types';

interface RunResult {
  state: 'idle' | 'running' | 'done' | 'error';
  analysis: Analysis | null;
  error: string | null;
  enhancing: boolean;
  enhanceError: string | null;
}

const INITIAL: RunResult = {
  state: 'idle', analysis: null, error: null, enhancing: false, enhanceError: null,
};

export function useAnalysis() {
  const [result, setResult] = useState<RunResult>(INITIAL);
  const pending = useRef<number>();
  const cancel = useCallback(() => window.clearTimeout(pending.current), []);
  useEffect(() => cancel, [cancel]);

  const reset = useCallback(() => {
    cancel();
    setResult(INITIAL);
  }, [cancel]);

  const run = useCallback((raw: string, options: AnalysisOptions = {}) => {
    cancel();
    setResult({ ...INITIAL, state: 'running' });
    // Yield to the browser before doing synchronous work on a long transcript.
    pending.current = window.setTimeout(() => {
      try {
        const analysis = analyze(raw, options);
        if (!analysis.clips.length) {
          throw new Error(analysis.stats.sentenceCount < 6
            ? 'That transcript is too short to analyse. Try a few minutes of speech.'
            : 'No clips fit these settings. Try increasing the maximum length.');
        }
        setResult({ ...INITIAL, state: 'done', analysis });
      } catch (err) {
        setResult({ ...INITIAL, state: 'error', error: (err as Error).message });
      }
    }, 0);
  }, [cancel]);

  // A late optional rewrite must never replace a newer transcript.
  const enhance = useCallback(async (apiKey: string) => {
    const current = result.analysis;
    if (!current || result.enhancing) return;
    setResult(prev => ({ ...prev, enhancing: true, enhanceError: null }));
    try {
      const analysis = await enhanceWithClaude(current, { apiKey });
      setResult(prev => prev.analysis === current ? { ...prev, analysis, enhancing: false } : prev);
    } catch (err) {
      setResult(prev => prev.analysis === current
        ? { ...prev, enhancing: false, enhanceError: (err as Error).message } : prev);
    }
  }, [result.analysis, result.enhancing]);

  return { ...result, run, reset, enhance };
}
