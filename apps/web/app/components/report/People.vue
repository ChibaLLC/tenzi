<script setup lang="ts">
defineProps<{ report: ReportDTO }>()
</script>

<template>
  <section class="panel" aria-labelledby="people-heading">
    <h2 id="people-heading" class="title-group border-b border-default px-4 py-3">Who has what</h2>
    <table v-if="report.people.length" class="w-full text-sm">
      <thead class="text-left text-xs text-muted">
        <tr class="border-b border-default">
          <th scope="col" class="px-4 py-2 font-medium">Assignee</th>
          <th scope="col" class="px-2 py-2 text-right font-medium whitespace-nowrap">Resolved</th>
          <th scope="col" class="px-2 py-2 text-right font-medium whitespace-nowrap">Open now</th>
          <th scope="col" class="px-4 py-2 text-right font-medium whitespace-nowrap">First reply</th>
        </tr>
      </thead>
      <tbody class="divide-y divide-default tabular-nums">
        <tr v-for="p in report.people" :key="p.id">
          <th scope="row" class="max-w-0 w-full truncate px-4 py-2.5 text-left font-medium text-highlighted">
            {{ p.name }}
          </th>
          <td class="px-2 py-2.5 text-right">{{ p.resolved }}</td>
          <td class="px-2 py-2.5 text-right">{{ p.open }}</td>
          <td class="px-4 py-2.5 text-right whitespace-nowrap">{{ reportValue(p.firstReply, 'minutes') }}</td>
        </tr>
      </tbody>
    </table>
    <p v-else class="px-4 py-6 text-sm text-muted">Nobody has been assigned a ticket in these days.</p>
  </section>
</template>
