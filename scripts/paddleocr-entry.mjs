// The entry for vendor/paddleocr/paddleocr.mjs. To rebuild it, in an empty folder:
//   npm i @paddleocr/paddleocr-js@0.4.2 esbuild
//   npx esbuild paddleocr-entry.mjs --bundle --minify --format=esm --platform=browser \
//     --external:path --external:fs --external:crypto --external:worker_threads \
//     --alias:onnxruntime-web=onnxruntime-web/wasm --legal-comments=none \
//     --outfile=paddleocr.mjs
// then copy ort-wasm-simd-threaded.mjs and .wasm from onnxruntime-web/dist into
// vendor/paddleocr/ort. The models are PaddleOCR's PP-OCRv5_mobile_det and
// th_PP-OCRv5_mobile_rec ONNX archives, repacked with only inference.onnx and
// inference.yml.
// OpenCV is passed on too, so a worker can hand the engine pixels directly.
export { PaddleOCR } from '@paddleocr/paddleocr-js';
export { default as cvModule } from '@techstark/opencv-js';
