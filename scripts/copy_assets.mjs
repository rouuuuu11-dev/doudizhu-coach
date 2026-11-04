// Copies the wasm-only onnxruntime-web runtime into public/ort (ort.wasm.min.js — NOT ort.min.js,
// which pulls the 29 MB JSEP build). Models live in public/models/wp (exported by the research phase).
import fs from 'node:fs';
const dist = 'node_modules/onnxruntime-web/dist/';
fs.mkdirSync('public/ort', { recursive: true });
for (const f of ['ort.wasm.min.js', 'ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']) fs.copyFileSync(dist + f, 'public/ort/' + f);
for (const p of ['landlord', 'landlord_up', 'landlord_down']) if (!fs.existsSync(`public/models/wp/${p}_fast.onnx`)) throw new Error('missing model ' + p);
console.log('assets ok');
