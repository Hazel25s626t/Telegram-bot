// Zips extension/ into dist/ for the Chrome Web Store or for sharing. No dependencies.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { crc32, deflateRawSync } from 'node:zlib';

const root = resolve(import.meta.dirname, '..'); const src = join(root, 'extension');
const { version } = JSON.parse(readFileSync(join(src, 'manifest.json')));
const files = readdirSync(src, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name)).sort();
const parts = []; const central = []; let offset = 0;
for (const f of files) {
  const name = Buffer.from(relative(src, f).split('\\').join('/')); const data = readFileSync(f); const packed = deflateRawSync(data, { level: 9 });
  const head = Buffer.alloc(26);                       // fields shared by the local and central headers
  head.writeUInt16LE(20, 0); head.writeUInt16LE(0x0800, 2); head.writeUInt16LE(8, 4); head.writeUInt16LE(0, 6); head.writeUInt16LE(0x5c21, 8);   // fixed date, so builds are repeatable
  head.writeUInt32LE(crc32(data), 10); head.writeUInt32LE(packed.length, 14); head.writeUInt32LE(data.length, 18); head.writeUInt16LE(name.length, 22);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); head.copy(c, 6); c.writeUInt32LE(offset, 42);
  parts.push(Buffer.from('PK\x03\x04', 'latin1'), head, name, packed); central.push(c, name);
  offset += 30 + name.length + packed.length;
}
const dir = Buffer.concat(central); const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(dir.length, 12); end.writeUInt32LE(offset, 16);
mkdirSync(join(root, 'dist'), { recursive: true });
const out = join(root, 'dist', `meta-bm-autoverify-${version}.zip`); const zip = Buffer.concat([...parts, dir, end]);
writeFileSync(out, zip); console.log(`${relative(root, out)}: ${files.length} files, ${(zip.length / 1048576).toFixed(1)} MB`);
