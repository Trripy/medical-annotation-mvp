<script setup lang="ts">
import { Hide, View } from '@element-plus/icons-vue'
import { storeToRefs } from 'pinia'
import { useI18n } from 'vue-i18n'

import { usePrivacyStore } from '../stores/privacy'

withDefaults(defineProps<{ compact?: boolean }>(), { compact: false })
const privacy = usePrivacyStore()
const { visualPrivacyEnabled } = storeToRefs(privacy)
const { t } = useI18n()
</script>

<template>
  <el-tooltip :content="t('privacy.visual.description')" placement="bottom">
    <el-button
      class="visual-privacy-toggle"
      :class="{ compact }"
      :type="visualPrivacyEnabled ? 'warning' : 'default'"
      :aria-pressed="visualPrivacyEnabled"
      :aria-label="t(visualPrivacyEnabled ? 'privacy.visual.disable' : 'privacy.visual.enable')"
      :title="t(visualPrivacyEnabled ? 'privacy.visual.disable' : 'privacy.visual.enable')"
      size="small"
      plain
      @click="privacy.toggleVisualPrivacy()"
    >
      <el-icon><Hide v-if="visualPrivacyEnabled" /><View v-else /></el-icon>
      <span v-if="!compact">{{ t(visualPrivacyEnabled ? 'privacy.visual.disable' : 'privacy.visual.enable') }}</span>
    </el-button>
  </el-tooltip>
</template>

<style scoped>
.visual-privacy-toggle {
  flex-shrink: 0;
  max-width: 100%;
}

.visual-privacy-toggle.compact {
  width: 28px;
  height: 28px;
  padding: 0;
}
</style>
