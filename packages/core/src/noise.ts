/** Side length (px) of the deterministic procedural noise tile PNG. */
export const NOISE_TILE_SIZE = 64;

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = (c & 1) !== 0 ? (0xedb88320 ^ (c >>> 1)) >>> 0 : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf: Uint8Array, start: number, len: number): number {
  let c = 0xffffffff;
  for (let i = start; i < start + len; i++) {
    c = (CRC_TABLE[(c ^ buf[i]!) & 0xff]! ^ (c >>> 8)) >>> 0;
  }
  return (c ^ 0xffffffff) >>> 0;
}

function adler32(buf: Uint8Array, start: number, len: number): number {
  let a = 1;
  let b = 0;
  const end = start + len;
  for (let i = start; i < end; i++) {
    a = (a + buf[i]!) % 65521;
    b = (b + a) % 65521;
  }
  return (((b << 16) | a) >>> 0);
}

function writeU32BE(buf: Uint8Array, off: number, val: number): void {
  buf[off] = (val >>> 24) & 0xff;
  buf[off + 1] = (val >>> 16) & 0xff;
  buf[off + 2] = (val >>> 8) & 0xff;
  buf[off + 3] = val & 0xff;
}

function encodeBase64(bytes: Uint8Array): string {
  let out = "";
  const n = bytes.length;
  for (let i = 0; i < n; i += 3) {
    const b0 = bytes[i]!;
    const has1 = i + 1 < n;
    const has2 = i + 2 < n;
    const b1 = has1 ? bytes[i + 1]! : 0;
    const b2 = has2 ? bytes[i + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    out +=
      B64[(triple >>> 18) & 63]! +
      B64[(triple >>> 12) & 63]! +
      (has1 ? B64[(triple >>> 6) & 63]! : "=") +
      (has2 ? B64[triple & 63]! : "=");
  }
  return out;
}

const MAX_CACHE = 64;
const cache = new Map<string, string>();

/** Encodes a square `size`×`size` RGBA byte buffer (size <= 64) as an uncompressed PNG data URI. */
export function encodeRgbaPngDataURI(size: number, rgba: Uint8Array): string {
  const stride = 1 + size * 4;
  const rawLen = size * stride;
  const zlibLen = 2 + 5 + rawLen + 4;
  const png = new Uint8Array(8 + 25 + 12 + zlibLen + 12);

  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);

  let p = 8;
  writeU32BE(png, p, 13);
  png.set([0x49, 0x48, 0x44, 0x52], p + 4);
  writeU32BE(png, p + 8, size);
  writeU32BE(png, p + 12, size);
  png[p + 16] = 8;
  png[p + 17] = 6;
  png[p + 18] = 0;
  png[p + 19] = 0;
  png[p + 20] = 0;
  writeU32BE(png, p + 21, crc32(png, p + 4, 17));
  p += 25;

  writeU32BE(png, p, zlibLen);
  png.set([0x49, 0x44, 0x41, 0x54], p + 4);
  const zStart = p + 8;
  png[zStart] = 0x78;
  png[zStart + 1] = 0x01;
  png[zStart + 2] = 0x01;
  png[zStart + 3] = rawLen & 0xff;
  png[zStart + 4] = (rawLen >>> 8) & 0xff;
  const nlen = (~rawLen) & 0xffff;
  png[zStart + 5] = nlen & 0xff;
  png[zStart + 6] = (nlen >>> 8) & 0xff;

  const rawStart = zStart + 7;
  let cur = rawStart;
  const rowBytes = size * 4;
  for (let y = 0; y < size; y++) {
    png[cur++] = 0;
    const off = y * rowBytes;
    png.set(rgba.subarray(off, off + rowBytes), cur);
    cur += rowBytes;
  }
  writeU32BE(png, rawStart + rawLen, adler32(png, rawStart, rawLen));
  writeU32BE(png, zStart + zlibLen, crc32(png, p + 4, 4 + zlibLen));
  p = zStart + zlibLen + 4;

  writeU32BE(png, p, 0);
  png.set([0x49, 0x45, 0x4e, 0x44], p + 4);
  writeU32BE(png, p + 8, 0xae426082);

  return `data:image/png;base64,${encodeBase64(png)}`;
}

/**
 * Generates a deterministic 64×64 RGBA PNG data URI of procedural grain.
 * Produces byte-for-byte identical output with `server/internal/core/noise.go`
 * so browser DOM, HTML/SVG exports, and `paprika-render` render the exact same noise tile.
 */
