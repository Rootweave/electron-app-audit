// SquashFS 4.0 images, read in place (AppImages: an ELF runtime followed by the image). Read-only: directories, regular
// files (blocks and fragments), gzip and zstd compression. Untrusted input: offsets and sizes are checked; anything
// unsupported throws.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'
import { inflateSync } from 'node:zlib'
import * as zlib from 'node:zlib'

export interface SquashEntry { path: string, type: 'dir' | 'file' | 'other', size: number, inode: Inode }
interface Inode { type: number, blocksStart?: number, fragment?: number, fragOffset?: number, fileSize?: number, /** Where the block size list is (read when the file is read) and how many blocks. */ blockList?: { block: number, offset: number, count: number }, dirBlock?: number, dirOffset?: number, dirSize?: number }

const META = 8192

export class SquashFS {
  private readonly fd: number
  readonly base: number
  private readonly sb: { inodes: number, blockSize: number, compression: number, root: bigint, bytesUsed: number, inodeTable: number, dirTable: number, fragTable: number, fragments: number }
  private readonly metaCache = new Map<number, { data: Buffer, next: number }>()

  /** `offset`: where the image starts in the file (AppImages: the end of the ELF runtime; see appImageOffset). */
  constructor (file: string, offset = 0) {
    this.fd = openSync(file, 'r')
    this.base = offset
    let sb: Buffer
    try { sb = this.read(0, 96) } catch (e) { closeSync(this.fd); throw e }
    if (sb.toString('latin1', 0, 4) !== 'hsqs') { closeSync(this.fd); throw new Error('not a squashfs image') }
    const major = sb.readUInt16LE(28)
    const compression = sb.readUInt16LE(20)
    if (major !== 4) { closeSync(this.fd); throw new Error(`squashfs ${major}.x is not supported`) }
    if (compression !== 1 && compression !== 6) { closeSync(this.fd); throw new Error(`squashfs compression ${compression} is not supported (gzip and zstd are)`) }
    this.sb = {
      inodes: sb.readUInt32LE(4), blockSize: sb.readUInt32LE(12), compression, root: sb.readBigUInt64LE(32),
      bytesUsed: Number(sb.readBigUInt64LE(40)), inodeTable: Number(sb.readBigUInt64LE(64)), dirTable: Number(sb.readBigUInt64LE(72)),
      fragTable: Number(sb.readBigUInt64LE(80)), fragments: sb.readUInt32LE(16)
    }
    if (this.sb.blockSize > 1024 * 1024 || this.sb.blockSize < 4096) { closeSync(this.fd); throw new Error('squashfs block size out of range') }
  }

  close (): void { closeSync(this.fd) }

  private read (at: number, length: number): Buffer {
    const size = fstatSync(this.fd).size
    if (at < 0 || length < 0 || this.base + at + length > size) throw new Error('squashfs: read past the end')
    const b = Buffer.alloc(length)
    readSync(this.fd, b, 0, length, this.base + at)
    return b
  }

  private decompress (data: Buffer, max: number): Buffer {
    const out = this.sb.compression === 1 ? inflateSync(data, { maxOutputLength: max }) : (zlib as unknown as { zstdDecompressSync: (b: Buffer, o: object) => Buffer }).zstdDecompressSync(data, { maxOutputLength: max })
    if (out.length > max) throw new Error('squashfs: block larger than expected')
    return out
  }

  /** A metadata block at `at` (relative to the image): its data and where the next one starts. */
  private meta (at: number): { data: Buffer, next: number } {
    const hit = this.metaCache.get(at)
    if (hit !== undefined) return hit
    const header = this.read(at, 2).readUInt16LE(0)
    const size = header & 0x7fff
    if (size === 0 || size > META) throw new Error('squashfs: bad metadata block')
    const raw = this.read(at + 2, size)
    const data = (header & 0x8000) !== 0 ? raw : this.decompress(raw, META)
    const block = { data, next: at + 2 + size }
    if (this.metaCache.size > 4096) this.metaCache.clear()
    this.metaCache.set(at, block)
    return block
  }

