import { useSyncExternalStore } from 'react'

export type Toast = { id: number; text: string; error: boolean; link?: string }
let toasts: Toast[] = []
let next = 1
const listeners = new Set<() => void>()
const emit = () => {
  for (const listener of listeners) listener()
}

export function dismiss(id: number) {
  toasts = toasts.filter((toast) => toast.id !== id)
  emit()
}
export function toast(text: string, { error = false, link }: { error?: boolean; link?: string } = {}) {
  const id = next++
  toasts = [...toasts, { id, text, error, link }].slice(-3)
  emit()
  setTimeout(() => dismiss(id), error ? 9000 : 6500)
}
export function useToasts() {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => toasts,
    () => toasts,
  )
}
