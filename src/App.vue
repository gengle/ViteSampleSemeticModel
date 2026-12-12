<script setup lang="ts">
import { ref } from 'vue'
import HelloWorld from './components/HelloWorld.vue'
import ModelsSection from './components/models/ModelsSection.vue'

const page = ref<'home' | 'models'>('models')
</script>

<template>
  <nav class="topnav">
    <button :class="{ on: page === 'home' }" @click="page = 'home'">Home</button>
    <button :class="{ on: page === 'models' }" @click="page = 'models'">Models</button>
  </nav>
  <HelloWorld v-if="page === 'home'" />
  <ModelsSection v-else />
</template>

<style scoped>
.topnav { display: flex; gap: 4px; padding: 8px 20px; border-bottom: 1px solid var(--border); }
.topnav button { font: inherit; font-size: 14px; background: none; border: 0; padding: 6px 12px; border-radius: 6px; color: var(--text); cursor: pointer; }
.topnav button.on { background: var(--accent-bg); color: var(--accent); }
</style>
