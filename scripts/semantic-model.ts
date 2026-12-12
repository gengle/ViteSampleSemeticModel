// Deterministic CLI for the enterprise semantic model metadata (data/semantic-model.json). Run: bun scripts/semantic-model.ts --help
import { parseArgs } from 'node:util'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

type Item = { key: string; [f: string]: any }
interface Binding { id: string; principal: string; role: string; scope: string; effect: 'allow' | 'deny'; expiresAt?: string }
interface Data {
  tenant: string
  tagPolicy: { required: string[]; allowed: Record<string, string[]> }
  roles: Item[]
  groups: Item[]
  entities: Item[]
  configSets: Item[]
  bindings: Binding[]
}
interface Spec { col: 'roles' | 'groups' | 'entities' | 'configSets'; scalars: string[]; lists: string[]; map?: string; init: () => Record<string, unknown> }

const USAGE = `Usage: semantic-model <command> [args] [--file path] [--dry-run] [--json]

Types: entity | group | role | config   (binding via bind/unbind)

  init [--tenant T]                          create data/semantic-model.json with built-in roles + tag policy
  list <type|binding> [--where f=v]          table (or --json)
  show <type> <key>                          full record as JSON
  add <type> <key> [changes]                 create (key: [a-z0-9-]{2,63})
  set <type> <key> [changes]                 update one;  set <type> --where f=v [changes]  bulk
  remove <type> <key>                        delete (refused if still referenced)
  publish <config-key>                       validate + bump revision, state -> published
  bind <principal> <role> [--scope S] [--deny] [--expires ISO]   scope: tenant | group:k | entity:k | tag:k[=v]
  unbind <binding-id>
  policy [--require k] [--unrequire k] [--allow key=v1,v2] [--disallow key] [--backfill key=value]   tag policy
                                             (--backfill tags every entity lacking key, so a new --require can succeed)
  check <principal> <permission> <entity>    RBAC decision (exit 0 allow, 3 deny)
  resolve <entity>                           effective config with provenance
  validate                                   run all invariants (exit 1 on errors)

Changes: --set field=value (empty value clears) | --add field=value | --remove field=value
  entity: scalars displayName kind lifecycle ownerGroup; lists groups configSets dependsOn tags (tag = k or k=v)
  group:  scalars displayName type parent owner (user:x | sa:x, required, default sa:system); lists members configSets   (principal = user:x | sa:x | idp:x)
  role:   scalars displayName;                           lists permissions          (resource:action | resource:*)
  config: scalars schemaRef state;                       map   entries.NAME  (--set entries.NAME=value, --remove entries.NAME)

Exit: 0 ok, 1 bad input/invalid/not found, 2 nothing changed, 3 denied (check).`

function fail(msg: string, code = 1): never {
  console.error(msg)
  process.exit(code)
}

const LIFECYCLE = ['draft', 'active', 'deprecated', 'retired']
const GROUP_TYPES = ['team', 'project', 'environment', 'custom']
const STATES = ['draft', 'published', 'archived']
const KEY = /^[a-z0-9][a-z0-9-]{1,62}$/
const PERM = /^([a-z][a-z-]*:([a-z][a-z-]*|\*)|\*)$/
const MEMBER = /^(user|sa|idp):[\w.@-]+$/
const PRINCIPAL = /^(user|sa|group):[\w.@-]+$/
const OWNER = /^(user|sa):[\w.@-]+$/
const DEFAULT_OWNER = 'sa:system' // applied by "add group" when --set owner is not given
const TAG = /^[a-z][a-z0-9-]*(=[a-z0-9._-]+)?$/

const T: Record<string, Spec> = {
  entity: { col: 'entities', scalars: ['displayName', 'kind', 'lifecycle', 'ownerGroup'], lists: ['groups', 'configSets', 'dependsOn', 'tags'], init: () => ({ lifecycle: 'draft', groups: [], configSets: [], dependsOn: [], tags: [] }) },
  group: { col: 'groups', scalars: ['displayName', 'type', 'parent', 'owner'], lists: ['members', 'configSets'], init: () => ({ type: 'team', owner: DEFAULT_OWNER, members: [], configSets: [] }) },
  role: { col: 'roles', scalars: ['displayName'], lists: ['permissions'], init: () => ({ permissions: [] }) },
  config: { col: 'configSets', scalars: ['schemaRef', 'state'], lists: [], map: 'entries', init: () => ({ state: 'draft', revision: 0, entries: {} }) },
}

