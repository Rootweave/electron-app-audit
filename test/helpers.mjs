import { writeFileSync } from 'node:fs'
// Writes an ASAR archive: files = { 'path/in/archive': string | { unpacked: true } }.
export function writeAsar (file, files) {
  const root = { files: {} }
  const chunks = []
  let offset = 0
  for (const [path, content] of Object.entries(files)) {
    const parts = path.split('/')
    let node = root
    for (const p of parts.slice(0, -1)) { node.files[p] ??= { files: {} }; node = node.files[p] }
    if (typeof content === 'object') { node.files[parts.at(-1)] = { size: 1, unpacked: true }; continue }
    const data = Buffer.from(content)
    node.files[parts.at(-1)] = { size: data.length, offset: String(offset) }
    chunks.push(data)
    offset += data.length
  }
  const json = Buffer.from(JSON.stringify(root))
  const pad = (4 - (json.length % 4)) % 4
  const headerPickle = 8 + json.length + pad // payload size + string length + string (+pad)
  const head = Buffer.alloc(16)
  head.writeUInt32LE(4, 0)
  head.writeUInt32LE(headerPickle, 4)
  head.writeUInt32LE(headerPickle - 4, 8)
  head.writeUInt32LE(json.length, 12)
  writeFileSync(file, Buffer.concat([head, json, Buffer.alloc(pad), ...chunks]))
}

// Writes a small SquashFS 4.0 image (block size 4096, uncompressed metadata, data blocks zstd-compressed when
// `compress`): files = { 'name': Buffer, 'dir/name': Buffer } (one level of folders).
import { zstdCompressSync } from 'node:zlib'
export function writeSquashfs (file, files, compress = true) {
  const BS = 4096
  const data = []
  let dataAt = 96
  const inodes = []
  const dirs = new Map([['', []]])
  for (const p of Object.keys(files)) { const parts = p.split('/'); if (parts.length === 2 && !dirs.has(parts[0])) { dirs.set(parts[0], []); dirs.get('').push({ name: parts[0], dir: parts[0] }) } }
  for (const [p, content] of Object.entries(files)) {
    const sizes = []
    const start = dataAt
    for (let o = 0; o < content.length; o += BS) {
      const chunk = content.subarray(o, o + BS)
      const z = compress && o === 0 ? zstdCompressSync(chunk) : null
      const stored = z !== null && z.length < chunk.length ? z : chunk
      sizes.push(stored === chunk ? (chunk.length | 0x1000000) : stored.length)
      data.push(stored)
      dataAt += stored.length
    }
    const parts = p.split('/')
    dirs.get(parts.length === 2 ? parts[0] : '').push({ name: parts.at(-1), file: { start, size: content.length, sizes } })
  }
  // Inode table: files, then folders (root last); offsets inside one uncompressed metadata block.
  const inodeBuf = []
  let inodeOff = 0
  let number = 1
  const refOf = new Map()
  const addInode = (b) => { const off = inodeOff; inodeBuf.push(b); inodeOff += b.length; return off }
  for (const entries of dirs.values()) for (const e of entries) if (e.file) {
    const b = Buffer.alloc(32 + 4 * e.file.sizes.length)
    b.writeUInt16LE(2, 0); b.writeUInt32LE(number++, 12); b.writeUInt32LE(e.file.start, 16); b.writeUInt32LE(0xffffffff, 20); b.writeUInt32LE(0, 24); b.writeUInt32LE(e.file.size, 28)
    e.file.sizes.forEach((s, i) => b.writeUInt32LE(s, 32 + 4 * i))
    e.off = addInode(b); e.type = 2
  }
  // Directory listings (one metadata block), subfolders first so the root can point at them.
  const dirBuf = []
  let dirOff = 0
  const listing = (entries) => {
    const b = [Buffer.alloc(12)]
    b[0].writeUInt32LE(entries.length - 1, 0); b[0].writeUInt32LE(0, 4); b[0].writeUInt32LE(1, 8)
    for (const e of entries) { const n = Buffer.from(e.name); const h = Buffer.alloc(8); h.writeUInt16LE(e.off, 0); h.writeUInt16LE(e.type, 4); h.writeUInt16LE(n.length - 1, 6); b.push(h, n) }
    const buf = Buffer.concat(b); const off = dirOff; dirBuf.push(buf); dirOff += buf.length; return { off, size: buf.length }
  }
  const dirInode = (l) => { const b = Buffer.alloc(32); b.writeUInt16LE(1, 0); b.writeUInt32LE(number++, 12); b.writeUInt32LE(0, 16); b.writeUInt32LE(2, 20); b.writeUInt16LE(l.size + 3, 24); b.writeUInt16LE(l.off, 26); return addInode(b) }
  for (const [name, entries] of dirs) if (name !== '') { const l = listing(entries); const off = dirInode(l); for (const e of dirs.get('')) if (e.dir === name) { e.off = off; e.type = 1 } }
  const rootOff = dirInode(listing(dirs.get('')))
  const meta = (bufs) => { const b = Buffer.concat(bufs); const h = Buffer.alloc(2); h.writeUInt16LE(0x8000 | b.length, 0); return Buffer.concat([h, b]) }
  const inodeTable = meta(inodeBuf)
  const dirTable = meta(dirBuf)
  const inodeAt = dataAt
  const dirAt = inodeAt + inodeTable.length
  const end = dirAt + dirTable.length
  const sb = Buffer.alloc(96)
  sb.write('hsqs', 0, 'latin1'); sb.writeUInt32LE(number - 1, 4); sb.writeUInt32LE(BS, 12); sb.writeUInt32LE(0, 16); sb.writeUInt16LE(6, 20); sb.writeUInt16LE(12, 22); sb.writeUInt16LE(1, 26); sb.writeUInt16LE(4, 28)
  sb.writeBigUInt64LE(BigInt(rootOff), 32); sb.writeBigUInt64LE(BigInt(end), 40); sb.writeBigUInt64LE(BigInt(end), 48); sb.writeBigUInt64LE(0xffffffffffffffffn, 56)
  sb.writeBigUInt64LE(BigInt(inodeAt), 64); sb.writeBigUInt64LE(BigInt(dirAt), 72); sb.writeBigUInt64LE(BigInt(end), 80); sb.writeBigUInt64LE(0xffffffffffffffffn, 88)
  writeFileSync(file, Buffer.concat([sb, ...data, inodeTable, dirTable]))
}
