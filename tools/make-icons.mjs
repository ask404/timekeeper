// Draws the app icons with plain math, so no image editor or library is needed.
// Run with: npm run icons

import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../icons/', import.meta.url));

// All measurements are fractions of the icon's width, measured from its center.
const BACKGROUND = [0x19, 0x19, 0x19];
const HAND_COLOR = [0xef, 0xef, 0xef];
const RING_RADIUS = 0.3;
const RING_WIDTH = 0.09;
const HAND_WIDTH = 0.045;
// Four arcs, in degrees clockwise from 12 o'clock.
const ARCS = [
  { from: 13, to: 77, color: [0x33, 0x8c, 0xed] },
  { from: 103, to: 167, color: [0xe7, 0x66, 0x24] },
  { from: 193, to: 257, color: [0x00, 0xa8, 0x88] },
  { from: 283, to: 347, color: [0xd2, 0x8e, 0x05] },
];
const HANDS = [
  { angle: 0, length: 0.19 },
  { angle: 120, length: 0.13 },
];

const rad = (deg) => (deg * Math.PI) / 180;
const onCircle = (deg, r) => [r * Math.sin(rad(deg)), -r * Math.cos(rad(deg))];

function distanceToSegment(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax;
  const dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy)));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function distanceToArc(px, py, arc) {
  const angle = (Math.atan2(px, -py) * 180) / Math.PI;
  const deg = (angle + 360) % 360;
  if (deg >= arc.from && deg <= arc.to) return Math.abs(Math.hypot(px, py) - RING_RADIUS);
  const [ax, ay] = onCircle(arc.from, RING_RADIUS);
  const [bx, by] = onCircle(arc.to, RING_RADIUS);
  return Math.min(Math.hypot(px - ax, py - ay), Math.hypot(px - bx, py - by));
}

function colorAt(px, py) {
  for (const hand of HANDS) {
    if (distanceToSegment(px, py, [0, 0], onCircle(hand.angle, hand.length)) <= HAND_WIDTH / 2) return HAND_COLOR;
  }
  for (const arc of ARCS) {
    if (distanceToArc(px, py, arc) <= RING_WIDTH / 2) return arc.color;
  }
  return BACKGROUND;
}

function draw(size) {
  const samples = 4; // 4 x 4 samples per pixel for smooth edges
  const pixels = Buffer.alloc(size * size * 3);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sum = [0, 0, 0];
      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const c = colorAt((x + (sx + 0.5) / samples) / size - 0.5, (y + (sy + 0.5) / samples) / size - 0.5);
          sum[0] += c[0];
          sum[1] += c[1];
          sum[2] += c[2];
        }
      }
      const i = (y * size + x) * 3;
      for (let k = 0; k < 3; k++) pixels[i + k] = Math.round(sum[k] / (samples * samples));
    }
  }
  return pixels;
}

// ---------- Minimal PNG writer ----------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buffer) {
  let c = 0xffffffff;
  for (const byte of buffer) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}

function png(size, pixels) {
  const header = Buffer.alloc(13);
  header.writeUInt32BE(size, 0);
  header.writeUInt32BE(size, 4);
  header.set([8, 2, 0, 0, 0], 8); // 8 bits per channel, RGB, no interlacing
  const rowLength = size * 3 + 1;
  const raw = Buffer.alloc(rowLength * size); // each row starts with a 0 "no filter" byte
  for (let y = 0; y < size; y++) pixels.copy(raw, y * rowLength + 1, y * size * 3, (y + 1) * size * 3);
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync(OUT, { recursive: true });
for (const [name, size] of [
  ['icon-192.png', 192],
  ['icon-512.png', 512],
  ['apple-touch-icon.png', 180],
]) {
  writeFileSync(OUT + name, png(size, draw(size)));
  console.log(`wrote icons/${name}`);
}
