// Deterministic CLI twin of .claude/skills/add-model (no AI). Run: bun scripts/add-model.ts --help
import { parseArgs } from 'node:util'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { parse } from '../src/lib/frontmatter.ts'

const MODELS = fileURLToPath(new URL('../src/content/models/', import.meta.url))
const SEMVER = /^\d+\.\d+\.\d+$/
const USAGE = `Usage:
  add-model create <title...> [--type T] [--owner O] [--tags a,b] [--purpose "..."] [--dry-run]
  add-model update <id|title> [changes] [--dry-run]
  add-model update --where key=value [changes] [--dry-run]     (bulk)

Changes: --bump major|minor|patch | --version x.y.z
         --add-tag T (repeatable) | --remove-tag T (repeatable)
         --owner O | --clear-owner | --status S | --type T

Exit: 0 ok, 1 bad input/ambiguous/not found, 2 nothing changed.`

function fail(msg: string, code = 1): never {
  console.error(msg)
  process.exit(code)
}

const kebab = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
const ids = () => readdirSync(MODELS).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3))
const file = (id: string) => `${MODELS}${id}.md`
const read = (id: string) => readFileSync(file(id), 'utf8')

function val(name: string, v: string): string {
  const s = v.trim()
  if (!s || /[\r\n]/.test(s) || s.startsWith('[')) fail(`--${name}: invalid value "${v}"`)
  return s
}

function tag(t: string): string {
  const s = val('tag', t)
  if (s.includes(',')) fail(`tag "${t}": commas are not allowed`)
  return s
}

function resolve(arg: string): string {
  const all = ids()
  if (all.includes(arg)) return arg
  const hits = all.filter((id) => String(parse(read(id)).meta.title ?? '').toLowerCase() === arg.toLowerCase())
  if (hits.length === 1) return hits[0]!
  if (hits.length > 1) fail(`"${arg}" is ambiguous: ${hits.join(', ')}`)
  if (all.includes(kebab(arg))) return kebab(arg)
  return fail(`no model matches "${arg}". Known: ${all.join(', ')}`)
}

function vocab(key: string): Set<string> {
  const out = new Set<string>()
  for (const id of ids()) {
    const v = parse(read(id)).meta[key]
    for (const x of Array.isArray(v) ? v : v === undefined ? [] : [String(v)]) out.add(x)
  }
  return out
}

// --- line-based frontmatter editing: touches only the lines asked for ---

interface Doc {
  eol: string
  lines: string[]
  end: number // index of closing fence
}

function open(text: string): Doc | null {
  const eol = text.includes('\r\n') ? '\r\n' : '\n'
  const lines = text.split(eol)
  if (lines[0]?.trimEnd() !== '---') return null
  const end = lines.findIndex((l, i) => i > 0 && l.trimEnd() === '---')
  return end < 0 ? null : { eol, lines, end }
}

function range(d: Doc, key: string): [number, number] | null {
  const re = new RegExp(`^${key}:(\\s|$)`)
  const s = d.lines.findIndex((l, i) => i > 0 && i < d.end && re.test(l))
  if (s < 0) return null
  let e = s + 1
  while (e < d.end && /^\s*-\s/.test(d.lines[e]!)) e++
  return [s, e]
}

function put(d: Doc, key: string, vals: string[], after?: string) {
  const r = range(d, key)
  const a = after ? range(d, after) : null
  const [from, n] = r ? [r[0], r[1] - r[0]] : [a ? a[1] : d.end, 0]
  d.lines.splice(from, n, ...vals)
  d.end += vals.length - n
}

function drop(d: Doc, key: string) {
  const r = range(d, key)
  if (!r) return
  d.lines.splice(r[0], r[1] - r[0])
  d.end -= r[1] - r[0]
}

const raw = (d: Doc, key: string) => {
  const r = range(d, key)
  return r ? d.lines[r[0]]!.slice(key.length + 1).trim() : undefined
}

interface Opts {
  bump?: string
  version?: string
  type?: string
  status?: string
  owner?: string
  clearOwner: boolean
  add: string[]
  remove: string[]
}

