// A small sRGB colour profile, built here so the project ships no third-party profile file.
// PDF/A needs it to say which RGB the colours in the file mean (output intent).
// Layout: ICC version 2.1 display profile with the sRGB primaries (adapted to D50) and a 2.2 gamma curve.

const fixed = (value: number) => Math.round(value * 65536);

function xyz(x: number, y: number, z: number): Buffer {
  const tag = Buffer.alloc(20);
  tag.write("XYZ ", 0, "ascii");
  tag.writeInt32BE(fixed(x), 8);
  tag.writeInt32BE(fixed(y), 12);
  tag.writeInt32BE(fixed(z), 16);
  return tag;
}

function description(text: string): Buffer {
  const tag = Buffer.alloc(90 + text.length + 1);
  tag.write("desc", 0, "ascii");
  tag.writeUInt32BE(text.length + 1, 8);
  tag.write(text, 12, "ascii");
  return tag;
}

function plainText(text: string): Buffer {
  const tag = Buffer.alloc(8 + text.length + 1);
  tag.write("text", 0, "ascii");
  tag.write(text, 8, "ascii");
  return tag;
}

function gamma(value: number): Buffer {
  const tag = Buffer.alloc(14);
  tag.write("curv", 0, "ascii");
  tag.writeUInt32BE(1, 8);
  tag.writeUInt16BE(Math.round(value * 256), 12);
  return tag;
}

let cached: Buffer | undefined;

export function srgbProfile(): Buffer {
  if (cached) return cached;
  const curve = gamma(2.2);
  const tags: [string, Buffer][] = [
    ["desc", description("sRGB IEC61966-2.1")],
    ["cprt", plainText("No copyright, use freely")],
    ["wtpt", xyz(0.9642, 1, 0.8249)],
    ["rXYZ", xyz(0.4361, 0.2225, 0.0139)],
    ["gXYZ", xyz(0.3851, 0.7169, 0.0971)],
    ["bXYZ", xyz(0.1431, 0.0606, 0.7141)],
    ["rTRC", curve],
    ["gTRC", curve],
    ["bTRC", curve],
  ];
  const table = Buffer.alloc(4 + tags.length * 12);
  table.writeUInt32BE(tags.length, 0);
  const bodies: Buffer[] = [];
  let offset = 128 + table.length;
  const placed = new Map<Buffer, number>();
  tags.forEach(([name, data], index) => {
    let at = placed.get(data);
    if (at == null) {
      at = offset;
      placed.set(data, at);
      const padded = Buffer.alloc(Math.ceil(data.length / 4) * 4);
      data.copy(padded);
      bodies.push(padded);
      offset += padded.length;
    }
    table.write(name, 4 + index * 12, "ascii");
    table.writeUInt32BE(at, 8 + index * 12);
    table.writeUInt32BE(data.length, 12 + index * 12);
  });
  const header = Buffer.alloc(128);
  header.writeUInt32BE(offset, 0);
  header.writeUInt32BE(0x02100000, 8);
  header.write("mntr", 12, "ascii");
  header.write("RGB ", 16, "ascii");
  header.write("XYZ ", 20, "ascii");
  [2026, 1, 1, 0, 0, 0].forEach((part, index) => header.writeUInt16BE(part, 24 + index * 2));
  header.write("acsp", 36, "ascii");
  header.writeInt32BE(fixed(0.9642), 68);
  header.writeInt32BE(fixed(1), 72);
  header.writeInt32BE(fixed(0.8249), 76);
  cached = Buffer.concat([header, table, ...bodies]);
  return cached;
}
