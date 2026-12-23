// Reads screenshots inside the browser, so they never leave the device. PaddleOCR
// runs in a worker (ocr-worker.js), and its engine and models are large, so they
// only load when someone picks an image.

import { linesFromItems } from './trade-screen.js';

function readOne(worker, id, bitmap) {
  return new Promise((resolve, reject) => {
    const listen = ({ data }) => {
      if (data.id !== id) return;
      worker.removeEventListener('message', listen);
      if (data.error) reject(new Error(data.error));
      else resolve(data);
    };
    worker.addEventListener('message', listen);
    worker.postMessage({ id, bitmap }, [bitmap]);
  });
}

// Returns what each screenshot's rows say. Making sense of it is left to
// trade-screen.js, so that part can be tested without images.
export async function readTradeImages(files, onProgress) {
  const worker = new Worker(new URL('./ocr-worker.js', import.meta.url), { type: 'module' });
  const failed = new Promise((_, reject) => {
    worker.addEventListener('error', (event) => {
      reject(new Error(event.message || 'The image reader could not start'));
    });
  });

  try {
    const images = [];
    for (const [index, file] of files.entries()) {
      onProgress(index + 1);
      const bitmap = await createImageBitmap(file);
      const read = await Promise.race([readOne(worker, index, bitmap), failed]);
      images.push(linesFromItems(read.items));
    }
    return images;
  } finally {
    worker.terminate();
  }
}