const viewer = ['entity:read', 'group:read', 'config:read']
const editor = [...viewer, 'entity:create', 'entity:update', 'config:draft']
const publisher = [...editor, 'config:publish', 'entity:transition']
const BUILTIN: [string, string[]][] = [
  ['viewer', viewer],
  ['editor', editor],
  ['publisher', publisher],
  ['owner', [...publisher, 'entity:delete', 'group:manage', 'rbac:bind']],
  ['auditor', ['audit:read', 'entity:read']],
  ['admin', ['*']],
]

const clone = <X>(x: X): X => JSON.parse(JSON.stringify(x))
const show = (x: unknown) => (x === undefined ? '(none)' : Array.isArray(x) ? `[${x.join(', ')}]` : typeof x === 'object' ? JSON.stringify(x) : String(x))

// --- invariants ---

function chain(d: Data, k: string): { out: string[]; cyc: boolean } {
  const gm = new Map(d.groups.map((g) => [g.key, g]))
  const out: string[] = []
  let c: string | undefined = k
  while (c && gm.has(c) && !out.includes(c)) {
    out.push(c)
    c = gm.get(c)!.parent
  }
  return { out, cyc: c !== undefined && out.includes(c) }
}

function validate(d: Data): { errors: string[]; warnings: string[] } {
  const e: string[] = []
  const w: string[] = []
  const keys = (name: string, a: Item[]) => {
    const s = new Set<string>()
    for (const x of a) {
      if (!KEY.test(x.key)) e.push(`${name} "${x.key}": key must match [a-z0-9-]{2,63}`)
      if (s.has(x.key)) e.push(`${name} "${x.key}": duplicate key`)
      s.add(x.key)
    }
    return s
  }
  const roles = keys('role', d.roles)
  const groups = keys('group', d.groups)
  const cfgs = keys('config', d.configSets)
  const ents = keys('entity', d.entities)
  const ref = (what: string, set: Set<string>, v: unknown, ctx: string) => {
    if (typeof v !== 'string' || !set.has(v)) e.push(`${ctx}: unknown ${what} "${show(v)}"`)
  }

  for (const r of d.roles) {
    for (const p of r.permissions) {
      if (!PERM.test(p)) e.push(`role "${r.key}": bad permission "${p}"`)
      else if (p === '*' && !r.builtin) e.push(`role "${r.key}": "*" is reserved for built-in roles`)
    }
  }
  for (const g of d.groups) {
    const c = `group "${g.key}"`
    if (!GROUP_TYPES.includes(g.type)) e.push(`${c}: type must be ${GROUP_TYPES.join('|')}`)
    if (!OWNER.test(g.owner ?? '')) e.push(`${c}: owner is required and must be user:x or sa:x`)
    if (g.parent !== undefined) ref('parent group', groups, g.parent, c)
    const ch = chain(d, g.key)
    if (ch.cyc) e.push(`${c}: parent cycle`)
    else if (ch.out.length > 8) e.push(`${c}: hierarchy deeper than 8`)
    for (const m of g.members) if (!MEMBER.test(m)) e.push(`${c}: bad member "${m}" (user:x | sa:x | idp:x)`)
    for (const k of g.configSets) ref('config set', cfgs, k, c)
  }
  for (const s of d.configSets) {
    const c = `config "${s.key}"`
    if (!STATES.includes(s.state)) e.push(`${c}: state must be ${STATES.join('|')}`)
    if (!Number.isInteger(s.revision) || s.revision < 0) e.push(`${c}: bad revision`)
    for (const n of Object.keys(s.entries)) if (!/^[\w.-]+$/.test(n)) e.push(`${c}: bad entry name "${n}"`)
  }
  for (const x of d.entities) {
    const c = `entity "${x.key}"`
    if (!x.kind) e.push(`${c}: kind is required`)
    if (!LIFECYCLE.includes(x.lifecycle)) e.push(`${c}: lifecycle must be ${LIFECYCLE.join('|')}`)
    ref('owner group', groups, x.ownerGroup, c)
    for (const g of x.groups) ref('group', groups, g, c)
    for (const k of x.configSets) ref('config set', cfgs, k, c)
    for (const k of x.dependsOn) ref('dependency', ents, k, c)
    const have = new Set<string>()
    for (const t of x.tags) {
      if (!TAG.test(t)) {
        e.push(`${c}: bad tag "${t}" (k or k=v, lowercase)`)
        continue
      }
      const [k, v] = t.split('=') as [string, string | undefined]
      if (have.has(k)) e.push(`${c}: duplicate tag key "${k}"`)
      have.add(k)
      const ok = d.tagPolicy.allowed[k]
      if (ok && v !== undefined && !ok.includes(v)) e.push(`${c}: tag ${k} must be one of ${ok.join('|')}, got "${v}"`)
      if (ok && v === undefined) e.push(`${c}: tag ${k} needs a value (${ok.join('|')})`)
    }
    for (const k of d.tagPolicy.required) if (!have.has(k)) e.push(`${c}: missing required tag "${k}"`)
    if (x.ownerGroup && !d.bindings.some((b) => b.principal === `group:${x.ownerGroup}` && b.role === 'owner' && b.effect === 'allow'))
      w.push(`${c}: owner group "${x.ownerGroup}" has no allow binding for role owner`)
  }
  const dep = new Map(d.entities.map((x) => [x.key, x.dependsOn as string[]]))
  const seen = new Set<string>()
  const walk = (k: string, path: string[]) => {
    if (path.includes(k)) return e.push(`dependsOn cycle: ${[...path.slice(path.indexOf(k)), k].join(' -> ')}`)
    if (seen.has(k)) return
    seen.add(k)
    for (const n of dep.get(k) ?? []) walk(n, [...path, k])
  }
  for (const k of dep.keys()) walk(k, [])

  const ids = new Set<string>()
  for (const b of d.bindings) {
    const c = `binding ${b.id}`
    if (ids.has(b.id)) e.push(`${c}: duplicate id`)
    ids.add(b.id)
    if (!PRINCIPAL.test(b.principal)) e.push(`${c}: bad principal "${b.principal}"`)
    else if (b.principal.startsWith('group:')) ref('group', groups, b.principal.slice(6), c)
    ref('role', roles, b.role, c)
    if (b.effect !== 'allow' && b.effect !== 'deny') e.push(`${c}: effect must be allow|deny`)
    if (b.expiresAt !== undefined && Number.isNaN(Date.parse(b.expiresAt))) e.push(`${c}: bad expiresAt`)
    const [kind, ...rest] = b.scope.split(':')
    const arg = rest.join(':')
    if (b.scope === 'tenant') continue
    else if (kind === 'group') ref('scope group', groups, arg, c)
    else if (kind === 'entity') ref('scope entity', ents, arg, c)
    else if (kind === 'tag' && TAG.test(arg)) continue
    else e.push(`${c}: bad scope "${b.scope}"`)
  }
  return { errors: e, warnings: w }
}

