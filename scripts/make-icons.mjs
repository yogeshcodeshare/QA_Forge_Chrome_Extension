// Generates simple brand icons (rounded purple square with a white check) without any image library.
import { deflateSync } from 'zlib';
import { writeFileSync, mkdirSync } from 'fs';

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([len, td, c]); };

function icon(size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  const r = size * 0.22;
  const inRounded = (x, y) => { const cx = Math.min(Math.max(x, r), size - r), cy = Math.min(Math.max(y, r), size - r); return (x - cx) ** 2 + (y - cy) ** 2 <= r * r; };
  // check mark polyline in unit coords
  const pts = [[0.27, 0.53], [0.44, 0.69], [0.74, 0.34]];
  const w = Math.max(1.2, size * 0.11);
  const distSeg = (px, py, [ax, ay], [bx, by]) => { ax *= size; ay *= size; bx *= size; by *= size; const dx = bx - ax, dy = by - ay; const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy))); return Math.hypot(px - ax - t * dx, py - ay - t * dy); };
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const o = y * (size * 4 + 1) + 1 + x * 4;
      const px = x + 0.5, py = y + 0.5;
      if (!inRounded(px, py)) { raw.writeUInt32BE(0, o); continue; }
      const d = Math.min(distSeg(px, py, pts[0], pts[1]), distSeg(px, py, pts[1], pts[2]));
      const white = d <= w / 2;
      raw[o] = white ? 255 : 0x5b; raw[o + 1] = white ? 255 : 0x4b; raw[o + 2] = white ? 255 : 0xdb; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
mkdirSync('public/icons', { recursive: true });
for (const s of [16, 48, 128]) writeFileSync(`public/icons/icon${s}.png`, icon(s));
console.log('icons written');