  /** `length` bytes of metadata starting at block `start` + `offset` (may span blocks). */
  private metaBytes (start: number, offset: number, length: number): Buffer {
    const parts: Buffer[] = []
    let at = start
    let off = offset
    let need = length
    for (let guard = 0; need > 0 && guard < 100000; guard++) {
      const b = this.meta(at)
      const take = Math.min(need, b.data.length - off)
      if (take <= 0) { off -= b.data.length; at = b.next; continue }
      parts.push(b.data.subarray(off, off + take))
      need -= take
      off = 0
      at = b.next
    }
    if (need > 0) throw new Error('squashfs: metadata too short')
    return Buffer.concat(parts)
  }

  private readonly inodeCache = new Map<bigint, Inode>()
  private inode (ref: bigint): Inode {
    const hit = this.inodeCache.get(ref)
    if (hit !== undefined) return hit
    const n = this.parseInode(ref)
    if (this.inodeCache.size > 100000) this.inodeCache.clear()
    this.inodeCache.set(ref, n)
    return n
  }

  private parseInode (ref: bigint): Inode {
    const block = this.sb.inodeTable + Number(ref >> 16n)
    const offset = Number(ref & 0xffffn)
    const head = this.metaBytes(block, offset, 16)
    const type = head.readUInt16LE(0)
    const bs = this.sb.blockSize
    if (type === 1) { const d = this.metaBytes(block, offset, 32); return { type, dirBlock: d.readUInt32LE(16), dirSize: d.readUInt16LE(24), dirOffset: d.readUInt16LE(26) } }
    if (type === 8) { const d = this.metaBytes(block, offset, 40); return { type, dirSize: d.readUInt32LE(20), dirBlock: d.readUInt32LE(24), dirOffset: d.readUInt16LE(34) } }
    if (type === 2 || type === 9) {
      const fixed = type === 2 ? 32 : 56
      const d = this.metaBytes(block, offset, fixed)
      const blocksStart = type === 2 ? d.readUInt32LE(16) : Number(d.readBigUInt64LE(16))
      const fileSize = type === 2 ? d.readUInt32LE(28) : Number(d.readBigUInt64LE(24))
      const fragment = type === 2 ? d.readUInt32LE(20) : d.readUInt32LE(44)
      const fragOffset = type === 2 ? d.readUInt32LE(24) : d.readUInt32LE(48)
      const hasFrag = fragment !== 0xffffffff
      const n = hasFrag ? Math.floor(fileSize / bs) : Math.ceil(fileSize / bs)
      if (n > 4 * 1024 * 1024) throw new Error('squashfs: file too large')
      // Not more blocks than the image could hold.
      if (n * 1 > this.sb.bytesUsed) throw new Error('squashfs: file larger than the image')
      return { type, blocksStart, fileSize, fragment, fragOffset, blockList: { block, offset: offset + fixed, count: n } }
    }
    return { type }
  }

  /** Every entry below the root (depth-first; at most `limit` entries). */
  list (limit = 200000): SquashEntry[] {
    const out: SquashEntry[] = []
    const walk = (dir: Inode, prefix: string, depth: number): void => {
      if (depth > 64 || dir.dirBlock === undefined || dir.dirSize === undefined || dir.dirOffset === undefined) return
      // The listing's size includes 3 bytes ("." and ".." are not stored).
      const data = this.metaBytes(this.sb.dirTable + dir.dirBlock, dir.dirOffset, Math.max(0, dir.dirSize - 3))
      let p = 0
      while (p + 12 <= data.length && out.length < limit) {
        const count = data.readUInt32LE(p) + 1
        const start = data.readUInt32LE(p + 4)
        p += 12
        for (let i = 0; i < count && p + 8 <= data.length; i++) {
          const offset = data.readUInt16LE(p)
          const type = data.readUInt16LE(p + 4)
          const nameSize = data.readUInt16LE(p + 6) + 1
          const name = data.toString('utf8', p + 8, p + 8 + nameSize)
          p += 8 + nameSize
          if (name === '.' || name === '..' || name.includes('/')) continue
          const path = prefix === '' ? name : `${prefix}/${name}`
          const inode = this.inode((BigInt(start) << 16n) | BigInt(offset))
          const kind = type === 1 || type === 8 ? 'dir' : type === 2 || type === 9 ? 'file' : 'other'
          out.push({ path, type: kind, size: inode.fileSize ?? 0, inode })
          if (kind === 'dir') walk(inode, path, depth + 1)
        }
      }
    }
    walk(this.inode(this.sb.root), '', 0)
    return out
  }