function edit(id: string, o: Opts) {
  const d = open(read(id)) ?? fail(`${id}: no frontmatter`)
  const report: string[] = []
  const skipped: string[] = []
  const note = (k: string, a: string | undefined, b: string | undefined) =>
    report.push(`${k}: ${a ?? '(none)'} → ${b ?? '(none)'}`)

  if (o.bump || o.version) {
    const cur = raw(d, 'version')
    let next = o.version
    if (!next) {
      if (!SEMVER.test(cur ?? '')) fail(`${id}: version "${cur ?? ''}" is not x.y.z; pass --version`)
      const [ma, mi, pa] = cur!.split('.').map(Number) as [number, number, number]
      next = o.bump === 'major' ? `${ma + 1}.0.0` : o.bump === 'minor' ? `${ma}.${mi + 1}.0` : `${ma}.${mi}.${pa + 1}`
    }
    put(d, 'version', [`version: ${next}`], 'status')
    note('version', cur, next)
  }
  if (o.type) {
    const b = raw(d, 'type')
    put(d, 'type', [`type: ${o.type}`], 'title')
    if (b !== o.type) note('type', b, o.type)
  }
  if (o.status) {
    const b = raw(d, 'status')
    put(d, 'status', [`status: ${o.status}`], 'type')
    if (b !== o.status) note('status', b, o.status)
  }
  if (o.owner) {
    const b = raw(d, 'owner')
    put(d, 'owner', [`owner: ${o.owner}`], 'version')
    if (b !== o.owner) note('owner', b, o.owner)
  } else if (o.clearOwner) {
    const b = raw(d, 'owner')
    if (b === undefined) skipped.push('owner already unset')
    else {
      drop(d, 'owner')
      note('owner', b, undefined)
    }
  }
  if (o.add.length || o.remove.length) {
    const r = range(d, 'tags')
    let cur: string[] = []
    if (r) {
      const t = parse(`---\n${d.lines.slice(r[0], r[1]).join('\n')}\n---\n`).meta.tags
      if (!Array.isArray(t)) fail(`${id}: tags is not a list`)
      cur = t
    }
    const block = !!r && r[1] - r[0] > 1 && /^tags:\s*$/.test(d.lines[r[0]]!)
    const indent = block ? /^\s*/.exec(d.lines[r![0] + 1]!)![0] : ''
    const next = [...cur]
    for (const t of o.add) {
      if (next.includes(t)) skipped.push(`tag "${t}" already present`)
      else next.push(t)
    }
    for (const t of o.remove) {
      const i = next.indexOf(t)
      if (i < 0) skipped.push(`tag "${t}" not present`)
      else next.splice(i, 1)
    }
    if (next.join('\0') !== cur.join('\0')) {
      put(d, 'tags', block && next.length ? ['tags:', ...next.map((t) => `${indent}- ${t}`)] : [`tags: [${next.join(', ')}]`])
      note('tags', `[${cur.join(', ')}]`, `[${next.join(', ')}]`)
    }
  }
  return { text: d.lines.join(d.eol), report, skipped }
}

// --- CLI ---

const { values: v, positionals: [cmd, ...rest] } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        type: { type: 'string' },
        owner: { type: 'string' },
        status: { type: 'string' },
        tags: { type: 'string' },
        purpose: { type: 'string' },
        bump: { type: 'string' },
        version: { type: 'string' },
        where: { type: 'string' },
        'add-tag': { type: 'string', multiple: true },
        'remove-tag': { type: 'string', multiple: true },
        'clear-owner': { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    return fail(`${(e as Error).message}\n\n${USAGE}`)
  }
})()

if (v.help) {
  console.log(USAGE)
  process.exit(0)
}
const dry = !!v['dry-run']