// --- field edits ---

interface Changes { set: string[]; add: string[]; remove: string[] }
const kv = (x: string) => {
  const i = x.indexOf('=')
  return i < 0 ? ([x.trim(), ''] as const) : ([x.slice(0, i).trim(), x.slice(i + 1).trim()] as const)
}

function apply(type: string, it: Item, ch: Changes): { report: string[]; skipped: string[] } {
  const s = T[type]!
  const before = clone(it)
  const skipped: string[] = []
  const known = [...s.scalars, ...s.lists, ...(s.map ? [`${s.map}.<name>`] : [])].join(', ')
  const isMap = (f: string) => !!s.map && f.startsWith(`${s.map}.`)
  const clean = (flag: string, v: string) => {
    if (/[\r\n]/.test(v) || v.startsWith('[')) fail(`${flag}: invalid value "${v}"`)
    return v
  }
  if (type === 'role' && it.builtin) fail(`role "${it.key}" is built-in and immutable`)

  for (const x of ch.set) {
    const [f, val] = kv(x)
    clean('--set', val)
    if (isMap(f)) {
      const n = f.slice(s.map!.length + 1)
      if (!n || !val) fail(`--set ${x}: need ${s.map}.NAME=value`)
      it[s.map!][n] = val
    } else if (s.scalars.includes(f)) {
      if (val) it[f] = val
      else delete it[f]
    } else fail(`--set ${x}: unknown field "${f}" for ${type}. Known: ${known}`)
  }
  for (const x of ch.add) {
    const [f, raw] = kv(x)
    if (!s.lists.includes(f) || !raw) fail(`--add ${x}: need <list>=<value> with list in: ${s.lists.join(', ') || '(none)'}`)
    const val = clean('--add', f === 'tags' ? raw.toLowerCase() : raw)
    const l: string[] = (it[f] ??= [])
    if (l.includes(val)) skipped.push(`${f} already has "${val}"`)
    else l.push(val)
  }
  for (const x of ch.remove) {
    const [f, val] = kv(x)
    if (isMap(f)) {
      const n = f.slice(s.map!.length + 1)
      if (n in it[s.map!]) delete it[s.map!][n]
      else skipped.push(`${f} not present`)
    } else if (s.lists.includes(f) && val) {
      const l: string[] = (it[f] ??= [])
      const i = l.indexOf(f === 'tags' ? val.toLowerCase() : val)
      if (i < 0) skipped.push(`${f} has no "${val}"`)
      else l.splice(i, 1)
    } else fail(`--remove ${x}: need <list>=<value> or ${s.map ?? 'entries'}.NAME`)
  }

  if (type === 'entity' && before.lifecycle && LIFECYCLE.indexOf(it.lifecycle) >= 0 && LIFECYCLE.indexOf(it.lifecycle) < LIFECYCLE.indexOf(before.lifecycle))
    fail(`entity "${it.key}": lifecycle only moves forward (${LIFECYCLE.join(' -> ')})`)
  if (type === 'config') {
    if (it.state === 'published' && before.state !== 'published') fail('use "publish" to publish a config set')
    if (before.state === 'published' && it.state === 'published' && JSON.stringify(before.entries) !== JSON.stringify(it.entries)) it.state = 'draft'
  }
  const report: string[] = []
  for (const k of new Set([...Object.keys(before), ...Object.keys(it)])) {
    if (JSON.stringify(before[k]) !== JSON.stringify(it[k])) report.push(`${k}: ${show(before[k])} → ${show(it[k])}`)
  }
  return { report, skipped }
}

