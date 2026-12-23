import assert from 'node:assert/strict';
import { readFile, stat } from 'node:fs/promises';
import { test } from 'node:test';

// The worker can't be imported here, because it needs a worker's globals.
test('the sizes behind the loading percentage match the files', async () => {
  const source = await readFile(new URL('../js/ocr-worker.js', import.meta.url), 'utf8');
  const files = [...source.matchAll(/^ {2}'([^']+)': (\d+),$/gm)];
  assert.equal(files.length, 4);
  for (const [, name, size] of files) {
    const { size: real } = await stat(new URL(`../vendor/paddleocr/${name}`, import.meta.url));
    assert.equal(Number(size), real, name);
  }
});
