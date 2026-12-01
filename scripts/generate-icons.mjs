#!/usr/bin/env node
/**
 * Generates the PWA icons in public/icons/ — a script "M&S" monogram in the deep gold of the
 * Seattle ↔ Chennai artwork, on warm sand paper, with a fine double rule and a small heart.
 *
 *   node scripts/generate-icons.mjs
 *
 * OWNER: frontend. Uses `sharp` (ships with Next). Pinyon Script is taken from @fontsource; its WOFF
 * file is unpacked to a temporary TTF because Pango/FreeType can't read WOFF directly.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import sharp from "sharp";

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const outDir = path.join(root, "public/icons");
fs.mkdirSync(outDir, { recursive: true });

const SAND = "#ecdcc6";
const SAND_DEEP = "#e2cbad";
const GOLD = "#8f6526";

/** Minimal WOFF 1.0 → SFNT (TTF/OTF) unpacker. */
function woffToSfnt(buf) {
  const flavor = buf.readUInt32BE(4);
  const numTables = buf.readUInt16BE(12);
  const tables = [];
  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    tables.push({
      tag: buf.readUInt32BE(o),
      offset: buf.readUInt32BE(o + 4),
      compLength: buf.readUInt32BE(o + 8),
      origLength: buf.readUInt32BE(o + 12),
      checksum: buf.readUInt32BE(o + 16),
    });
  }
  let entrySelector = 0;
  let searchRange = 1;
  while (searchRange * 2 <= numTables) {
    searchRange *= 2;
    entrySelector++;
  }
  let offset = 12 + 16 * numTables;
  const blocks = tables.map((t) => {
    const raw = buf.subarray(t.offset, t.offset + t.compLength);
    const data = t.compLength < t.origLength ? zlib.inflateSync(raw) : raw;
    const block = { t, data, offset };
    offset += (data.length + 3) & ~3;
    return block;
  });
  const out = Buffer.alloc(offset);
  out.writeUInt32BE(flavor, 0);
  out.writeUInt16BE(numTables, 4);
  out.writeUInt16BE(searchRange * 16, 6);
  out.writeUInt16BE(entrySelector, 8);
  out.writeUInt16BE(numTables * 16 - searchRange * 16, 10);
  blocks.forEach(({ t, data, offset: off }, i) => {
    const o = 12 + i * 16;
    out.writeUInt32BE(t.tag, o);
    out.writeUInt32BE(t.checksum, o + 4);
    out.writeUInt32BE(off, o + 8);
    out.writeUInt32BE(data.length, o + 12);
    data.copy(out, off);
  });
  return out;
}

const tmpFont = path.join(os.tmpdir(), `pinyon-${process.pid}.ttf`);
fs.writeFileSync(
  tmpFont,
  woffToSfnt(
    fs.readFileSync(
      path.join(root, "node_modules/@fontsource/pinyon-script/files/pinyon-script-latin-400-normal.woff"),
    ),
  ),
);

async function monogram(width, color, weight = 6) {
  const buf = await sharp({
    text: {
      text: `<span foreground="${color}">M&amp;S</span>`,
      font: "Pinyon Script 200",
      fontfile: tmpFont,
      rgba: true,
      dpi: 300,
    },
  })
    .png()
    .toBuffer();
  // Pinyon is a hairline script; thicken the strokes so it survives small sizes. (libvips' "erode"
  // grows the bright alpha mask here.) Then paint a solid colour through the thickened mask.
  const alpha = await sharp(buf).extractChannel("alpha");
  const mask = await (weight > 0 ? alpha.erode(weight) : alpha).toColourspace("b-w").png().toBuffer();
  const { width: w, height: h } = await sharp(buf).metadata();
  const solid = await sharp({ create: { width: w, height: h, channels: 3, background: color } })
    .joinChannel(mask)
    .png()
    .toBuffer();
  return sharp(solid).resize({ width }).png().toBuffer();
}

