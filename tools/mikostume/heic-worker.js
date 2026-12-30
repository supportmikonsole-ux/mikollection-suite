'use strict';

/*
 * MiKostume: HEIC / HEIF (iPhone photo) decoding, off the main thread.
 * heic-decode (ISC) runs libheif (LGPL-3.0) compiled to WebAssembly: no
 * native build, the same on Windows and Mac. The page gets raw RGBA and
 * draws it itself, so nothing here depends on a platform's pixel order.
 *   in:  { id, buf: Uint8Array }
 *   out: { id, width, height, data: Uint8ClampedArray (RGBA) } | { id, error }
 */

const { parentPort } = require('worker_threads');
let decode = null;

parentPort.on('message', async ({ id, buf }) => {
  try {
    if (!decode) decode = require('heic-decode');
    const r = await decode({ buffer: buf });
    const data = r.data instanceof Uint8ClampedArray ? r.data : new Uint8ClampedArray(r.data);
    parentPort.postMessage({ id, width: r.width, height: r.height, data }, [data.buffer]);
  } catch (err) {
    parentPort.postMessage({ id, error: String((err && err.message) || err || 'unreadable') });
  }
});
