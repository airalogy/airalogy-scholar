<template>
  <div class="ws-empty">
    <span class="ws-empty-icon" aria-hidden="true"
      ><slot name="icon"><icon-file /></slot
    ></span>
    <strong>{{ title }}</strong>
    <p>{{ description }}</p>
  </div>
</template>
<script setup lang="ts">
import { IconFile } from '@arco-design/web-vue/es/icon'
defineProps<{ title: string; description: string }>()
</script>