// --- CLI ---

const { values: v, positionals: [cmd, ...rest] } = (() => {
  try {
    return parseArgs({
      allowPositionals: true,
      options: {
        file: { type: 'string' },
        tenant: { type: 'string' },
        where: { type: 'string' },
        set: { type: 'string', multiple: true },
        add: { type: 'string', multiple: true },
        remove: { type: 'string', multiple: true },
        scope: { type: 'string' },
        expires: { type: 'string' },
        deny: { type: 'boolean' },
        require: { type: 'string', multiple: true },
        unrequire: { type: 'string', multiple: true },
        allow: { type: 'string', multiple: true },
        disallow: { type: 'string', multiple: true },
        backfill: { type: 'string', multiple: true },
        json: { type: 'boolean' },
        'dry-run': { type: 'boolean' },
        help: { type: 'boolean', short: 'h' },
      },
    })
  } catch (e) {
    return fail(`${(e as Error).message}\n\n${USAGE}`)
  }
})()

if (v.help || !cmd) {
  console.log(USAGE)
  process.exit(v.help ? 0 : 1)
}
const path = v.file ?? fileURLToPath(new URL('../data/semantic-model.json', import.meta.url))
const dry = !!v['dry-run']
const changes: Changes = { set: v.set ?? [], add: v.add ?? [], remove: v.remove ?? [] }
const hasChanges = changes.set.length + changes.add.length + changes.remove.length > 0

const load = (): Data => (existsSync(path) ? JSON.parse(readFileSync(path, 'utf8')) : fail(`${path} not found; run "init"`))
const spec = (t: string | undefined): [string, Spec] => (t && T[t] ? [t, T[t]] : fail(`type must be one of: ${Object.keys(T).join(', ')}`))
const find = (d: Data, t: string, key: string | undefined) => d[T[t]!.col].find((x) => x.key === key) ?? fail(`no ${t} "${key}"`)
const save = (d: Data) => writeFileSync(path, JSON.stringify(d, null, 2) + '\n')

