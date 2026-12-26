import type { FaceLandmarker as Landmarker, FaceLandmarkerResult } from '@mediapipe/tasks-vision';
import { buildFaceTrack, type FaceFrame, type FaceSample, type FaceTrack } from './faceFraming';

export type { FaceTrack };

const SAMPLE_INTERVAL = 0.1;
const CHROMA_WIDTH = 12;
const CHROMA_HEIGHT = 8;
const TILE_SIZE = 0.58;

interface Tile {
  x: number;
  y: number;
  size: number;
}

function readFaces(result: FaceLandmarkerResult): FaceSample[] {
  return result.faceLandmarks.flatMap((landmarks, index) => {
    const left = landmarks[234];
    const right = landmarks[454];
    const top = landmarks[10];
    const bottom = landmarks[152];
    if (!left || !right || !top || !bottom) return [];
    const width = Math.abs(right.x - left.x);
    const height = Math.abs(bottom.y - top.y);
    if (width < 0.02 || height < 0.035) return [];
    return [{
      x: (left.x + right.x) / 2,
      y: (top.y + bottom.y) / 2,
      width,
      height,
      lip: Math.abs(landmarks[14].y - landmarks[13].y) / height,
      jaw: result.faceBlendshapes[index]?.categories.find(category => category.categoryName === 'jawOpen')?.score ?? 0,
    }];
  });
}

function detectFaces(
  detector: Landmarker,
  frame: HTMLCanvasElement | OffscreenCanvas,
  zoom: CanvasRenderingContext2D | null,
  previousFaces: FaceSample[],
  discover: boolean,
): FaceSample[] {
  const full = mergeFaces(readFaces(detector.detect(frame)));
  if (!zoom || full.length >= 4) return full;
  // Full-frame detection can find a host but miss a smaller cohost.
  // Recheck missing seats and periodically search the opposite side.
  const missing = previousFaces.filter(face => !full.some(other => sameFace(other, face)));
  if (full.length && !missing.length && !discover) return full;

  zoom.filter = full.length ? 'none' : 'brightness(1.55)';
  const scan = (tile: Tile) => {
    const width = frame.width * tile.size;
    const height = frame.height * tile.size;
    zoom.drawImage(frame, frame.width * tile.x, frame.height * tile.y, width, height,
      0, 0, zoom.canvas.width, zoom.canvas.height);
    return readFaces(detector.detect(zoom.canvas)).flatMap(face => (
      face.x < 0.06 || face.x > 0.94 || face.y < 0.06 || face.y > 0.94 ? [] : [{
        ...face,
        x: tile.x + face.x * tile.size,
        y: tile.y + face.y * tile.size,
        width: face.width * tile.size,
        height: face.height * tile.size,
      }]
    ));
  };

  // Full frames can hide a small face when the model resizes its input. Once
  // a small face is found, zoom around it before scanning the other tiles.
  const nearby = missing.flatMap(face => {
    const size = face.width < 0.075 ? 0.42 : TILE_SIZE;
    return scan({
      x: Math.max(0, Math.min(1 - size, face.x - size / 2)),
      y: Math.max(0, Math.min(1 - size, face.y - size / 2)),
      size,
    });
  });
  const known = mergeFaces([...full, ...nearby]);
  if (known.length && !discover) return known;
  if (known.length) {
    const sides = [0, 1 - TILE_SIZE].filter(x =>
      !known.some(f => Math.abs(f.x - x - TILE_SIZE / 2) < 0.19));
    return mergeFaces([...known, ...sides.flatMap(x => scan({ x, y: 0.1, size: TILE_SIZE }))]);
  }

  const edge = 1 - TILE_SIZE;
  const wide = mergeFaces([0, edge].flatMap(y => [0, edge].flatMap(x => scan({ x, y, size: TILE_SIZE }))));
  if (wide.length) return wide;
  const size = 0.42;
  return mergeFaces([0.12, 0.33].flatMap(y => [0.05, 0.29, 0.53].flatMap(x => scan({ x, y, size }))));
}

function sameFace(a: FaceSample, b: FaceSample) {
  return Math.abs(a.x - b.x) < Math.max(a.width, b.width) * 0.5
    && Math.abs(a.y - b.y) < Math.max(a.height, b.height) * 0.5;
}

function mergeFaces(faces: FaceSample[]) {
  const unique: FaceSample[] = [];
  for (const face of faces) {
    if (!unique.some(other => sameFace(other, face))) unique.push(face);
    if (unique.length === 4) break;
  }
  return unique;
}

