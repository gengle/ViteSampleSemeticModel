<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Marked } from 'marked'
import { parse } from '../../lib/frontmatter'
import { useModels } from '../../lib/models'

const { models, types, tags, save, create, remove, reset, download } = useModels()

// Raw HTML in markdown is escaped rather than rendered.
const md = new Marked({
  renderer: {
    html: ({ text }) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  },
})

const query = ref('')
const typeFilter = ref('')
const tagFilter = ref('')
const selectedId = ref<string | null>(null)
const editing = ref(false)
const draft = ref('')
const newTitle = ref('')

const filtered = computed(() => {
  const q = query.value.trim().toLowerCase()
  return models.value.filter(
    (m) =>
      (!typeFilter.value || m.type === typeFilter.value) &&
      (!tagFilter.value || m.tags.includes(tagFilter.value)) &&
      (!q || `${m.title} ${m.type} ${m.tags.join(' ')} ${m.body}`.toLowerCase().includes(q)),
  )
})

const selected = computed(() => models.value.find((m) => m.id === selectedId.value) ?? null)
const html = computed(() => md.parse(editing.value ? parse(draft.value).body : (selected.value?.body ?? '')) as string)
const draftMeta = computed(() => parse(draft.value).meta)
const extraMeta = computed(() => {
  const skip = new Set(['title', 'type', 'status', 'version', 'tags'])
  return Object.entries(selected.value?.meta ?? {}).filter(([k]) => !skip.has(k))
})

watch(selectedId, () => (editing.value = false))

function startEdit() {
  if (!selected.value) return
  draft.value = selected.value.source
  editing.value = true
}
function commit() {
  if (!selected.value) return
  save(selected.value.id, draft.value)
  editing.value = false
}
function add() {
  const title = newTitle.value.trim()
  if (!title) return
  selectedId.value = create(title)
  newTitle.value = ''
  startEdit()
}
function del() {
  if (!selected.value || !confirm(`Delete "${selected.value.title}"?`)) return
  remove(selected.value.id)
  selectedId.value = null
}
</script>

<template>
  <section class="models">
    <aside class="side">
      <h2>Schematic Models</h2>
      <input v-model="query" type="search" placeholder="Search models…" />
      <div class="filters">
        <select v-model="typeFilter">
          <option value="">All types</option>
          <option v-for="t in types" :key="t">{{ t }}</option>
        </select>
        <select v-model="tagFilter">
          <option value="">All tags</option>
          <option v-for="t in tags" :key="t">{{ t }}</option>
        </select>
      </div>

      <ul class="list">
        <li v-for="m in filtered" :key="m.id">
          <button :class="{ active: m.id === selectedId }" @click="selectedId = m.id">
            <strong>{{ m.title }}</strong>
            <span class="row">
              <span class="pill">{{ m.type }}</span>
              <span class="pill" :data-status="m.status">{{ m.status }}</span>
              <span class="ver">v{{ m.version }}</span>
            </span>
          </button>
        </li>
        <li v-if="!filtered.length" class="empty">No models match.</li>
      </ul>

      <form class="new" @submit.prevent="add">
        <input v-model="newTitle" placeholder="New model title" />
        <button type="submit" :disabled="!newTitle.trim()">Add</button>
      </form>
    </aside>

    <main class="detail">
      <p v-if="!selected" class="empty">Select a model, or create a new one.</p>

      <template v-else>
        <header class="head">
          <div>
            <h1>{{ editing ? (draftMeta.title ?? selected.title) : selected.title }}</h1>
            <div class="row">
              <span class="pill">{{ selected.type }}</span>
              <span class="pill" :data-status="selected.status">{{ selected.status }}</span>
              <span class="ver">v{{ selected.version }}</span>
              <span v-for="t in selected.tags" :key="t" class="tag">#{{ t }}</span>
            </div>
          </div>
          <div class="actions">
            <template v-if="editing">
              <button @click="commit">Save</button>
              <button @click="editing = false">Cancel</button>
            </template>
            <template v-else>
              <button @click="startEdit">Edit</button>
              <button @click="download(selected)">Download .md</button>
              <button v-if="!selected.bundled" @click="reset(selected.id)">Reset</button>
              <button class="danger" @click="del">Delete</button>
            </template>
          </div>
        </header>

        <dl v-if="!editing && extraMeta.length" class="meta">
          <template v-for="[k, v] in extraMeta" :key="k">
            <dt>{{ k }}</dt>
            <dd>{{ Array.isArray(v) ? v.join(', ') : v }}</dd>
          </template>
        </dl>

        <div :class="{ split: editing }">
          <textarea v-if="editing" v-model="draft" spellcheck="false" />
          <article class="prose" v-html="html" />
        </div>
      </template>
    </main>
  </section>
