// Binary property lists ("bplist00", Apple): the top-level dictionary's string values only (what Info.plist lookups
// need). Untrusted input: every offset and length is checked; anything else yields null.
const MAX_OBJECTS = 100_000

export function bplistStrings (buf: Buffer): Record<string, string> | null {
  if (buf.length < 40 || buf.toString('latin1', 0, 8) !== 'bplist00') return null
  const t = buf.length - 32
  const offsetSize = buf[t + 6] as number
  const refSize = buf[t + 7] as number
  const numObjects = Number(buf.readBigUInt64BE(t + 8))
  const top = Number(buf.readBigUInt64BE(t + 16))
  const tableAt = Number(buf.readBigUInt64BE(t + 24))
  if (offsetSize < 1 || offsetSize > 8 || refSize < 1 || refSize > 8 || numObjects > MAX_OBJECTS || top >= numObjects || tableAt + numObjects * offsetSize > t) return null
  const uint = (at: number, size: number): number => { let v = 0; for (let i = 0; i < size; i++) v = v * 256 + (buf[at + i] as number); return v }
  const offset = (ref: number): number | null => { if (ref >= numObjects) return null; const o = uint(tableAt + ref * offsetSize, offsetSize); return o < t ? o : null }
  // An object's length: low nibble, or 0xF followed by an int object.
  const lengthAt = (at: number): [number, number] | null => {
    const low = (buf[at] as number) & 0x0f
    if (low !== 0x0f) return [low, at + 1]
    const marker = buf[at + 1] as number
    if ((marker & 0xf0) !== 0x10) return null
    const size = 1 << (marker & 0x0f)
    if (size > 8 || at + 2 + size > t) return null
    return [uint(at + 2, size), at + 2 + size]
  }
  const string = (ref: number): string | null => {
    const at = offset(ref)
    if (at === null) return null
    const type = (buf[at] as number) >> 4
    const l = lengthAt(at)
    if (l === null) return null
    const [n, start] = l
    if (type === 0x5) return start + n <= t ? buf.toString('latin1', start, start + n) : null
    if (type === 0x6) { if (start + 2 * n > t) return null; const b = Buffer.from(buf.subarray(start, start + 2 * n)); b.swap16(); return b.toString('utf16le') }
    return null
  }
  const dictAt = offset(top)
  if (dictAt === null || (buf[dictAt] as number) >> 4 !== 0xd) return null
  const l = lengthAt(dictAt)
  if (l === null) return null
  const [count, start] = l
  if (start + 2 * count * refSize > t) return null
  const out: Record<string, string> = {}
  for (let i = 0; i < count; i++) {
    const key = string(uint(start + i * refSize, refSize))
    const value = string(uint(start + (count + i) * refSize, refSize))
    if (key !== null && value !== null) out[key] = value
  }
  return out
}
