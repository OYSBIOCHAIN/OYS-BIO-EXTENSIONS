// The QR decoder of Pay → Scan a QR code, built as its own file (dist/qr-decode.js) and loaded only by that screen, so the
// popup itself stays as small as before. qr by Paul Miller (MIT OR Apache-2.0, zero dependencies, pinned in package-lock.json):
// pure JavaScript, no WebAssembly, no worker, no network. BarcodeDetector is used first where the browser has it (not on
// Windows or Linux desktop Chrome), this decoder always.
export { decodeQR } from 'qr/decode.js';
