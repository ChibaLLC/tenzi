import type { InjectionKey, Ref, WritableComputedRef } from 'vue'

export const phoneTabsKey: InjectionKey<Ref<boolean>> = Symbol('phone-tabs')
export const phoneTabsPreferenceKey: InjectionKey<WritableComputedRef<boolean>> = Symbol('phone-tabs-preference')

/** An opt-in for each team account on this device, isolated from other sites on the same host. */
export function usePhoneTabsPreference() {
  const { user, internal } = useAccess()
  const enabledFor = useCookie<string[]>('tenzi-phone-tabs', {
    default: () => [],
    path: useSitePaths().cookiePath,
    sameSite: 'lax',
    maxAge: 60 * 60 * 24 * 365,
    watch: 'shallow',
  })
  const ids = computed(() => (Array.isArray(enabledFor.value) ? enabledFor.value : []))

  return computed({
    get: () => internal.value && !!user.value && ids.value.includes(user.value.id),
    set: (enabled: boolean) => {
      const id = user.value?.id
      if (!internal.value || !id) return
      const others = ids.value.filter((saved) => saved !== id)
      enabledFor.value = enabled ? [id, ...others].slice(0, 10) : others
    },
  })
}
