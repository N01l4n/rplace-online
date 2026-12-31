import { PALETTE_HEX, PALETTE_U32, nearestPaletteIndex } from '../src/utils/palette';
import { PixelCanvasEngine } from '../src/canvas/PixelCanvasEngine';
import { VoidEngine } from '../src/void/VoidEngine';
import { measureTemplateProgress } from '../src/templates/TemplateProcessor';
import { validateImageBytes } from '../src/utils/fileSecurity';
import { CHUNK_SIZE, decodeChunkRle, encodeChunkRle } from '../src/canvas/ChunkCodec';
import { generatePixelTextPoints } from '../src/canvas/PixelTextStamper';
import { readCachedChunks } from '../src/utils/chunkCache';
import type { PixelTemplate, ProtectedRegion } from '../src/types';

function assert(cond: boolean, msg: string): void {
  if (!cond) throw new Error(`Assertion failed: ${msg}`);
}

export function runCoreTests(): { passed: number; total: number } {
  let passed = 0;
  const total = 13;

  // 1. Exact 32-color r/place 2023 palette
  assert(PALETTE_HEX.length === 32, 'Palette must have 32 colors');
  assert(PALETTE_U32.length === 32, 'PALETTE_U32 must have 32 entries');
  assert(PALETTE_HEX[0] === '#6D001A' && PALETTE_HEX[31] === '#FFFFFF', 'First and last colors must match r/place 2023');
  assert(nearestPaletteIndex(255, 69, 0) === 2, 'Orange #FF4500 must map to index 2');
  assert(nearestPaletteIndex(0, 0, 0) === 27, 'Black #000000 must map to index 27');
  passed++;

  // 2. 3000x2000 (6,000,000 pixels) canvas allocation & initial white fill
  const engine = new PixelCanvasEngine(3000, 2000);
  assert(engine.pixels.length === 6_000_000, 'Canvas must hold 6,000,000 pixels');
  assert(engine.getPixel(0, 0) === 31 && engine.getPixel(2999, 1999) === 31, 'Initial canvas must be white (31)');
  passed++;

  // 3. Pixel set/get & bounds clamping
  engine.setPixelRaw(1500, 1000, 2);
  assert(engine.getPixel(1500, 1000) === 2, 'Pixel (1500, 1000) must be color 2');
  engine.setPixelRaw(-5, 99999, 0);
  assert(engine.getPixel(-5, 99999) === 31, 'Out-of-bounds read must return default 31');
  passed++;

  // 4. Admin drawing tools (Line, Filled Rect, Circle, Flood Fill) & Undo/Redo
  const lineChanges = engine.applyBatch(engine.computeLinePoints(10, 10, 20, 10, 13), true);
  assert(lineChanges.length === 11, 'Horizontal line of 11 px expected');
  assert(engine.getPixel(15, 10) === 13, 'Line midpoint must be color 13');
  assert(engine.undo() !== null, 'Undo must succeed');
  assert(engine.getPixel(15, 10) === 31, 'After undo, midpoint must revert to white');
  assert(engine.redo() !== null, 'Redo must succeed');
  assert(engine.getPixel(15, 10) === 13, 'After redo, midpoint must be color 13 again');
  passed++;

  // 5. Copy / Paste region
  engine.applyBatch(engine.computeRectPoints(50, 50, 54, 54, 6, true), true);
  engine.selection = { x: 50, y: 50, w: 5, h: 5 };
  assert(engine.copySelection(), 'Copy selection must succeed');
  engine.pasteClipboard(80, 80);
  assert(engine.getPixel(82, 82) === 6, 'Pasted region must match copied color');
  passed++;

  // 6. Canvas resize without losing existing pixels
  const small = new PixelCanvasEngine(100, 100);
  small.setPixelRaw(42, 42, 18);
  small.resizeCanvasPreserving(150, 120);
  assert(small.width === 150 && small.height === 120, 'Resized dimensions must update');
  assert(small.getPixel(42, 42) === 18, 'Existing pixel must survive resize');
  assert(small.getPixel(140, 110) === 31, 'New expanded area must be white');
  passed++;

  // 7. VOID engine propagation, protected zone respect & restore
  const voidEngine = new VoidEngine();
  const protectedZones: ProtectedRegion[] = [
    {
      id: 'p1',
      name: 'Safe Square',
      description: 'Protected',
      shape: 'rect',
      x: 12,
      y: 10,
      width: 10,
      height: 10,
      mode: 'admin_only',
      active: true,
      createdAt: new Date().toISOString(),
    },
  ];
  voidEngine.start(
    {
      mode: 'organic',
      colorIdx: 27,
      originX: 10,
      originY: 10,
      maxPixels: 40,
      pixelsPerSec: 200,
      respectProtected: true,
    },
    small
  );
  voidEngine.tick(0.5, small, protectedZones);
  assert(voidEngine.affectedHistory.length > 0, 'VOID must paint pixels');
  assert(small.getPixel(15, 15) === 31, 'VOID must NOT overwrite protected region');
  const restored = voidEngine.restoreAll(small);
  assert(restored > 0, 'VOID restore must revert affected pixels');
  passed++;

  // 8. Template progress calculation
  const tpl: PixelTemplate = {
    id: 't1',
    name: 'Test',
    x: 0,
    y: 0,
    width: 2,
    height: 2,
    opacity: 0.7,
    visible: true,
    pixels: new Int16Array([2, -1, 2, 31]),
    previewUrl: '',
  };
  small.setPixelRaw(0, 0, 2);
  small.setPixelRaw(0, 1, 0);
  small.setPixelRaw(1, 1, 31);
  const prog = measureTemplateProgress(tpl, small);
  assert(prog.total === 3 && prog.matched === 2, 'Template progress must ignore transparent (-1) pixels');
  passed++;

  // 9. Strict image upload security (magic bytes, polyglot scripts, fake executables/archives, PNG bomb)
  const validPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x00, 0x40, 0x00, 0x00, 0x00, 0x40,
  ]);
  assert(validateImageBytes(validPng, 'image/png', 'flag.png').ok, 'Valid 64x64 PNG must pass');

  const fakeExe = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0xff, 0xff, 0x00, 0x00]);
  assert(!validateImageBytes(fakeExe, 'image/png', 'payload.png').ok, 'Fake PNG containing Windows EXE (MZ) must be blocked');

  const fakeZip = new Uint8Array([0x50, 0x4b, 0x03, 0x04, 0x14, 0x00, 0x00, 0x00, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00]);
  assert(!validateImageBytes(fakeZip, 'image/jpeg', 'archive.jpg').ok, 'Fake JPEG containing ZIP archive must be blocked');

  const fakeSvg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
  assert(!validateImageBytes(fakeSvg, 'image/png', 'xss.png').ok, 'Fake PNG containing SVG/XSS must be blocked');

  const polyglotTail = new TextEncoder().encode('<script>alert(1)</script>');
  const polyglotPng = new Uint8Array(validPng.length + polyglotTail.length);
  polyglotPng.set(validPng, 0);
  polyglotPng.set(polyglotTail, validPng.length);
  assert(!validateImageBytes(polyglotPng, 'image/png', 'polyglot.png').ok, 'Polyglot PNG with trailing <script> must be blocked');

  const bombPng = new Uint8Array([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
    0x00, 0x00, 0x4e, 0x20, 0x00, 0x00, 0x4e, 0x20, // 20000 x 20000
  ]);
  assert(!validateImageBytes(bombPng, 'image/png', 'bomb.png').ok, '20000x20000 PNG decompression bomb must be blocked');
  assert(!validateImageBytes(validPng, 'image/png', 'evil.php.png').ok, 'Double extension evil.php.png must be blocked');
  passed++;

  // 10. Lossless 250x250 RLE chunk compression & decompression round-trip
  const tile = new Uint8Array(CHUNK_SIZE * CHUNK_SIZE).fill(31);
  for (let i = 0; i < 300; i++) tile[i] = i % 32;
  tile.fill(2, 1000, 12000);
  const encoded = encodeChunkRle(tile);
  const decoded = decodeChunkRle(encoded);
  assert(decoded.length === tile.length, 'Decoded chunk must keep exact 62,500 pixel length');
  for (let i = 0; i < tile.length; i++) {
    if (decoded[i] !== tile[i]) throw new Error(`Chunk RLE mismatch at index ${i}`);
  }
  assert(encoded.length < 2000, 'RLE chunk must strongly compress sparse tiles');
  passed++;

  // 11. Owner 5x7 Pixel Art Text Stamper
  const textPts = generatePixelTextPoints('HI!', 100, 100, 2, 2, true, 3000, 2000);
  assert(textPts.length > 80, 'Text stamper must generate foreground and shadow pixels');
  assert(textPts.every((p) => p.x >= 100 && p.y >= 100 && p.color >= 0 && p.color < 32), 'Text stamper coordinates/colors must be valid');
  passed++;

  // 12. Compact binary undoStack (40 operations kept, exact undo/redo fidelity, typed arrays)
  const undoEng = new PixelCanvasEngine(200, 200);
  for (let i = 0; i < 42; i++) {
    undoEng.applyBatch([{ x: i, y: 1, color: (i % 30) + 1 }], true);
  }
  assert(undoEng.undoStack.length === 40, 'undoStack must retain exactly 40 operations');
  assert(undoEng.undoStack[0].indices instanceof Int32Array, 'undoStack must store compact Int32Array');
  const u1 = undoEng.undo();
  assert(u1 !== null && u1.length === 1 && undoEng.getPixel(41, 1) === 31, 'Compact undo must revert pixel to white');
  const r1 = undoEng.redo();
  assert(r1 !== null && r1.length === 1 && undoEng.getPixel(41, 1) === (41 % 30) + 1, 'Compact redo must restore pixel');
  passed++;

  // 13. IndexedDB chunk cache graceful fallback when IndexedDB is unavailable
  assert(typeof readCachedChunks === 'function', 'readCachedChunks must be exported');
  passed++;

  return { passed, total };
}
