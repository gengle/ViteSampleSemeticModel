export type MetaValue = string | number | boolean | string[]
export type Meta = Record<string, MetaValue>

export interface ParsedDoc {
  meta: Meta
  body: string
}

const FENCE = /^---\s*\r?\n([\s\S]*?)\r?\n---\s*(?:\r?\n|$)/

function scalar(raw: string): string | number | boolean {
  const v = raw.trim()
  if (/^(['"]).*\1$/.test(v)) return v.slice(1, -1)
  if (v === 'true') return true
  if (v === 'false') return false
  if (v !== '' && !Number.isNaN(Number(v))) return Number(v)
  return v
}

/** Parses a small YAML subset: `key: value`, `key: [a, b]`, and `- item` lists. */
export function parse(source: string): ParsedDoc {
  const match = FENCE.exec(source)
  if (!match) return { meta: {}, body: source }

  const meta: Meta = {}
  let listKey: string | null = null
  for (const line of match[1]!.split(/\r?\n/)) {
    if (!line.trim() || line.trim().startsWith('#')) continue
    const item = /^\s+-\s+(.*)$/.exec(line) ?? /^-\s+(.*)$/.exec(line)
    if (item && listKey) {
      ;(meta[listKey] as string[]).push(String(scalar(item[1]!)))
      continue
    }
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line)
    if (!kv) continue
    const [, key, value] = kv as unknown as [string, string, string]
    if (value === '') {
      meta[key] = []
      listKey = key
    } else if (value.startsWith('[') && value.endsWith(']')) {
      meta[key] = value
        .slice(1, -1)
        .split(',')
        .map((s) => String(scalar(s)))
        .filter(Boolean)
      listKey = null
    } else {
      meta[key] = scalar(value)
      listKey = null
    }
  }
  return { meta, body: source.slice(match[0].length) }
}

function format(v: MetaValue): string {
  if (Array.isArray(v)) return `[${v.join(', ')}]`
  return String(v)
}

export function stringify({ meta, body }: ParsedDoc): string {
  const lines = Object.entries(meta).map(([k, v]) => `${k}: ${format(v)}`)
  return `---\n${lines.join('\n')}\n---\n\n${body.replace(/^\s+/, '')}`
}
