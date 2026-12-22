<script setup lang="ts">
const props = defineProps<{ answer: ReportAnswer }>()
/** Median times and percentages say little without how many tickets they come from. */
const samples = computed(() => props.answer.unit !== 'count')
const about = computed(() => (props.answer.about === 'chats' ? 'Chats' : 'Tickets'))
</script>

<template>
  <ReportFrame :answer="answer">
    <div class="max-h-96 overflow-auto">
      <table class="w-full">
        <thead class="text-xs text-muted">
          <tr class="border-b border-default">
            <th scope="col" class="px-4 py-2 text-left font-medium capitalize">{{ answer.by }}</th>
            <th v-if="samples" scope="col" class="px-2 py-2 text-right font-medium">{{ about }}</th>
            <th scope="col" class="px-4 py-2 text-right font-medium">
              {{ { count: about, minutes: 'Median', percent: 'Met' }[answer.unit] }}
            </th>
          </tr>
        </thead>
        <tbody class="divide-y divide-default">
          <tr v-for="r in answer.rows" :key="r.name">
            <th scope="row" class="px-4 py-2 text-left font-normal text-default">
              {{ reportRowName(r.name, answer.by) }}
            </th>
            <td v-if="samples" class="px-2 py-2 text-right text-muted tabular-nums">{{ r.sample }}</td>
            <td class="px-4 py-2 text-right text-highlighted tabular-nums">{{ reportValue(r.value, answer.unit) }}</td>
          </tr>
        </tbody>
      </table>
    </div>
  </ReportFrame>
</template>