/** Background art: sand paper with a soft vignette, optional fine double frame and heart rule. */
function backgroundSvg(size, { frame, transparent = false, color = GOLD, rule = true }) {
  const s = size;
  const inset = s * 0.075;
  const r = s * 0.06;
  const heartY = s * 0.735;
  const hw = s * 0.022;
  const ruleW = s * 0.16;
  const sw = Math.max(1, s / 256);
  const heart = `M ${s / 2} ${heartY + hw * 0.9}
    C ${s / 2 - hw * 1.6} ${heartY - hw * 0.1}, ${s / 2 - hw * 0.9} ${heartY - hw * 1.2}, ${s / 2} ${heartY - hw * 0.35}
    C ${s / 2 + hw * 0.9} ${heartY - hw * 1.2}, ${s / 2 + hw * 1.6} ${heartY - hw * 0.1}, ${s / 2} ${heartY + hw * 0.9} Z`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${s}" height="${s}" viewBox="0 0 ${s} ${s}">
  <defs>
    <radialGradient id="g" cx="50%" cy="42%" r="70%">
      <stop offset="0%" stop-color="#f3e6d3"/>
      <stop offset="70%" stop-color="${SAND}"/>
      <stop offset="100%" stop-color="${SAND_DEEP}"/>
    </radialGradient>
  </defs>
  ${transparent ? "" : `<rect width="${s}" height="${s}" fill="url(#g)"/>`}
  ${
    frame
      ? `<rect x="${inset}" y="${inset}" width="${s - 2 * inset}" height="${s - 2 * inset}" rx="${r}" fill="none" stroke="${color}" stroke-width="${sw * 2}" opacity="0.85"/>
         <rect x="${inset + sw * 6}" y="${inset + sw * 6}" width="${s - 2 * inset - sw * 12}" height="${s - 2 * inset - sw * 12}" rx="${r * 0.8}" fill="none" stroke="${color}" stroke-width="${sw}" opacity="0.6"/>`
      : ""
  }
  ${rule ? `<line x1="${s / 2 - hw * 2.2 - ruleW}" y1="${heartY}" x2="${s / 2 - hw * 2.2}" y2="${heartY}" stroke="${color}" stroke-width="${sw * 1.5}"/>
  <line x1="${s / 2 + hw * 2.2}" y1="${heartY}" x2="${s / 2 + hw * 2.2 + ruleW}" y2="${heartY}" stroke="${color}" stroke-width="${sw * 1.5}"/>
  <path d="${heart}" fill="${color}"/>` : ""}
</svg>`;
}

async function icon(
  file,
  size,
  { frame = true, scale = 0.68, transparent = false, color = GOLD, flatten = false, rule = true, weight = 7 } = {},
) {
  const mono = await monogram(Math.round(size * scale), color, weight);
  const meta = await sharp(mono).metadata();
  const top = Math.round(size * (rule ? 0.47 : 0.5) - meta.height / 2);
  let img = sharp(Buffer.from(backgroundSvg(size, { frame, transparent, color, rule }))).composite([
    { input: mono, left: Math.round((size - meta.width) / 2), top },
  ]);
  if (flatten) img = img.flatten({ background: SAND });
  await img.png({ compressionLevel: 9 }).toFile(path.join(outDir, file));
  console.log("wrote", file);
}

await icon("icon-192.png", 192);
await icon("icon-512.png", 512);
// Maskable: full-bleed background, artwork inside the 80% safe zone, no frame (it would be cropped).
await icon("icon-maskable-512.png", 512, { frame: false, scale: 0.56 });
await icon("apple-touch-icon.png", 180, { frame: false, scale: 0.7, flatten: true });
await icon("favicon-32.png", 32, { frame: false, scale: 0.96, rule: false, weight: 22 });
// Android status-bar badge: monochrome white on transparent (only alpha is used).
await icon("badge-72.png", 72, { frame: false, transparent: true, scale: 0.94, color: "#ffffff", rule: false, weight: 18 });

fs.rmSync(tmpFont, { force: true });
