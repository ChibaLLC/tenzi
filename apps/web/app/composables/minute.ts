/** The time, moving on every half minute: for "due in 5m". The same on the server and at first in the browser. */
export function useMinute() {
  const now = useState('minute', () => Date.now())
  onMounted(() => {
    now.value = Date.now()
    const timer = setInterval(() => (now.value = Date.now()), 30_000)
    onBeforeUnmount(() => clearInterval(timer))
  })
  return now
}
