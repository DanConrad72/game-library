// Reader/writer for Steam's binary KeyValues format, used by shortcuts.vdf
// (the file that holds "non-Steam games"). Entry order and value types are
// preserved so existing shortcuts survive a round trip unchanged.

export type BinNode =
  | { type: 'map'; entries: [string, BinNode][] }
  | { type: 'str'; value: string }
  | { type: 'int'; value: number }
  | { type: 'float'; value: number }
  | { type: 'u64'; value: bigint }

const T_MAP = 0x00
const T_STR = 0x01
const T_INT = 0x02
const T_FLOAT = 0x03
const T_U64 = 0x07
const T_END = 0x08

export function readBinVdf(buf: Buffer): BinNode {
  let pos = 0

  function readCString(): string {
    const end = buf.indexOf(0, pos)
    if (end < 0) throw new Error('Corrupt binary VDF: unterminated string')
    const s = buf.toString('utf8', pos, end)
    pos = end + 1
    return s
  }

  function readMap(): BinNode {
    const entries: [string, BinNode][] = []
    while (pos < buf.length) {
      const type = buf[pos++]
      if (type === T_END) break
      const key = readCString()
      switch (type) {
        case T_MAP:
          entries.push([key, readMap()])
          break
        case T_STR:
          entries.push([key, { type: 'str', value: readCString() }])
          break
        case T_INT:
          entries.push([key, { type: 'int', value: buf.readInt32LE(pos) }])
          pos += 4
          break
        case T_FLOAT:
          entries.push([key, { type: 'float', value: buf.readFloatLE(pos) }])
          pos += 4
          break
        case T_U64:
          entries.push([key, { type: 'u64', value: buf.readBigUInt64LE(pos) }])
          pos += 8
          break
        default:
          throw new Error(`Corrupt binary VDF: unknown type 0x${type.toString(16)}`)
      }
    }
    return { type: 'map', entries }
  }

  return readMap()
}

export function writeBinVdf(root: BinNode): Buffer {
  const parts: Buffer[] = []
  const cstr = (s: string): Buffer => Buffer.concat([Buffer.from(s, 'utf8'), Buffer.from([0])])

  function writeMap(node: BinNode): void {
    if (node.type !== 'map') throw new Error('writeMap expects a map')
    for (const [key, child] of node.entries) {
      switch (child.type) {
        case 'map':
          parts.push(Buffer.from([T_MAP]), cstr(key))
          writeMap(child)
          break
        case 'str':
          parts.push(Buffer.from([T_STR]), cstr(key), cstr(child.value))
          break
        case 'int': {
          const b = Buffer.alloc(4)
          b.writeInt32LE(child.value | 0)
          parts.push(Buffer.from([T_INT]), cstr(key), b)
          break
        }
        case 'float': {
          const b = Buffer.alloc(4)
          b.writeFloatLE(child.value)
          parts.push(Buffer.from([T_FLOAT]), cstr(key), b)
          break
        }
        case 'u64': {
          const b = Buffer.alloc(8)
          b.writeBigUInt64LE(child.value)
          parts.push(Buffer.from([T_U64]), cstr(key), b)
          break
        }
      }
    }
    parts.push(Buffer.from([T_END]))
  }

  writeMap(root)
  return Buffer.concat(parts)
}

export function mapGet(node: BinNode | undefined, key: string): BinNode | undefined {
  if (!node || node.type !== 'map') return undefined
  const lower = key.toLowerCase()
  return node.entries.find(([k]) => k.toLowerCase() === lower)?.[1]
}

export const str = (value: string): BinNode => ({ type: 'str', value })
export const int = (value: number): BinNode => ({ type: 'int', value })
export const map = (entries: [string, BinNode][]): BinNode => ({ type: 'map', entries })
