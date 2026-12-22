<script setup lang="ts">
/** Teammates who have the article open to write. */
const props = defineProps<{ people: ArticlePerson[] }>()
const names = computed(() => props.people.map((person) => person.name).join(', '))
</script>

<template>
  <UTooltip :text="`Also here: ${names}`">
    <UAvatarGroup size="xs" :max="3" tabindex="0" role="img" :aria-label="`Also here: ${names}`" class="shrink-0">
      <UAvatar v-for="person in people" :key="person.id" :text="initials(person.name)" :alt="person.name" />
    </UAvatarGroup>
  </UTooltip>
</template>
