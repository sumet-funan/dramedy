// Reads screenshots inside the browser, so they never leave the device. PaddleOCR
// runs in a worker (ocr-worker.js), and its engine and models are large, so they
// only load when someone picks an image.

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

// `onProgress` hears { loaded } with the percent of the engine fetched so far, then
// { reading } with the index of the image being read.
//
// Returns the text found in each screenshot and where it was. Making sense of it is
// left to trade-screen.js and holding-screen.js, so that part can be tested without
// images.
export async function readImages(files, onProgress) {
  const worker = new Worker(new URL('./ocr-worker.js', import.meta.url), { type: 'module' });
  worker.addEventListener('message', ({ data }) => {
    if (data.id === undefined) onProgress(data);
  });
  const failed = new Promise((_, reject) => {
    worker.addEventListener('error', (event) => {
      reject(new Error(event.message || 'The image reader could not start'));
    });
  });

  try {
    const images = [];
    for (const [index, file] of files.entries()) {
      const bitmap = await createImageBitmap(file);
      const read = await Promise.race([readOne(worker, index, bitmap), failed]);
      images.push(read.items);
    }
    return images;
  } finally {
    worker.terminate();
  }
}
