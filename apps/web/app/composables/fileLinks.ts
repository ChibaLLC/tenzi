/**
 * Where to load attachments from. In the app that's their own address. In the chat bubble on another website there is
 * no cookie to open files with, so each gets a signed link that works for a day (server/utils/file-links.ts).
 */
export function useFileLinks(attachments: () => AttachmentDTO[]) {
  if (useRoute().path !== '/embed/chat') return { linkOf: (file: AttachmentDTO) => file.url }
  const links = useState<Record<number, string>>('embed-file-links', () => ({}))
  watch(
    attachments,
    (files) => {
      for (const { id } of files) {
        if (links.value[id] !== undefined) continue
        links.value[id] = ''
        $fetch<{ url: string }>(`/api/files/${id}/link`, { method: 'POST' })
          .then(({ url }) => (links.value[id] = url))
          .catch(() => delete links.value[id])
      }
    },
    { immediate: import.meta.client },
  )
  return { linkOf: (file: AttachmentDTO) => links.value[file.id] || undefined }
}