if (cmd === 'create') {
  const title = rest.join(' ').trim()
  if (!title || /[\r\n]/.test(title) || title.startsWith('[')) fail(`create: need a valid <title>\n\n${USAGE}`)
  const id = kebab(title)
  if (!id) fail(`create: title "${title}" has no [a-z0-9] characters`)
  if (ids().includes(id)) fail(`create: ${id}.md already exists`)
  const type = v.type ? val('type', v.type) : 'TODO'
  const tags = (v.tags ?? '').split(',').map((t) => t.trim()).filter(Boolean).map(tag)
  if (!v.type) console.warn('note: no --type given, wrote "type: TODO"')
  else if (!vocab('type').has(type)) console.warn(`note: new type "${type}" (existing: ${[...vocab('type')].join(', ')})`)
  const fresh = tags.filter((t) => !vocab('tags').has(t))
  if (fresh.length) console.warn(`note: new tags ${fresh.join(', ')} (existing: ${[...vocab('tags')].join(', ')})`)
  const text = [
    '---',
    `title: ${title}`,
    `type: ${type}`,
    'status: draft',
    'version: 0.1.0',
    ...(v.owner ? [`owner: ${val('owner', v.owner)}`] : []),
    `tags: [${tags.join(', ')}]`,
    '---',
    '',
    `# ${title}`,
    '',
    v.purpose ? val('purpose', v.purpose) : 'TODO: one-sentence purpose.',
    '',
    '## Interfaces',
    '',
    '| Name | Kind | Description |',
    '| --- | --- | --- |',
    '',
    '## Dependencies',
    '',
    '- TODO: list dependencies',
    '',
  ].join('\n')
  if (dry) console.log(text)
  else writeFileSync(file(id), text, { flag: 'wx' })
  console.log(`${dry ? 'would create' : 'created'} src/content/models/${id}.md`)
} else if (cmd === 'update') {
  if (v.bump && v.version) fail('use either --bump or --version, not both')
  if (v.bump && !['major', 'minor', 'patch'].includes(v.bump)) fail(`--bump: expected major|minor|patch, got "${v.bump}"`)
  if (v.version && !SEMVER.test(v.version)) fail(`--version: "${v.version}" is not x.y.z`)
  if (v.owner && v['clear-owner']) fail('use either --owner or --clear-owner, not both')
  const o: Opts = {
    bump: v.bump,
    version: v.version,
    type: v.type && val('type', v.type),
    status: v.status && val('status', v.status),
    owner: v.owner && val('owner', v.owner),
    clearOwner: !!v['clear-owner'],
    add: (v['add-tag'] ?? []).map(tag),
    remove: (v['remove-tag'] ?? []).map(tag),
  }
  if (!(o.bump || o.version || o.type || o.status || o.owner || o.clearOwner || o.add.length || o.remove.length))
    fail(`update: no changes requested\n\n${USAGE}`)

  let targets: string[]
  if (v.where) {
    if (rest.length) fail('update: give either <id|title> or --where, not both')
    const [k, ...vs] = v.where.split('=')
    if (!k || !vs.length) fail(`--where: expected key=value, got "${v.where}"`)
    const want = vs.join('=').toLowerCase()
    targets = ids().filter((id) => {
      const m = parse(read(id)).meta[k]
      return (Array.isArray(m) ? m : [String(m)]).some((x) => x.toLowerCase() === want)
    })
    if (!targets.length) fail(`--where ${v.where}: no models match`)
  } else {
    if (rest.length !== 1) fail(`update: need exactly one <id|title>\n\n${USAGE}`)
    targets = [resolve(rest.join(' '))]
  }

  // compute everything first so a failure writes nothing
  const results = targets.map((id) => ({ id, ...edit(id, o) }))
  let changed = 0
  for (const r of results) {
    console.log(`${r.id}:`)
    for (const line of r.report) console.log(`  ${line}`)
    for (const line of r.skipped) console.log(`  skipped: ${line}`)
    if (!r.report.length) console.log('  (no change)')
    else {
      changed++
      if (!dry) writeFileSync(file(r.id), r.text)
    }
  }
  if (dry) console.log('(dry run, nothing written)')
  if (!changed) process.exit(2)
} else {
  fail(USAGE)
}
