<script setup lang="ts">
import { Link } from '@vue-email/link'
import { Text } from '@vue-email/text'
import EmailLayout from './EmailLayout.vue'
import { paragraph } from './styles'
import type { MailBrand } from './styles'
import type { ReplyPiece } from '../utils/email-tickets/text'

defineProps<{ brand: MailBrand; author: string; lines: ReplyPiece[][]; files: { name: string; url: string }[] }>()
</script>

<template>
  <EmailLayout :brand="brand" :preview="`Reply from ${author}`">
    <div :style="{ ...paragraph, color: '#18181b' }">
      <template v-for="(line, i) in lines" :key="i">
        <br v-if="i" />
        <template v-for="(piece, n) in line" :key="n">
          <a v-if="piece.href" :href="piece.href">{{ piece.text }}</a>
          <code v-else-if="piece.code">{{ piece.text }}</code>
          <strong v-else-if="piece.bold">{{ piece.text }}</strong>
          <template v-else>{{ piece.text }}</template>
        </template>
      </template>
    </div>
    <Text v-for="file in files" :key="file.url" :style="paragraph">
      <Link :href="file.url">{{ file.name }}</Link>
    </Text>
    <Text :style="paragraph">{{ author }}</Text>
    <template #footer>Reply to this email to answer.</template>
  </EmailLayout>
</template>