// Run a mutation on a clone; refuse if it introduces new invariant errors; exit 2 if nothing changed.
function mutate(fn: (d: Data) => { report: string[]; skipped?: string[] } | { report: string[]; skipped?: string[] }[]) {
  const before = load()
  const after = clone(before)
  const out = fn(after)
  const results = Array.isArray(out) ? out : [out]
  const old = new Set(validate(before).errors)
  const bad = validate(after).errors.filter((x) => !old.has(x))
  if (bad.length) fail(`refused, would break invariants:\n  ${bad.join('\n  ')}`)
  for (const r of results) {
    for (const l of r.report) console.log(`  ${l}`)
    for (const l of r.skipped ?? []) console.log(`  skipped: ${l}`)
  }
  if (!results.some((r) => r.report.length)) {
    console.log('(no change)')
    process.exit(2)
  }
  if (dry) console.log('(dry run, nothing written)')
  else save(after)
}

const cell = (x: unknown) => (Array.isArray(x) ? x.join(',') : x === undefined ? '-' : String(x))
function table(rows: Record<string, unknown>[]) {
  if (!rows.length) return console.log('(none)')
  const cols = Object.keys(rows[0]!)
  const w = cols.map((c) => Math.max(c.length, ...rows.map((r) => cell(r[c]).length)))
  const line = (f: (c: string) => string) => cols.map((c, i) => f(c).padEnd(w[i]!)).join('  ').trimEnd()
  console.log(line((c) => c))
  for (const r of rows) console.log(line((c) => cell(r[c])))
}

const matches = (it: Record<string, any>, where: string) => {
  const [f, val] = kv(where)
  if (!f || !val) fail(`--where: expected field=value, got "${where}"`)
  const m = it[f]
  return (Array.isArray(m) ? m : [m]).some((x) => String(x).toLowerCase() === val.toLowerCase())
}

