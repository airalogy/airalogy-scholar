<template>
  <a-popconfirm
    v-if="saved"
    :content="t('paperDetail.removeBookmarkConfirm')"
    :ok-text="t('paperDetail.removeBookmarkOk')"
    :cancel-text="t('paperDetail.removeBookmarkCancel')"
    @ok="toggle"
  >
    <button class="paper-bookmark" :class="{ compact }" type="button" aria-pressed="true"
      :title="t('paperDetail.removeBookmarkAria')" :disabled="busy">
      <IconStarFill aria-hidden="true" />{{ t('paperDetail.bookmarked') }}
    </button>
  </a-popconfirm>
  <button v-else class="paper-bookmark" :class="{ compact }" type="button" aria-pressed="false"
    :disabled="busy" @click="toggle">
    <IconStar aria-hidden="true" />{{ t('paperDetail.addBookmarkAria') }}
  </button>
</template>

<script setup lang="ts">
import { ref } from 'vue'
import { useRoute } from 'vue-router'
import { useI18n } from 'vue-i18n'
import { Message } from '@arco-design/web-vue'
import { IconStar, IconStarFill } from '@arco-design/web-vue/es/icon'
import { addBookmark, removeBookmark } from '@/api/bookmarks'
import { useAuth } from '@/composables/useAuth'

const props = defineProps<{ paperId: string; saved: boolean; compact?: boolean }>()
const emit = defineEmits<{ change: [saved: boolean] }>()
const { t } = useI18n()
const route = useRoute()
const { isLoggedIn, token } = useAuth()
const busy = ref(false)

const toggle = async (): Promise<void> => {
  if (busy.value) return
  if (!isLoggedIn.value) {
    window.dispatchEvent(new CustomEvent('auth:open-login', { detail: { returnTo: route.fullPath } }))
    return
  }
  const id = props.paperId
  const session = token.value
  busy.value = true
  try {
    const { bookmarked } = await (props.saved ? removeBookmark(id) : addBookmark(id))
    if (id !== props.paperId || session !== token.value) return
    emit('change', bookmarked)
    Message.success(t(bookmarked ? 'paperDetail.bookmarkAdded' : 'paperDetail.bookmarkRemoved'))
  } catch {
    Message.error(t('paperDetail.bookmarkActionFailed'))
  } finally {
    busy.value = false
  }
}
</script>

<style scoped>
.paper-bookmark {
  flex: none;
  display: inline-flex;
  justify-content: center;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  min-height: 44px;
  border: 1px solid var(--scholar-border-input);
  border-radius: 8px;
  background: white;
  color: var(--scholar-text-2);
  font: inherit;
  font-size: 14px;
  font-weight: 550;
  cursor: pointer;
  white-space: nowrap;
}
.paper-bookmark.compact { min-height: 38px; padding: 0 10px; font-size: 13px; border-color: transparent; }
.paper-bookmark .arco-icon { font-size: 18px; }
.paper-bookmark[aria-pressed="true"] { color: #854b06; border-color: #f4dcaf; background: #fff9ef; }
.paper-bookmark[aria-pressed="true"] .arco-icon { color: #ce7400; }
.paper-bookmark:hover { background: #fff5e1; border-color: #edca8e; color: #854b06; }
.paper-bookmark:focus-visible { outline: 2px solid var(--scholar-primary); outline-offset: 2px; }
.paper-bookmark:disabled { opacity: .65; cursor: wait; }
</style>
