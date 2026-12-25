import { toSRT, toVTT } from '../../engine/generate/captions';
import type { Clip } from '../../engine/types';

export type Corrections = Record<number, string>;
export function correctedClip(clip: Clip, changes?: Corrections): Clip {
  if (!changes) return clip;
  const captions = clip.captions.map(cue => {
    const text = changes[cue.index]?.trim();
    return text ? { ...cue, text } : cue;
  });
  return { ...clip, captions, srt: toSRT(captions), vtt: toVTT(captions) };
}