</template>

<style scoped>
.models { display: grid; grid-template-columns: 320px 1fr; min-height: 100vh; text-align: left; }
.side { border-right: 1px solid var(--border); padding: 20px; display: flex; flex-direction: column; gap: 12px; }
.detail { padding: 24px 32px; min-width: 0; }
h2 { margin: 0; }
h1 { margin: 0 0 8px; font-size: 32px; letter-spacing: -0.5px; }
input, select, textarea, button {
  font: inherit; font-size: 14px; color: var(--text-h); background: var(--bg);
  border: 1px solid var(--border); border-radius: 6px; padding: 6px 10px;
}
button { cursor: pointer; }
button:hover:not(:disabled) { border-color: var(--accent-border); }
button:disabled { opacity: 0.5; cursor: default; }
.danger { color: #dc2626; }
.filters { display: flex; gap: 8px; }
.filters select { flex: 1; min-width: 0; }
.list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 6px; flex: 1; overflow: auto; }
.list button { width: 100%; text-align: left; display: flex; flex-direction: column; gap: 4px; padding: 10px; }
.list button.active { border-color: var(--accent); background: var(--accent-bg); }
.row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; font-size: 12px; }
.pill { padding: 1px 8px; border-radius: 999px; background: var(--code-bg); color: var(--text-h); }
.pill[data-status='stable'] { background: rgba(22, 163, 74, 0.15); }
.pill[data-status='draft'] { background: rgba(217, 119, 6, 0.18); }
.pill[data-status='deprecated'] { background: rgba(220, 38, 38, 0.15); }
.ver, .tag { color: var(--text); }
.new { display: flex; gap: 8px; }
.new input { flex: 1; min-width: 0; }
.empty { color: var(--text); font-size: 14px; }
.head { display: flex; justify-content: space-between; gap: 16px; align-items: flex-start; margin-bottom: 16px; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; justify-content: flex-end; }
.meta { display: grid; grid-template-columns: max-content 1fr; gap: 4px 16px; font-size: 14px; margin: 0 0 16px; padding: 12px; background: var(--code-bg); border-radius: 8px; }
.meta dt { color: var(--text); }
.meta dd { margin: 0; color: var(--text-h); }
.split { display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
textarea { font-family: var(--mono); font-size: 16px; min-height: 60vh; resize: vertical; line-height: 1.5; }
.prose { font-size: 16px; line-height: 1.6; min-width: 0; overflow-x: auto; }
.prose :deep(h1), .prose :deep(h2), .prose :deep(h3) { margin: 1.2em 0 0.4em; }
.prose :deep(p) { margin: 0.6em 0; }
.prose :deep(pre) { background: var(--code-bg); padding: 12px; border-radius: 8px; overflow: auto; }
.prose :deep(pre code) { padding: 0; background: none; display: block; }
.prose :deep(table) { border-collapse: collapse; }
.prose :deep(th), .prose :deep(td) { border: 1px solid var(--border); padding: 6px 12px; text-align: left; }
@media (max-width: 800px) {
  .models { grid-template-columns: 1fr; }
  .side { border-right: 0; border-bottom: 1px solid var(--border); }
  .split { grid-template-columns: 1fr; }
}
</style>
