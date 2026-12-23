// Runs PaddleOCR away from the page, so reading a screenshot never freezes it and
// the engine's WebAssembly runs under the worker's own rules. Loaded by ocr.js.

const ENGINE = new URL('../vendor/paddleocr/', import.meta.url).href;
// What the first image has to wait for, in bytes, so the page can show how far it is.
const ENGINE_FILES = {
  'paddleocr.mjs': 10565269,
  'ort/ort-wasm-simd-threaded.wasm': 14848852,
  'models/PP-OCRv5_mobile_det.tar': 4833280,
  'models/th_PP-OCRv5_mobile_rec.tar': 7905280,
};
const ENGINE_SIZE = Object.values(ENGINE_FILES).reduce((sum, size) => sum + size, 0);
let engine;
let loadedBytes = 0;
let loadedPercent = 0;

function countLoaded(bytes) {
  loadedBytes += bytes;
  const percent = Math.min(100, Math.floor((loadedBytes / ENGINE_SIZE) * 100));
  if (percent === loadedPercent) return;
  loadedPercent = percent;
  self.postMessage({ loaded: percent });
}

// The engine fetches its own files, so they're counted as they pass through.
const plainFetch = self.fetch.bind(self);
self.fetch = async (...request) => {
  const response = await plainFetch(...request);
  if (!response.ok || !response.body) return response;
  const counted = response.body.pipeThrough(new TransformStream({
    transform(chunk, controller) {
      countLoaded(chunk.byteLength);
      controller.enqueue(chunk);
    },
  }));
  return new Response(counted, { status: response.status, headers: response.headers });
};

async function startEngine() {
  const { PaddleOCR, cvModule } = await import(`${ENGINE}paddleocr.mjs`);
  // An import can't be followed on its way in, only counted once it's here.
  countLoaded(ENGINE_FILES['paddleocr.mjs']);
  const reader = await PaddleOCR.create({
    textDetectionModelName: 'PP-OCRv5_mobile_det',
    textDetectionModelAsset: { url: `${ENGINE}models/PP-OCRv5_mobile_det.tar` },
    // Reads Thai and English in the same line, as the broker's screen mixes them.
    textRecognitionModelName: 'th_PP-OCRv5_mobile_rec',
    textRecognitionModelAsset: { url: `${ENGINE}models/th_PP-OCRv5_mobile_rec.tar` },
    ortOptions: { backend: 'wasm', wasmPaths: `${ENGINE}ort/`, numThreads: 1 },
  });
  // Creating the reader has finished loading OpenCV.
  const cv = cvModule instanceof Promise ? await cvModule : cvModule;
  return { reader, cv };
}

// The engine copies a Blob or bitmap onto a page canvas, which a worker lacks, so
// it gets the pixels as an OpenCV image instead.
function pixelsOf(cv, bitmap) {
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
  const context = canvas.getContext('2d');
  context.drawImage(bitmap, 0, 0);
  bitmap.close();
  return cv.matFromImageData(context.getImageData(0, 0, canvas.width, canvas.height));
}

self.onmessage = async ({ data: { id, bitmap } }) => {
  let image;
  try {
    engine ??= startEngine();
    const { reader, cv } = await engine;
    self.postMessage({ reading: id });
    image = pixelsOf(cv, bitmap);
    const [result] = await reader.predict(image);
    self.postMessage({
      id,
      items: result.items.map(({ poly, text, score }) => ({ poly, text, score })),
    });
  } catch (error) {
    self.postMessage({ id, error: error instanceof Error ? error.message : String(error) });
  } finally {
    image?.delete();
  }
};