function sceneChanged(previous: Uint8ClampedArray, next: Uint8ClampedArray) {
  let total = 0;
  for (let i = 0; i < next.length; i += 4) {
    total += Math.abs(next[i] - previous[i]) + Math.abs(next[i + 1] - previous[i + 1])
      + Math.abs(next[i + 2] - previous[i + 2]);
  }
  return total / (CHROMA_WIDTH * CHROMA_HEIGHT * 3 * 255) > 0.23;
}

export async function trackFaces(
  file: File,
  start: number,
  end: number,
  signal: AbortSignal,
  progress: (percent: number) => void,
): Promise<FaceTrack | null> {
  signal.throwIfAborted();
  if (!Number.isFinite(start + end) || start < 0 || end <= start) return null;
  const [{ Input, ALL_FORMATS, BlobSource, CanvasSink }, { FilesetResolver, FaceLandmarker }] = await Promise.all([
    import('mediabunny'),
    import('@mediapipe/tasks-vision'),
  ]);
  signal.throwIfAborted();
  const input = new Input({ formats: ALL_FORMATS, source: new BlobSource(file) });
  let detector: Awaited<ReturnType<typeof FaceLandmarker.createFromOptions>> | undefined;
  const stopReading = () => input.dispose();
  signal.addEventListener('abort', stopReading, { once: true });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track || !await track.canDecode()) return null;
    const [width, height] = await Promise.all([track.getDisplayWidth(), track.getDisplayHeight()]);
    const ratio = width / height;
    if (!Number.isFinite(ratio) || ratio <= 0) return null;

    const assets = import.meta.env.BASE_URL + 'vision/';
    const files = await FilesetResolver.forVisionTasks(assets + 'wasm');
    signal.throwIfAborted();
    detector = await FaceLandmarker.createFromOptions(files, {
      baseOptions: { modelAssetPath: assets + 'face-landmarker.task', delegate: 'CPU' },
      runningMode: 'IMAGE',
      numFaces: 4,
      minFaceDetectionConfidence: 0.32,
      minFacePresenceConfidence: 0.35,
      outputFaceBlendshapes: true,
    });
    signal.throwIfAborted();

    const sink = new CanvasSink(track, ratio >= 1 ? { width: Math.min(width, 640) } : { height: Math.min(height, 640) });
    const diffCanvas = document.createElement('canvas');
    diffCanvas.width = CHROMA_WIDTH;
    diffCanvas.height = CHROMA_HEIGHT;
    const diffContext = diffCanvas.getContext('2d', { willReadFrequently: true });
    const zoomCanvas = document.createElement('canvas');
    zoomCanvas.width = ratio >= 1 ? 320 : Math.round(320 * ratio);
    zoomCanvas.height = ratio >= 1 ? Math.round(320 / ratio) : 320;
    const zoom = zoomCanvas.getContext('2d');
    const count = Math.max(1, Math.ceil((end - start) / SAMPLE_INTERVAL));
    const times = Array.from({ length: count }, (_, i) => start + i * SAMPLE_INTERVAL);
    const frames: FaceFrame[] = [];
    let index = 0;
    let previousScene: Uint8ClampedArray | undefined;
    let previousFaces: FaceSample[] = [];
    let misses = 0;
    let yielded = performance.now();
    progress(0);

    for await (const sample of sink.canvasesAtTimestamps(times)) {
      signal.throwIfAborted();
      const second = index * SAMPLE_INTERVAL;
      let faces: FaceSample[] = [];
      let cut = false;
      if (sample) {
        if (diffContext) {
          diffContext.drawImage(sample.canvas, 0, 0, CHROMA_WIDTH, CHROMA_HEIGHT);
          const colors = diffContext.getImageData(0, 0, CHROMA_WIDTH, CHROMA_HEIGHT).data;
          cut = !!previousScene && sceneChanged(previousScene, colors);
          previousScene = colors;
        }
        if (cut) { previousFaces = []; misses = 0; }
        // Check the full frame every time, but avoid ten extra tile passes
        // per sample on slides, screen recordings and other faceless shots.
        const searchTiles = misses < 3 || index % 5 === 0;
        faces = detectFaces(detector, sample.canvas, searchTiles ? zoom : null, previousFaces, cut || index % 4 === 0);
        if (faces.length) { previousFaces = faces; misses = 0; }
        else misses++;
      }
      frames.push({ second, faces, cut });
      index++;
      if (performance.now() - yielded >= 45) {
        progress(Math.round(index / count * 100));
        await new Promise<void>(resolve => setTimeout(resolve, 0));
        yielded = performance.now();
      }
    }

    signal.throwIfAborted();
    progress(100);
    return buildFaceTrack(frames, ratio);
  } finally {
    signal.removeEventListener('abort', stopReading);
    detector?.close();
    input.dispose();
  }
}
