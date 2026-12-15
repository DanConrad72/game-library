// Parser for Valve's text KeyValues format (.vdf / .acf files).

export type VdfObject = { [key: string]: string | VdfObject }

export function parseVdf(text: string): VdfObject {
  let i = 0
  const n = text.length

  function skipWs(): void {
    while (i < n) {
      const c = text[i]
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '﻿') {
        i++
      } else if (c === '/' && text[i + 1] === '/') {
        while (i < n && text[i] !== '\n') i++
      } else {
        break
      }
    }
  }

  function readToken(): string | null {
    skipWs()
    if (i >= n) return null
    const c = text[i]
    if (c === '{' || c === '}') {
      i++
      return c
    }
    if (c === '"') {
      i++
      let out = ''
      while (i < n && text[i] !== '"') {
        if (text[i] === '\\' && i + 1 < n) {
          const e = text[i + 1]
          out += e === 'n' ? '\n' : e === 't' ? '\t' : e
          i += 2
        } else {
          out += text[i++]
        }
      }
      i++ // closing quote
      return '\u0000' + out // marker: quoted string
    }
    let out = ''
    while (i < n && !/[\s{}"]/.test(text[i])) out += text[i++]
    return '\u0000' + out
  }

  function readObject(): VdfObject {
    const obj: VdfObject = {}
    for (;;) {
      const keyTok = readToken()
      if (keyTok === null || keyTok === '}') return obj
      if (keyTok === '{') continue // malformed, be lenient
      const key = keyTok.slice(1)
      const valTok = readToken()
      if (valTok === null) return obj
      if (valTok === '{') {
        obj[key] = readObject()
      } else if (valTok === '}') {
        return obj
      } else {
        obj[key] = valTok.slice(1)
      }
    }
  }

  return readObject()
}

/** Case-insensitive child lookup (Valve files are inconsistent about key casing). */
export function getCI(obj: unknown, ...path: string[]): unknown {
  let cur: unknown = obj
  for (const key of path) {
    if (!cur || typeof cur !== 'object') return undefined
    const lower = key.toLowerCase()
    const found = Object.keys(cur as object).find((k) => k.toLowerCase() === lower)
    if (found === undefined) return undefined
    cur = (cur as Record<string, unknown>)[found]
  }
  return cur
}

export function getStr(obj: unknown, ...path: string[]): string | undefined {
  const v = getCI(obj, ...path)
  return typeof v === 'string' ? v : undefined
}
