<script setup lang="ts">
import type { DropdownMenuItem } from '@nuxt/ui'
import { leavesNothing } from '#shared/utils/article/editor'

/** An open article: written in place by admins and members, read by viewers. */
const props = defineProps<{ id: number; editable: boolean; people: PublicUser[] }>()
const emit = defineEmits<{ create: [parentId: number]; move: [id: number]; remove: [id: number] }>()

const toast = useToast()
const deleted = useDeletedArticles()
const { items } = useArticles()
const { url } = useSitePaths()
const {
  article,
  error,
  status,
  reload,
  loaded,
  title,
  body,
  theirs,
  saving,
  failed,
  dirty,
  useTheirs,
  live,
  connecting,
  save,
  keepBoth,
  publish,
} = useArticleEditing(
  props.id,
  () => props.editable,
  () => text.value?.markdown(),
)

const text = useTemplateRef<{ focus: () => void; markdown: () => string | undefined }>('text')
const titleField = useTemplateRef<{ textareaRef: HTMLTextAreaElement | null }>('titleField')
const sharedTitle = useSharedText(
  () => (live.value?.state.document ? live.value.doc.getText('title') : null),
  () => titleField.value?.textareaRef,
)
const shownTitle = computed({
  get: () => (live.value?.state.document ? sharedTitle.value.value : title.value),
  set: (value) => (live.value ? sharedTitle.write(value) : (title.value = value)),
})
const state = computed(() => live.value?.state)
/** Writing stops where nothing written would be kept. */
const stopped = computed(
  () => connecting.value || state.value?.status === 'ended' || (!!live.value && !state.value?.document),
)
const progress = computed(() => {
  if (state.value?.status === 'offline') return dirty.value ? 'Offline, not saved yet' : 'Offline'
  return dirty.value || saving.value ? 'Saving…' : 'Saved'
})
const problem = computed(() => {
  if (state.value?.status === 'ended') {
    return {
      title: 'You can’t write in this article any more',
      description: 'Your access changed, or Tenzi was updated. Reload the page to go on.',
    }
  }
  if (state.value?.problem === 'too_long') {
    return {
      title: 'Your changes aren’t saved',
      description: 'The article is too long. Move a part to another article.',
    }
  }
  if (state.value?.problem) {
    return { title: 'Your changes aren’t saved yet', description: 'Tenzi keeps trying. Leave this page open.' }
  }
  return null
})
const busy = ref(false)
const confirmPublish = ref(false)

const parents = computed(() => {
  const list: ArticleItem[] = []
  let at = items.value.find((item) => item.id === props.id)?.parentId
  while (at && list.length < 20) {
    const parent = items.value.find((item) => item.id === at)
    if (!parent) break
    list.unshift(parent)
    at = parent.parentId
  }
  return list
})

async function run(work: () => Promise<unknown>, fallback: string) {
  busy.value = true
  try {
    await work()
  } catch (e) {
    toast.add({ title: errorMessage(e, fallback), color: 'error' })
  } finally {
    busy.value = false
  }
}
const changed = computed(() => !!article.value?.published && (article.value.changed || dirty.value))
function setPublished(published: boolean) {
  confirmPublish.value = false
  return run(
    async () => {
      if (!(await publish(published))) return
      toast.add({
        title: published ? 'Published in the help centre' : 'Taken out of the help centre',
        icon: 'i-lucide-circle-check',
        color: 'success',
      })
    },
    published ? 'Couldn’t publish the article' : 'Couldn’t unpublish the article',
  )
}
const keepMine = () =>
  run(async () => {
    const copy = await keepBoth()
    if (copy) await navigateTo(`/articles/${copy.id}`)
  }, 'Couldn’t save your version')

