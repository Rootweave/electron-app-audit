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
