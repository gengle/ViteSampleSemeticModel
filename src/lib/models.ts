import { computed, ref } from 'vue'
import { parse, stringify, type Meta } from './frontmatter'

export interface SchematicModel {
  id: string
  title: string
  type: string
  status: string
  version: string
  tags: string[]
  meta: Meta
  body: string
  source: string
  /** true when the model comes from a bundled .md file and has not been edited */
  bundled: boolean
}

const STORAGE_KEY = 'schematic-models'

// Bundled markdown files: src/content/models/*.md
const files = import.meta.glob('../content/models/*.md', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>

function toModel(id: string, source: string, bundled: boolean): SchematicModel {
  const { meta, body } = parse(source)
  const tags = meta.tags
  return {
    id,
    title: String(meta.title ?? id),
    type: String(meta.type ?? 'untyped'),
    status: String(meta.status ?? 'draft'),
    version: String(meta.version ?? '0.1.0'),
    tags: Array.isArray(tags) ? tags : tags ? [String(tags)] : [],
    meta,
    body,
    source,
    bundled,
  }
}

const bundledSources: Record<string, string> = {}
for (const [path, src] of Object.entries(files)) {
  bundledSources[path.split('/').pop()!.replace(/\.md$/, '')] = src
}

function loadOverrides(): Record<string, string | null> {
  try {
    return JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}')
  } catch {
    return {}
  }
}

// null = deleted bundled model; string = edited/new source
const overrides = ref<Record<string, string | null>>(loadOverrides())

function persist() {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides.value))
}

export function slugify(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model'
}

export function useModels() {
  const models = computed<SchematicModel[]>(() => {
    const out: SchematicModel[] = []
    const ids = new Set([...Object.keys(bundledSources), ...Object.keys(overrides.value)])
    for (const id of ids) {
      const o = overrides.value[id]
      if (o === null) continue
      const bundled = id in bundledSources && o === undefined
      out.push(toModel(id, o ?? bundledSources[id]!, bundled))
    }
    return out.sort((a, b) => a.title.localeCompare(b.title))
  })

  const types = computed(() => [...new Set(models.value.map((m) => m.type))].sort())
  const tags = computed(() => [...new Set(models.value.flatMap((m) => m.tags))].sort())

  function save(id: string, source: string) {
    overrides.value = { ...overrides.value, [id]: source }
    persist()
  }

  function create(title: string): string {
    let id = slugify(title)
    const taken = new Set(models.value.map((m) => m.id))
    for (let i = 2; taken.has(id); i++) id = `${slugify(title)}-${i}`
    save(
      id,
      stringify({
        meta: { title, type: 'component', status: 'draft', version: '0.1.0', tags: [] },
        body: `# ${title}\n\nDescribe this model.\n`,
      }),
    )
    return id
  }

  function remove(id: string) {
    if (id in bundledSources) overrides.value = { ...overrides.value, [id]: null }
    else {
      const { [id]: _, ...rest } = overrides.value
      overrides.value = rest
    }
    persist()
  }

  function reset(id: string) {
    const { [id]: _, ...rest } = overrides.value
    overrides.value = rest
    persist()
  }

  function download(m: SchematicModel) {
    const url = URL.createObjectURL(new Blob([m.source], { type: 'text/markdown' }))
    const a = Object.assign(document.createElement('a'), { href: url, download: `${m.id}.md` })
    a.click()
    URL.revokeObjectURL(url)
  }

  return { models, types, tags, save, create, remove, reset, download }
}