async function copyLink() {
  await navigator.clipboard.writeText(url(article.value!.publicPath!))
  toast.add({ title: 'Public link copied', icon: 'i-lucide-circle-check', color: 'success' })
}
const menu = computed<DropdownMenuItem[][]>(() => [
  ...(article.value?.publicPath
    ? [
        [
          {
            label: 'View in the help centre',
            icon: 'i-lucide-external-link',
            to: article.value.publicPath,
            target: '_blank' as const,
          },
          { label: 'Copy public link', icon: 'i-lucide-link', onSelect: copyLink },
          ...(props.editable
            ? [{ label: 'Unpublish', icon: 'i-lucide-globe-lock', onSelect: () => void setPublished(false) }]
            : []),
        ],
      ]
    : []),
  ...(props.editable
    ? [
        [
          { label: 'Add an article inside', icon: 'i-lucide-plus', onSelect: () => emit('create', props.id) },
          { label: 'Move…', icon: 'i-lucide-corner-down-right', onSelect: () => emit('move', props.id) },
        ],
        [
          {
            label: 'Delete…',
            icon: 'i-lucide-trash-2',
            color: 'error' as const,
            onSelect: () => emit('remove', props.id),
          },
        ],
      ]
    : []),
])

async function upload(file: File) {
  if (file.size > UPLOAD_LIMITS.maxBytes) {
    toast.add({ title: `${file.name} is larger than ${UPLOAD_LIMITS.maxSize}`, color: 'error' })
    return null
  }
  const form = new FormData()
  form.append('files', file)
  try {
    const [stored] = await $fetch<AttachmentDTO[]>(`/api/articles/${props.id}/files`, { method: 'POST', body: form })
    // Round brackets would end the address in Markdown.
    return stored ? { name: stored.name, url: stored.url.replaceAll('(', '%28').replaceAll(')', '%29') } : null
  } catch (e) {
    toast.add({ title: errorMessage(e, `Couldn’t upload ${file.name}`), color: 'error' })
    return null
  }
}

// Leaving saves first. What can't be saved is only given up knowingly.
async function leave() {
  if (leavesNothing({ editable: props.editable, dirty: dirty.value, deletedHere: deleted.value.includes(props.id) })) {
    return true
  }
  if (await save()) return true
  // oxlint-disable-next-line no-alert -- the browser's own question, as when closing the tab
  return window.confirm('Your last changes aren’t saved. Leave without them?')
}
onBeforeRouteLeave(leave)
onBeforeRouteUpdate((to, from) => (to.params.id === from.params.id ? true : leave()))
function warn(event: BeforeUnloadEvent) {
  if (props.editable && dirty.value) event.preventDefault()
}
onMounted(() => window.addEventListener('beforeunload', warn))
onBeforeUnmount(() => window.removeEventListener('beforeunload', warn))

const shown = computed(() =>
  boldMentions(
    body.value,
    props.people.flatMap((person) => person.username ?? []),
  ),
)
const touch = 'max-lg:min-h-11 max-lg:min-w-11 max-lg:justify-center'

useSeoMeta({ title: () => shownTitle.value || 'Knowledge base' })
await loaded()
</script>