export function noiseDataURI(amount: number, monochrome: boolean, seed: number, opacity = 1): string {
  const effective = Math.max(0, Math.min(1, amount)) * Math.max(0, Math.min(1, opacity));
  const alpha = Math.round(effective * 255);
  if (alpha <= 0) return "";
  const normSeed = Math.trunc(seed) | 0;
  const key = `${monochrome ? "m" : "c"}:${normSeed}:${alpha}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;

  const size = NOISE_TILE_SIZE;
  const stride = 1 + size * 4;
  const rawLen = size * stride; // 16448 <= 65535 (single stored DEFLATE block)
  const zlibLen = 2 + 5 + rawLen + 4;
  // Total PNG: 8 (sig) + 25 (IHDR) + (12 + zlibLen) (IDAT) + 12 (IEND)
  const png = new Uint8Array(8 + 25 + 12 + zlibLen + 12);

  // Signature
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);

  // IHDR chunk
  let p = 8;
  writeU32BE(png, p, 13);
  png.set([0x49, 0x48, 0x44, 0x52], p + 4); // "IHDR"
  writeU32BE(png, p + 8, size);
  writeU32BE(png, p + 12, size);
  png[p + 16] = 8; // bit depth
  png[p + 17] = 6; // RGBA
  png[p + 18] = 0; // compression
  png[p + 19] = 0; // filter
  png[p + 20] = 0; // interlace
  writeU32BE(png, p + 21, crc32(png, p + 4, 17));
  p += 25;

  // IDAT chunk
  writeU32BE(png, p, zlibLen);
  png.set([0x49, 0x44, 0x41, 0x54], p + 4); // "IDAT"
  const zStart = p + 8;
  png[zStart] = 0x78;
  png[zStart + 1] = 0x01;
  png[zStart + 2] = 0x01; // BFINAL=1, BTYPE=00 (stored)
  png[zStart + 3] = rawLen & 0xff;
  png[zStart + 4] = (rawLen >>> 8) & 0xff;
  const nlen = (~rawLen) & 0xffff;
  png[zStart + 5] = nlen & 0xff;
  png[zStart + 6] = (nlen >>> 8) & 0xff;

  const rawStart = zStart + 7;
  let s = ((normSeed ^ 0x9e3779b9) >>> 0);
  if (s === 0) s = 0x6d2b79f5;
  const nextByte = (): number => {
    s = (s ^ ((s << 13) >>> 0)) >>> 0;
    s = (s ^ (s >>> 17)) >>> 0;
    s = (s ^ ((s << 5) >>> 0)) >>> 0;
    return (s >>> 24) & 0xff;
  };

  let cur = rawStart;
  for (let y = 0; y < size; y++) {
    png[cur++] = 0; // filter type: None
    if (monochrome) {
      for (let x = 0; x < size; x++) {
        const v = nextByte();
        png[cur++] = v;
        png[cur++] = v;
        png[cur++] = v;
        png[cur++] = alpha;
      }
    } else {
      for (let x = 0; x < size; x++) {
        png[cur++] = nextByte();
        png[cur++] = nextByte();
        png[cur++] = nextByte();
        png[cur++] = alpha;
      }
    }
  }
  writeU32BE(png, rawStart + rawLen, adler32(png, rawStart, rawLen));
  writeU32BE(png, zStart + zlibLen, crc32(png, p + 4, 4 + zlibLen));
  p = zStart + zlibLen + 4;

  // IEND chunk
  writeU32BE(png, p, 0);
  png.set([0x49, 0x45, 0x4e, 0x44], p + 4);
  writeU32BE(png, p + 8, 0xae426082);

  const uri = `data:image/png;base64,${encodeBase64(png)}`;
  if (cache.size >= MAX_CACHE) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, uri);
  return uri;
}

function decodeBase64Prefix(b64: string, maxBytes: number): Uint8Array {
  const out = new Uint8Array(maxBytes);
  let oi = 0;
  let buf = 0;
  let bits = 0;
  for (let i = 0; i < b64.length && oi < maxBytes; i++) {
    const ch = b64.charCodeAt(i);
    if (ch === 61) break; // '='
    let v = -1;
    if (ch >= 65 && ch <= 90) v = ch - 65;
    else if (ch >= 97 && ch <= 122) v = ch - 71;
    else if (ch >= 48 && ch <= 57) v = ch + 4;
    else if (ch === 43) v = 62;
    else if (ch === 47) v = 63;
    else continue;
    buf = (buf << 6) | v;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[oi++] = (buf >>> bits) & 0xff;
    }
  }
  return out.subarray(0, oi);
}

/** Reads natural [width, height] from a base64 PNG or GIF data URI (used for SVG tile patterns). */
export function dataUriDimensions(uri: string): [number, number] | null {
  const idx = uri.indexOf(";base64,");
  if (idx < 0 || !uri.startsWith("data:image/")) return null;
  const raw = decodeBase64Prefix(uri.slice(idx + 8), 24);
  // PNG: 8-byte signature + 4-byte IHDR len + "IHDR" + 4B BE width + 4B BE height
  if (raw.length >= 24 && raw[0] === 0x89 && raw[1] === 0x50 && raw[2] === 0x4e && raw[3] === 0x47) {
    const w = ((raw[16]! << 24) | (raw[17]! << 16) | (raw[18]! << 8) | raw[19]!) >>> 0;
    const h = ((raw[20]! << 24) | (raw[21]! << 16) | (raw[22]! << 8) | raw[23]!) >>> 0;
    if (w > 0 && h > 0) return [w, h];
  }
  // GIF: "GIF87a"/"GIF89a" + 2B LE width + 2B LE height
  if (raw.length >= 10 && raw[0] === 0x47 && raw[1] === 0x49 && raw[2] === 0x46) {
    const w = raw[6]! | (raw[7]! << 8);
    const h = raw[8]! | (raw[9]! << 8);
    if (w > 0 && h > 0) return [w, h];
  }
  return null;
}
