// Conservative fast path for an already decoded, ordinary JFIF baseline JPEG.
// Reject uncertain orientation or colour rather than guessing how a PDF viewer
// would interpret ICC, Adobe, CMYK, gain maps or unusual component layouts.
function upright(exif: Uint8Array) {
  const v = new DataView(exif.buffer, exif.byteOffset, exif.byteLength);
  const little = v.getUint16(0) === 0x4949;
  if (!little && v.getUint16(0) !== 0x4d4d) return false;
  const u16 = (i: number) => v.getUint16(i, little),
    u32 = (i: number) => v.getUint32(i, little);
  if (u16(2) !== 42) return false;
  const offset = u32(4),
    n = u16(offset);
  if (offset < 8 || offset + 6 + n * 12 > v.byteLength) return false;
  let seen = false;
  for (let j = 0; j < n; j++) {
    const i = offset + 2 + 12 * j,
      tag = u16(i);
    if (tag === 0x8769 || tag === 0xa001) return false; // extra colour/Exif IFD
    if (tag !== 0x112) continue;
    if (seen || u16(i + 2) !== 3 || u32(i + 4) !== 1 || u16(i + 8) !== 1)
      return false;
    seen = true;
  }
  return true;
}
export function cleanJpeg(
  buffer: ArrayBuffer,
  width: number,
  height: number,
): ArrayBuffer | undefined {
  const b = new Uint8Array(buffer),
    view = new DataView(buffer);
  const parts = [b.subarray(0, 2)];
  let jfif = false,
    frame = false,
    quant = false,
    huffman = false,
    exif = false;
  try {
    if (view.getUint16(0) !== 0xffd8) return;
    for (let start = 2; start < b.length; ) {
      if (b[start] !== 255) return;
      const marker = b[start + 1],
        len = view.getUint16(start + 2),
        end = start + 2 + len;
      if (len < 2 || end > b.length) return;
      const payload = b.subarray(start + 4, end);
      const prefix = (s: string) =>
        [...s].every((c, i) => payload[i] === c.charCodeAt(0));
      if (marker === 0xe0) {
        if (prefix("JFIF\0")) {
          if (jfif || payload.length < 14) return;
          jfif = true;
        } else if (!prefix("JFXX\0")) return;
      } else if (marker === 0xe1) {
        if (prefix("Exif\0\0")) {
          if (exif || !upright(payload.subarray(6))) return;
          exif = true;
        } else if (!prefix("http://ns.adobe.com/xap/1.0/\0")) return;
      } else if (marker === 0xfe || marker === 0xed) {
        // Comments and IPTC are discarded, never copied into the output.
      } else {
        if (marker === 0xc0) {
          if (
            frame ||
            len !== 17 ||
            payload[0] !== 8 ||
            view.getUint16(start + 5) !== height ||
            view.getUint16(start + 7) !== width ||
            payload[5] !== 3 ||
            payload[6] !== 1 ||
            payload[9] !== 2 ||
            payload[12] !== 3
          )
            return;
          frame = true;
        } else if (marker === 0xdb) quant = true;
        else if (marker === 0xc4) huffman = true;
        else if (marker === 0xda) {
          if (
            !jfif ||
            !frame ||
            !quant ||
            !huffman ||
            len !== 12 ||
            payload[0] !== 3 ||
            payload[1] !== 1 ||
            payload[3] !== 2 ||
            payload[5] !== 3 ||
            payload[7] ||
            payload[8] !== 63 ||
            payload[9]
          )
            return;
          // One interleaved scan only, no extra markers, nested images or trailing data.
          let pos = end;
          while (pos < b.length - 2) {
            if (b[pos++] === 255 && b[pos++] !== 0) return;
          }
          if (
            pos !== b.length - 2 ||
            pos === end ||
            view.getUint16(pos) !== 0xffd9
          )
            return;
          parts.push(b.subarray(start));
          const result = new Uint8Array(
            parts.reduce((n, p) => n + p.length, 0),
          );
          let off = 0;
          for (const part of parts) {
            result.set(part, off);
            off += part.length;
          }
          return result.buffer;
        } else return;
        parts.push(b.subarray(start, end));
      }
      start = end;
    }
  } catch {
    return;
  }
}
