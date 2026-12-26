import { useEffect, useState } from 'react';
import type { FaceTrack } from './faceTrack';

// Keep just the crop path for clips revisited during this editing session.
// Releasing the local file also releases its cached paths.
const paths = new WeakMap<File, Map<string, FaceTrack | null>>();
type Scan =
  | { status: 'scanning'; percent: number }
  | { status: 'tracked'; path: FaceTrack }
  | { status: 'empty' | 'error' };

export function useFraming(file: File, start: number, end: number, ready: boolean) {
  const [auto, setAuto] = useState(true);
  const [scan, setScan] = useState<Scan>({ status: 'scanning', percent: 0 });
  const [manual, setManual] = useState(.5);

  useEffect(() => {
    if (!ready || !auto) return;
    const controller = new AbortController();
    const { signal } = controller;
    const key = start + '/' + end;
    const cache = paths.get(file) ?? new Map<string, FaceTrack | null>();
    paths.set(file, cache);
    const update = (percent: number) => {
      if (!signal.aborted) setScan({ status: 'scanning', percent: Math.round(percent) });
    };
    async function run() {
      try {
        let path = cache.get(key);
        if (path === undefined) {
          update(0);
          const { trackFaces } = await import('./faceTrack');
          if (signal.aborted) return;
          path = await trackFaces(file, start, end, signal, update);
          if (signal.aborted) return;
          cache.set(key, path);
        }
        setScan(path ? { status: 'tracked', path } : { status: 'empty' });
      } catch {
        if (!signal.aborted) setScan({ status: 'error' });
      }
    }
    void run();
    return () => controller.abort();
  }, [file, start, end, ready, auto]);

  const path = auto && scan.status === 'tracked' ? scan.path : null;
  const busy = auto && scan.status === 'scanning';
  return { auto, setAuto, scan, busy, manual, setManual, path };
}
