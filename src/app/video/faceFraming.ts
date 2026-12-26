export interface FaceSample {
  x: number;
  y: number;
  width: number;
  height: number;
  jaw: number;
}

export interface FaceFrame {
  second: number;
  faces: FaceSample[];
  cut?: boolean;
}

export interface FaceTrack {
  at(relativeSeconds: number): number;
  detectedFrames: number;
  sampledFrames: number;
}

interface Subject extends FaceSample {
  id: number;
  seen: number;
  mouthMotion: number;
}

interface Keyframe {
  second: number;
  position: number;
  cut?: boolean;
}

const HOLD_SECONDS = 0.7;
const PORTRAIT_RATIO = 9 / 16;
const clamp = (n: number) => Math.max(0, Math.min(1, n));

function positionFor(face: FaceSample, ratio: number) {
  const horizontal = ratio >= PORTRAIT_RATIO;
  const crop = horizontal ? PORTRAIT_RATIO / ratio : ratio / PORTRAIT_RATIO;
  const travel = 1 - crop;
  return travel > 0.001 ? clamp(((horizontal ? face.x : face.y) - crop / 2) / travel) : 0.5;
}

function updateSubjects(previous: Subject[], frame: FaceFrame, nextId: () => number) {
  const pool = previous.filter(subject => frame.second - subject.seen <= HOLD_SECONDS);
  const matched = new Set<number>();
  const current = [...frame.faces].sort((a, b) => b.width * b.height - a.width * a.height).map(face => {
    // Associate nearby geometry within this clip only. The track does not
    // identify a person or compare face features across recordings.
    let nearest: Subject | undefined;
    let distance = Infinity;
    for (const subject of pool) {
      if (matched.has(subject.id)) continue;
      const dx = (face.x - subject.x) / Math.max(0.065, face.width, subject.width);
      const dy = (face.y - subject.y) / Math.max(0.065, face.height, subject.height);
      const cost = Math.hypot(dx, dy);
      if (cost < 1.25 && cost < distance) {
        nearest = subject;
        distance = cost;
      }
    }
    if (!nearest) return { ...face, id: nextId(), seen: frame.second, mouthMotion: 0 };
    matched.add(nearest.id);
    const step = Math.min(0.25, Math.abs(face.jaw - nearest.jaw));
    const motion = frame.second - nearest.seen <= 0.4 ? step : 0;
    return { ...face, id: nearest.id, seen: frame.second, mouthMotion: nearest.mouthMotion * 0.62 + motion * 0.38 };
  });
  return { current, subjects: [...current, ...pool.filter(subject => !matched.has(subject.id))] };
}

function score(subject: Subject) {
  return Math.min(0.4, Math.sqrt(subject.width * subject.height)) * 0.85
    + subject.mouthMotion * 2.7 + subject.jaw * 0.07;
}

export function buildFaceTrack(frames: FaceFrame[], ratio: number): FaceTrack | null {
  const detectedFrames = frames.filter(frame => frame.faces.length > 0).length;
  if (!detectedFrames || !Number.isFinite(ratio) || ratio <= 0) return null;

  // Use the start of the shot to reject transient detections (for example,
  // a face on a poster). Never borrow a position across a shot change.
  const opening = frames.slice(0, 10);
  const cut = opening.findIndex((frame, i) => i > 0 && frame.cut);
  if (cut > 0) opening.length = cut;
  if (opening.length >= 4) {
    const close = (a: FaceSample, b: FaceSample) => Math.hypot(a.x - b.x, a.y - b.y) < 0.08;
    const stable = opening.flatMap(f => f.faces).find(face =>
      opening.filter(f => f.faces.some(other => close(face, other))).length > opening.length / 2);
    if (stable) {
      const first = opening.findIndex(f => f.faces.some(other => close(stable, other)));
      frames = frames.map((frame, i) => {
        if (i < first) return { ...frame, faces: [stable] };
        // At the start prefer a confirmed subject over a larger one-off hit.
        if (i === first) return { ...frame, faces: frame.faces.filter(f => close(f, stable)) };
        return frame;
      });
    }
  }

  const points: Keyframe[] = [];
  let subjects: Subject[] = [];
  let nextId = 0;
  let active: Subject | undefined;
  let challenger: Subject | undefined;
  let challengeSince = 0;
  let everFramed = false;

  for (const frame of frames) {
    if (frame.cut) {
      subjects = [];
      active = challenger = undefined;
    }
    const update = updateSubjects(subjects, frame, () => ++nextId);
    subjects = update.subjects;
    const current = update.current;
    const best = current.reduce<Subject | undefined>((winner, face) =>
      !winner || score(face) > score(winner) ? face : winner, undefined);
    const present = current.find(face => face.id === active?.id);
    if (present) active = present;
    const hadActive = Boolean(active);
    if (!active || (!present && frame.second - active.seen > HOLD_SECONDS)) {
      active = best;
      challenger = undefined;
    } else if (present && best && best.id !== active.id && score(best) > score(active) + 0.045) {
      if (challenger?.id !== best.id) {
        challenger = best;
        challengeSince = frame.second;
      } else if (frame.second - challengeSince >= 0.35) {
        active = best;
        challenger = undefined;
      }
    } else {
      challenger = undefined;
    }

    const target = active ? positionFor(active, ratio) : 0.5;
    const previous = points.at(-1);
    const firstSubject = !everFramed && Boolean(active);
    const snap = !previous || frame.cut || firstSubject;
    const dt = previous ? frame.second - previous.second : 0;
    let position = target;
    if (!snap && previous) {
      const delta = target - previous.position;
      // Fast enough to follow a turn of the head, slow enough to ignore
      // landmark jitter and avoid whipping between cohosts.
      const smooth = (1 - Math.exp(-dt / (hadActive ? 0.24 : 0.65))) * delta;
      const maxStep = dt * 1.65;
      position = previous.position + (Math.abs(delta) < 0.014 ? 0 : Math.max(-maxStep, Math.min(maxStep, smooth)));
    }
    if (firstSubject && frame.second <= HOLD_SECONDS && !frame.cut) {
      points.forEach(point => { point.position = position; });
    }
    if (active) everFramed = true;
    points.push({ second: frame.second, position, cut: frame.cut });
  }

  return {
    detectedFrames,
    sampledFrames: frames.length,
    at(time) {
      let lo = 0;
      let hi = points.length - 1;
      if (time <= points[lo].second) return points[lo].position;
      if (time >= points[hi].second) return points[hi].position;
      while (hi - lo > 1) {
        const mid = (lo + hi) >>> 1;
        if (points[mid].second <= time) lo = mid;
        else hi = mid;
      }
      const left = points[lo];
      const right = points[hi];
      if (right.cut) return left.position;
      return left.position + (right.position - left.position) * (time - left.second) / (right.second - left.second);
    },
  };
}