  private fragment (index: number): { start: number, size: number } {
    if (index >= this.sb.fragments) throw new Error('squashfs: bad fragment')
    const ptr = Number(this.read(this.sb.fragTable + Math.floor(index / 512) * 8, 8).readBigUInt64LE(0))
    const e = this.metaBytes(ptr, (index % 512) * 16, 16)
    return { start: Number(e.readBigUInt64LE(0)), size: e.readUInt32LE(8) }
  }

  /** `length` bytes of a regular file from `offset` (decompressing only the blocks that hold them). */
  readFile (entry: SquashEntry, offset = 0, length = entry.size): Buffer {
    const n = entry.inode
    if (n.fileSize === undefined || n.blockList === undefined || n.blocksStart === undefined) throw new Error('squashfs: not a regular file')
    const end = Math.min(n.fileSize, offset + length)
    if (offset >= end) return Buffer.alloc(0)
    const bs = this.sb.blockSize
    const parts: Buffer[] = []
    let at = n.blocksStart
    // The block sizes up to the last block needed (blocks before it give the positions).
    const needed = Math.min(n.blockList.count, Math.ceil(end / bs))
    const sizes = this.metaBytes(n.blockList.block, n.blockList.offset, needed * 4)
    for (let i = 0; i < needed; i++) {
      const word = sizes.readUInt32LE(i * 4)
      const size = word & 0xffffff
      const blockStart = i * bs
      const expected = Math.min(bs, n.fileSize - blockStart)
      if (size > bs) throw new Error('squashfs: data block larger than the block size')
      if (blockStart + bs > offset && blockStart < end) {
        // Size 0: a sparse block of zeros.
        const data = size === 0 ? Buffer.alloc(expected) : (word & 0x1000000) !== 0 ? this.read(at, size) : this.decompress(this.read(at, size), bs)
        if (data.length < expected) throw new Error('squashfs: data block shorter than expected')
        parts.push(data.subarray(Math.max(0, offset - blockStart), Math.min(expected, end - blockStart)))
      }
      at += size
    }
    const tailStart = n.blockList.count * bs
    if (n.fragment !== undefined && n.fragment !== 0xffffffff && end > tailStart) {
      const f = this.fragment(n.fragment)
      const size = f.size & 0xffffff
      const block = (f.size & 0x1000000) !== 0 ? this.read(f.start, size) : this.decompress(this.read(f.start, size), bs)
      const fo = n.fragOffset ?? 0
      if (fo + (n.fileSize - tailStart) > block.length) throw new Error('squashfs: fragment shorter than the file tail')
      parts.push(block.subarray(fo + Math.max(0, offset - tailStart), fo + (end - tailStart)))
    }
    return Buffer.concat(parts)
  }
}

/** Where the squashfs image starts in an AppImage (type 2: the end of the ELF runtime); null if it is none. */
export function appImageOffset (file: string): number | null {
  const fd = openSync(file, 'r')
  try {
    const h = Buffer.alloc(64)
    if (readSync(fd, h, 0, 64, 0) !== 64 || h.toString('latin1', 0, 4) !== '\x7fELF') return null
    const is64 = h[4] === 2
    const shoff = is64 ? Number(h.readBigUInt64LE(0x28)) : h.readUInt32LE(0x20)
    const entsize = is64 ? h.readUInt16LE(0x3a) : h.readUInt16LE(0x2e)
    const num = is64 ? h.readUInt16LE(0x3c) : h.readUInt16LE(0x30)
    const off = shoff + entsize * num
    const m = Buffer.alloc(4)
    if (readSync(fd, m, 0, 4, off) !== 4 || m.toString('latin1') !== 'hsqs') return null
    return off
  } finally { closeSync(fd) }
}
