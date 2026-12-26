export interface FaceSample {
  x: number;
  y: number;
  width: number;
  height: number;
  jaw: number;
  lip?: number;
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
  switches: number[];
}

interface Subject extends FaceSample {
  id: number;
  seen: number;
  mouthStep: number;
  activity: number;
}

interface Keyframe {
  second: number;
  position: number;
  cut?: boolean;
}

const HOLD_SECONDS = 1.0;
const MOTION_WINDOW = 0.42;
const CONFIRM_SECONDS = 0.19;
const MIN_TURN_SECONDS = 0.75;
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
    if (!nearest) return { ...face, id: nextId(), seen: frame.second, mouthStep: 0, activity: 0 };
    matched.add(nearest.id);
    const jaw = Math.abs(face.jaw - nearest.jaw);
    const step = face.lip === undefined || nearest.lip === undefined
      ? jaw : 0.4 * jaw + 1.8 * Math.abs(face.lip - nearest.lip);
    const mouthStep = frame.second - nearest.seen <= 0.32 ? Math.min(0.2, step) : 0;
    return { ...face, id: nearest.id, seen: frame.second, mouthStep, activity: 0 };
  });
  return { current, subjects: [...current, ...pool.filter(subject => !matched.has(subject.id))] };
}

function traceSubjects(frames: FaceFrame[]) {
  let subjects: Subject[] = [];
  let nextId = 0;
  const observations = frames.map(frame => {
    const update = updateSubjects(frame.cut ? [] : subjects, frame, () => ++nextId);
    subjects = update.subjects;
    return update.current;
  });

  for (let i = 0; i < frames.length; i++) {
    const second = frames[i].second;
    const forward = i === 0 || frames[i].cut ? 0.62 : MOTION_WINDOW;
    let first = i;
    let last = i;
    while (first > 0 && second - frames[first - 1].second <= MOTION_WINDOW) first--;
    while (last + 1 < frames.length && frames[last + 1].second - second <= forward) last++;
    for (const face of observations[i]) {
      let steps = 0;
      let motion = 0;
      for (let j = first; j <= last; j++) {
        const step = observations[j].find(subject => subject.id === face.id)?.mouthStep ?? 0;
        if (step < 0.022) continue;
        steps++;
        motion += step;
      }
      // Repeated opening and closing is a better cue than a held smile or
      // a single burst of movement. Match IDs only within the current shot.
      if (steps >= 3) face.activity = motion / (last - first + 1);
    }
  }
  return observations;
}

export function buildFaceTrack(frames: FaceFrame[], ratio: number): FaceTrack | null {
  const detectedFrames = frames.filter(frame => frame.faces.length > 0).length;
  if (!detectedFrames || !Number.isFinite(ratio) || ratio <= 0) return null;

  // Use the start of the shot to reject transient detections (for example,
  // a face on a poster). Never borrow a position across a shot change.
  const opening = frames.filter(frame => frame.second < 2);
  const cut = opening.findIndex((frame, i) => i > 0 && frame.cut);
  if (cut > 0) opening.length = cut;
  if (opening.length >= 4) {
    const close = (a: FaceSample, b: FaceSample) => Math.hypot(a.x - b.x, a.y - b.y) < 0.08;
    const stable = opening.flatMap(f => f.faces).filter(face =>
      opening.filter(f => f.faces.some(other => close(face, other))).length > opening.length / 2);
    if (stable.length) {
      const confirmed = (faces: FaceSample[]) => faces.filter(face => stable.some(other => close(face, other)));
      const first = opening.findIndex(f => confirmed(f.faces).length);
      frames = frames.map((frame, i) => {
        if (i < first) return { ...frame, faces: confirmed(opening[first].faces) };
        // At the start prefer a confirmed subject over a larger one-off hit.
        if (i === first) return { ...frame, faces: confirmed(frame.faces) };
        return frame;
      });
    }
  }

  const observations = traceSubjects(frames);
  const selected: (Subject | undefined)[] = [];
  const handoffs = new Set<number>();
  const switches: number[] = [];
  let active: Subject | undefined;
  let challenger: Subject | undefined;
  let challengeAt = 0;
  let activeSince = -Infinity;

  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    if (frame.cut) {
      active = challenger = undefined;
    }
    // Faces are sorted by area. Use area to break initial ties only.
    const current = observations[i];
    const best = current.reduce<Subject | undefined>((winner, face) =>
      !winner || face.activity > winner.activity ? face : winner, undefined);
    const present = current.find(face => face.id === active?.id);
    if (present) active = present;
    if (!active || (!present && frame.second - active.seen > HOLD_SECONDS)) {
      active = best;
      challenger = undefined;
      activeSince = frame.second;
    } else if (best && best.id !== active.id && best.activity > (present?.activity ?? 0) * 1.45 + 0.014
      && frame.second - activeSince >= MIN_TURN_SECONDS) {
      if (challenger?.id !== best.id) {
        challenger = best;
        challengeAt = i;
      } else if (frame.second - frames[challengeAt].second >= CONFIRM_SECONDS) {
        // We have the whole clip, so frame the new speaker from the first
        // sustained cue instead of exposing the confirmation delay.
        for (let j = challengeAt; j < i; j++) {
          selected[j] = observations[j].find(face => face.id === best.id) ?? challenger;
        }
        handoffs.add(challengeAt);
        // A dissolve or zoom can briefly show two copies of one face.
        // Keep the crop cut, but only label turns between co-visible people.
        const outgoing = active.id;
        let together = 0;
        for (let j = 0; j < observations.length && together < 3; j++) {
          const row = observations[j];
          if (row.some(f => f.id === outgoing) && row.some(f => f.id === best.id)) together++;
        }
        if (together >= 3) switches.push(frames[challengeAt].second);
        activeSince = frames[challengeAt].second;
        active = best;
        challenger = undefined;
      }
    } else {
      challenger = undefined;
    }
    selected.push(active);
  }

  const points: Keyframe[] = [];
  let everFramed = false;
  for (let i = 0; i < frames.length; i++) {
    const frame = frames[i];
    const active = selected[i];
    const hadActive = Boolean(selected[i - 1]);
    const cut = frame.cut || handoffs.has(i);
    const target = active ? positionFor(active, ratio) : 0.5;
    const previous = points.at(-1);
    const firstSubject = !everFramed && Boolean(active);
    const snap = !previous || cut || firstSubject;
    const dt = previous ? frame.second - previous.second : 0;
    let position = target;
    if (!snap && previous) {
      const delta = target - previous.position;
      // Within a turn, smooth landmark jitter while following head movement.
      const smooth = (1 - Math.exp(-dt / (hadActive ? 0.24 : 0.65))) * delta;
      const maxStep = dt * 1.65;
      position = previous.position + (Math.abs(delta) < 0.014 ? 0 : Math.max(-maxStep, Math.min(maxStep, smooth)));
    }
    if (firstSubject && frame.second <= HOLD_SECONDS && !frame.cut) {
      points.forEach(point => { point.position = position; });
    }
    if (active) everFramed = true;
    points.push({ second: frame.second, position, cut });
  }

  return {
    detectedFrames,
    sampledFrames: frames.length,
    switches,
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
