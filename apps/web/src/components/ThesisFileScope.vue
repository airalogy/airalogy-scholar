<template>
  <span v-if="!version.has_file && !version.file_id">{{ $t('intake.noFile') }}</span>
  <span v-else-if="version.fulltext_visibility === 'restricted'">{{ $t('intake.closed') }}</span>
  <span v-else>
    {{ $t('degreeTheses.visibility.' + (version.fulltext_visibility ?? version.visibility)) }}
    <template v-if="version.fulltext_embargo_until"> · {{ $t('intake.from', { date: version.fulltext_embargo_until }) }}</template>
  </span>
</template>

<script setup lang="ts">
import type { DegreeThesisVersion } from '@/api/theses'
defineProps<{ version: DegreeThesisVersion }>()
</script>