<template>
  <div v-if="error" class="p-4 sm:p-6">
    <UEmpty
      v-if="error.statusCode === 404"
      icon="i-lucide-file-x"
      title="This article is gone"
      description="Someone on the team may have deleted it."
      :actions="[{ label: 'All articles', to: '/articles', color: 'neutral', variant: 'outline' }]"
    />
    <UAlert
      v-else
      color="error"
      variant="subtle"
      title="Couldn’t load the article"
      :actions="[{ label: 'Try again', loading: status === 'pending', onClick: () => void reload() }]"
    />
  </div>
  <div v-else-if="article" class="flex min-h-0 flex-1 flex-col">
    <div class="flex min-h-12 items-center gap-2 border-b border-default px-2 sm:px-4">
      <UButton
        to="/articles"
        icon="i-lucide-arrow-left"
        color="neutral"
        variant="ghost"
        aria-label="All articles"
        class="lg:hidden"
        :class="touch"
      />
      <nav
        v-if="parents.length"
        aria-label="Inside"
        class="hidden min-w-0 items-center gap-1 text-sm text-muted sm:flex"
      >
        <template v-for="parent in parents" :key="parent.id">
          <NuxtLink :to="`/articles/${parent.id}`" class="truncate hover:text-highlighted">
            {{ parent.title || 'Untitled' }}
          </NuxtLink>
          <span aria-hidden="true" class="text-dimmed">/</span>
        </template>
      </nav>
      <p class="ml-auto shrink-0 text-xs text-muted">
        <template v-if="editable && !theirs && !failed && !problem && !connecting">{{ progress }}</template>
      </p>
      <ArticlePeople v-if="state?.people.length" :people="state.people" />
      <template v-if="editable">
        <UButton
          v-if="!article.published"
          label="Publish"
          :loading="busy"
          :disabled="!shownTitle.trim() || !!theirs"
          :class="touch"
          @click="confirmPublish = true"
        />
        <UButton
          v-else-if="changed"
          label="Publish changes"
          :loading="busy"
          :disabled="!shownTitle.trim() || !!theirs"
          :class="touch"
          @click="setPublished(true)"
        />
        <span v-else class="flex shrink-0 items-center gap-1.5 text-sm text-muted">
          <UIcon name="i-lucide-globe" class="size-4" />Published
        </span>
      </template>
      <UDropdownMenu v-if="menu.length" :items="menu" :content="{ align: 'end' }">
        <UButton icon="i-lucide-ellipsis" color="neutral" variant="ghost" aria-label="Article actions" :class="touch" />
      </UDropdownMenu>
    </div>

    <div class="min-h-0 flex-1 overflow-y-auto">
      <div class="mx-auto w-full max-w-3xl px-4 py-6 sm:px-10 sm:py-10">
        <UAlert
          v-if="theirs"
          color="warning"
          variant="subtle"
          icon="i-lucide-users"
          class="mb-6"
          :title="`${theirs.updatedByName ?? 'Someone'} changed this article while you were writing`"
          description="Your changes aren’t saved."
          :actions="[
            {
              label: 'Keep mine as a separate article',
              color: 'neutral',
              variant: 'outline',
              loading: busy,
              onClick: () => void keepMine(),
            },
            { label: 'Use their version', color: 'neutral', variant: 'ghost', onClick: useTheirs },
          ]"
        />
        <UAlert
          v-else-if="failed"
          color="error"
          variant="subtle"
          class="mb-6"
          title="Your changes aren’t saved"
          :description="failed"
          :actions="[{ label: 'Try again', loading: saving, onClick: () => void save() }]"
        />

        <UAlert
          v-else-if="problem"
          :color="state?.status === 'ended' ? 'warning' : 'error'"
          variant="subtle"
          class="mb-6"
          v-bind="problem"
        />

        <template v-if="editable">
          <UTextarea
            ref="titleField"
            v-model="shownTitle"
            :readonly="stopped"
            :rows="1"
            autoresize
            :autofocus="!article.title && !article.body"
            variant="none"
            placeholder="Untitled"
            aria-label="Title"
            :maxlength="ARTICLE_TITLE_MAX"
            class="w-full"
            :ui="{
              base: 'p-0 text-[2rem] sm:text-[2rem] md:text-[2rem] leading-tight font-extrabold tracking-[-0.035em] text-highlighted resize-none',
            }"
            @keydown="sharedTitle.onKeydown"
            @keydown.enter.prevent="text?.focus()"
          />
          <ClientOnly>
            <!-- Another document is another editor. -->
            <ArticleTextEditor
              v-if="!stopped"
              ref="text"
              :key="state?.document ?? 0"
              v-model="body"
              :live="live ?? undefined"
              :people="people"
              :upload="upload"
              class="mt-4"
            />
            <MDC v-else-if="body" :value="body" :parser-options="userMarkdown" class="mt-4 break-words" />
            <template #fallback>
              <MDC v-if="body" :value="body" :parser-options="userMarkdown" class="mt-4 break-words" />
            </template>
          </ClientOnly>
        </template>
        <template v-else>
          <h1 class="title-page break-words">{{ title || 'Untitled' }}</h1>
          <MDC v-if="body" :value="shown" :parser-options="userMarkdown" class="mt-4 break-words" />
          <p v-else class="mt-4 text-sm text-muted">Nothing is written here yet.</p>
        </template>
      </div>
    </div>

    <UModal
      v-model:open="confirmPublish"
      title="Publish this article?"
      description="Anyone can read it in the help centre, without an account. Articles inside it aren’t published with it."
    >
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton color="neutral" variant="ghost" label="Cancel" @click="confirmPublish = false" />
          <UButton label="Publish" @click="setPublished(true)" />
        </div>
      </template>
    </UModal>
  </div>
</template>
