// Runs PaddleOCR away from the page, so reading a screenshot never freezes it and
// the engine's WebAssembly runs under the worker's own rules. Loaded by ocr.js.

const ENGINE = new URL('../vendor/paddleocr/', import.meta.url).href;
let engine;

async function startEngine() {
  const { PaddleOCR, cvModule } = await import(`${ENGINE}paddleocr.mjs`);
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
