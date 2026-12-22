<script setup lang="ts">
/** Chooses a new place for an article: at the top level, or inside another one. */
const props = defineProps<{ id: number | null }>()
const emit = defineEmits<{ close: [] }>()

const { items, move } = useArticles()
const toast = useToast()
const saving = ref(false)
/** 0 is the top level. */
const place = ref(0)

const open = computed({ get: () => props.id !== null, set: (value) => !value && emit('close') })
const article = computed(() => items.value.find((item) => item.id === props.id))
watch(
  () => props.id,
  () => (place.value = article.value?.parentId ?? 0),
)

/** Every article outside this one, with the ones it is in. */
const places = computed(() => {
  const list = [{ label: 'Top level', value: 0 }]
  if (props.id === null) return list
  const walk = (nodes: ArticleNode<ArticleItem>[], path: string) => {
    for (const node of nodes) {
      if (node.id === props.id) continue
      const label = path + (node.title || 'Untitled')
      list.push({ label, value: node.id })
      walk(node.children, `${label} / `)
    }
  }
  walk(articleTree(items.value), '')
  return list
})

async function save() {
  if (!article.value) return
  saving.value = true
  try {
    const parentId = place.value || null
    if (parentId !== article.value.parentId) await move(article.value.id, parentId, 100_000)
    emit('close')
  } catch (error) {
    toast.add({ title: errorMessage(error, 'Couldn’t move the article'), color: 'error' })
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="`Move “${article?.title || 'Untitled'}”`"
    description="Articles inside it move along."
  >
    <template #body>
      <UFormField label="Inside">
        <USelectMenu v-model="place" :items="places" value-key="value" class="w-full max-sm:min-h-11" />
      </UFormField>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton color="neutral" variant="ghost" label="Cancel" @click="open = false" />
        <UButton label="Move" :loading="saving" @click="save" />
      </div>
    </template>
  </UModal>
</template>
