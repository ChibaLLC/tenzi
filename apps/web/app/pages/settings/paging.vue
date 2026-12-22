<script setup lang="ts">
/** Settings > Paging settings (admins): limits, heartbeat, reminders and escalation. See docs/admin/paging.md. */
definePageMeta({ middleware: ['auth', 'admin'] })
useSeoMeta({ title: 'Paging settings · Settings' })
</script>

<template>
  <div class="space-y-6">
    <div>
      <h1 class="title-page">Paging settings</h1>
      <p class="mt-2 max-w-2xl text-[15px] text-pretty text-muted">
        How Tenzi pages the team for the whole workspace. The pages themselves are under
        <ULink to="/paging" class="text-primary">Paging</ULink>; where they go is under
        <ULink to="/settings/alert-channels" class="text-primary">Alert channels</ULink>.
      </p>
    </div>
    <PagingWorkspaceSettings />
  </div>
</template>