switch (cmd) {
  case 'init': {
    if (existsSync(path)) fail(`${path} already exists`)
    const d: Data = {
      tenant: v.tenant ?? 'default',
      tagPolicy: { required: ['env', 'owner-team', 'data-class'], allowed: { 'data-class': ['public', 'internal', 'confidential', 'restricted'] } },
      roles: BUILTIN.map(([key, permissions]) => ({ key, displayName: key, builtin: true, permissions })),
      groups: [],
      entities: [],
      configSets: [],
      bindings: [],
    }
    if (dry) console.log(JSON.stringify(d, null, 2))
    else {
      mkdirSync(dirname(path), { recursive: true })
      save(d)
    }
    console.log(`${dry ? 'would create' : 'created'} ${path}`)
    break
  }
  case 'list': {
    const d = load()
    const what = rest[0]
    const rows: Record<string, unknown>[] =
      what === 'binding'
        ? d.bindings.map((b) => ({ id: b.id, principal: b.principal, role: b.role, scope: b.scope, effect: b.effect, expires: b.expiresAt }))
        : (() => {
            const [, s] = spec(what)
            return d[s.col].map((x) => ({ key: x.key, ...(s.map ? { revision: x.revision, entries: Object.keys(x[s.map]).length } : {}), ...Object.fromEntries([...s.scalars.filter((f) => f !== 'displayName'), ...s.lists].map((f) => [f, x[f]])) }))
          })()
    const raw = what === 'binding' ? d.bindings : d[spec(what)[1].col]
    const keep = v.where ? rows.filter((_, i) => matches(raw[i] as Record<string, any>, v.where!)) : rows
    if (v.json) console.log(JSON.stringify(v.where ? raw.filter((x) => matches(x as Record<string, any>, v.where!)) : raw, null, 2))
    else table(keep)
    break
  }
  case 'show': {
    const [t] = spec(rest[0])
    console.log(JSON.stringify(find(load(), t, rest[1]), null, 2))
    break
  }
  case 'add': {
    const [t, s] = spec(rest[0])
    const key = rest[1]
    if (!key || rest.length !== 2) fail(`add: need <type> <key>\n\n${USAGE}`)
    console.log(`${dry ? 'would add' : 'adding'} ${t} ${key}:`)
    mutate((d) => {
      if (d[s.col].some((x) => x.key === key)) fail(`${t} "${key}" already exists`)
      const it: Item = { key, displayName: key, ...s.init() }
      d[s.col].push(it)
      const r = apply(t, it, changes)
      const dflt = t === 'group' && it.owner === DEFAULT_OWNER && !changes.set.some((x) => x.startsWith('owner='))
      return { report: [`created ${t} ${key}${dflt ? ` (owner defaulted to ${DEFAULT_OWNER})` : ''}`,...r.report.filter((l) => !l.startsWith('displayName:') || changes.set.some((x) => x.startsWith('displayName=')))], skipped: r.skipped }
    })
    break
  }
  case 'set': {
    const [t, s] = spec(rest[0])
    if (!hasChanges) fail(`set: no changes requested\n\n${USAGE}`)
    mutate((d) => {
      const targets = v.where
        ? (rest.length === 1 ? d[s.col].filter((x) => matches(x, v.where!)) : fail('set: give either <key> or --where, not both'))
        : rest.length === 2
          ? [find(d, t, rest[1])]
          : fail(`set: need <type> <key> or --where\n\n${USAGE}`)
      if (!targets.length) fail(`--where ${v.where}: no ${t} matches`)
      return targets.map((it) => {
        console.log(`${t} ${it.key}:`)
        return apply(t, it, changes)
      })
    })
    break
  }
  case 'remove': {
    const [t, s] = spec(rest[0])
    console.log(`${t} ${rest[1]}:`)
    mutate((d) => {
      const it = find(d, t, rest[1])
      if (t === 'role' && it.builtin) fail(`role "${it.key}" is built-in and immutable`)
      d[s.col] = d[s.col].filter((x) => x !== it)
      if (t === 'entity') for (const b of d.bindings) if (b.scope === `entity:${it.key}`) fail(`entity "${it.key}" is still a binding scope (${b.id}); unbind first`)
      return { report: [`removed ${t} ${it.key}`] }
    })
    break
  }
  case 'publish': {
    mutate((d) => {
      const it = find(d, 'config', rest[0])
      if (it.state === 'published') return { report: [], skipped: [`config "${it.key}" already published at revision ${it.revision}`] }
      if (it.state === 'archived') fail(`config "${it.key}" is archived`)
      if (!Object.keys(it.entries).length) fail(`config "${it.key}" has no entries`)
      const r = it.revision
      it.revision++
      it.state = 'published'
      return { report: [`revision: ${r} → ${it.revision}`, `state: draft → published`] }
    })
    break
  }
  case 'bind': {
    const [principal, role] = rest
    if (!principal || !role || rest.length !== 2) fail(`bind: need <principal> <role>\n\n${USAGE}`)
    mutate((d) => {
      const effect = v.deny ? 'deny' : 'allow'
      const scope = v.scope ?? 'tenant'
      if (d.bindings.some((b) => b.principal === principal && b.role === role && b.scope === scope && b.effect === effect))
        return { report: [], skipped: ['identical binding already exists'] }
      const n = Math.max(0, ...d.bindings.map((b) => Number(b.id.replace(/^b-/, '')) || 0)) + 1
      const b: Binding = { id: `b-${n}`, principal, role, scope, effect, ...(v.expires ? { expiresAt: v.expires } : {}) }
      d.bindings.push(b)
      return { report: [`bound ${b.id}: ${effect} ${principal} ${role} @ ${scope}${v.expires ? ` until ${v.expires}` : ''}`] }
    })
    break
  }
  case 'unbind': {
    mutate((d) => {
      const i = d.bindings.findIndex((b) => b.id === rest[0])
      if (i < 0) fail(`no binding "${rest[0]}"`)
      const [b] = d.bindings.splice(i, 1)
      return { report: [`unbound ${b!.id}: ${b!.effect} ${b!.principal} ${b!.role} @ ${b!.scope}`] }
    })
    break
  }
  case 'policy': {
    if (!(v.require?.length || v.unrequire?.length || v.allow?.length || v.disallow?.length || v.backfill?.length)) {
      const d = load()
      console.log(JSON.stringify(d.tagPolicy, null, 2))
      break
    }
    mutate((d) => {
      const p = d.tagPolicy
      const before = clone(p)
      const k = (x: string) => (/^[a-z][a-z0-9-]*$/.test(x) ? x : fail(`bad tag key "${x}"`))
      for (const x of v.require ?? []) if (!p.required.includes(k(x))) p.required.push(x)
      for (const x of v.unrequire ?? []) p.required = p.required.filter((r) => r !== x)
      for (const x of v.allow ?? []) {
        const [key, vals] = kv(x)
        const l = vals.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
        if (!l.length || !l.every((s) => /^[a-z0-9._-]+$/.test(s))) fail(`--allow ${x}: expected key=v1,v2`)
        p.allowed[k(key)] = l
      }
      for (const x of v.disallow ?? []) delete p.allowed[x]
      const report: string[] = []
      for (const x of v.backfill ?? []) {
        const [key, val] = kv(x.toLowerCase())
        if (!/^[a-z0-9._-]+$/.test(val)) fail(`--backfill ${x}: expected key=value`)
        for (const en of d.entities) {
          if (en.tags.some((t: string) => t.split('=')[0] === k(key))) continue
          en.tags.push(`${key}=${val}`)
          report.push(`entity ${en.key}: tags + ${key}=${val}`)
        }
      }
      if (show(before.required) !== show(p.required)) report.push(`required: ${show(before.required)} → ${show(p.required)}`)
      if (JSON.stringify(before.allowed) !== JSON.stringify(p.allowed)) report.push(`allowed: ${show(before.allowed)} → ${show(p.allowed)}`)
      return { report }
    })
    break
  }
  case 'check': {
    const [principal, perm, ek] = rest
    if (!principal || !perm || !ek) fail(`check: need <principal> <permission> <entity>\n\n${USAGE}`)
    const d = load()
    const ent = find(d, 'entity', ek)
    const mine = new Set([principal, ...d.groups.filter((g) => g.members.includes(principal)).map((g) => `group:${g.key}`)])
    const eg = new Set([ent.ownerGroup, ...ent.groups].flatMap((g) => chain(d, g).out))
    const inScope = (s: string) =>
      s === 'tenant' || (s.startsWith('group:') && eg.has(s.slice(6))) || s === `entity:${ent.key}` || (s.startsWith('tag:') && ent.tags.some((t: string) => t === s.slice(4) || t.split('=')[0] === s.slice(4)))
    const grants = (r: string) => {
      const ps: string[] = d.roles.find((x) => x.key === r)?.permissions ?? []
      return ps.includes('*') || ps.includes(perm) || ps.includes(`${perm.split(':')[0]}:*`)
    }
    const hit = d.bindings.filter((b) => mine.has(b.principal) && inScope(b.scope) && grants(b.role) && (!b.expiresAt || Date.parse(b.expiresAt) > Date.now()))
    const denied = hit.filter((b) => b.effect === 'deny')
    const allowed = hit.filter((b) => b.effect === 'allow')
    const ok = !denied.length && allowed.length > 0
    console.log(`${ok ? 'ALLOW' : 'DENY'} ${principal} ${perm} on ${ek}${denied.length ? ' (explicit deny)' : allowed.length ? '' : ' (no matching binding)'}`)
    for (const b of [...denied, ...allowed]) console.log(`  ${b.id}: ${b.effect} ${b.principal} ${b.role} @ ${b.scope}`)
    process.exit(ok ? 0 : 3)
    break
  }
  case 'resolve': {
    const d = load()
    const ent = find(d, 'entity', rest[0])
    const order: string[] = []
    const use = (k: string) => order.includes(k) || order.push(k)
    for (const g of [ent.ownerGroup, ...ent.groups]) for (const a of chain(d, g).out.reverse()) for (const k of d.groups.find((x) => x.key === a)?.configSets ?? []) use(k)
    for (const k of ent.configSets) use(k)
    const eff = new Map<string, { value: string; src: string }>()
    for (const k of order) {
      const s = d.configSets.find((x) => x.key === k)
      if (!s || s.state !== 'published') {
        console.error(`note: skipping config "${k}" (${s ? s.state : 'missing'})`)
        continue
      }
      for (const [n, val] of Object.entries<string>(s.entries)) eff.set(n, { value: val, src: `${k}@${s.revision}` })
    }
    if (v.json) console.log(JSON.stringify(Object.fromEntries(eff), null, 2))
    else table([...eff].map(([name, e]) => ({ name, value: e.value, source: e.src })))
    break
  }
  case 'validate': {
    const { errors, warnings } = validate(load())
    for (const x of warnings) console.log(`warn: ${x}`)
    for (const x of errors) console.log(`error: ${x}`)
    console.log(`${errors.length} error(s), ${warnings.length} warning(s)`)
    process.exit(errors.length ? 1 : 0)
    break
  }
  default:
    fail(`unknown command "${cmd}"\n\n${USAGE}`)
}
