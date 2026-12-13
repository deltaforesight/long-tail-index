import { Redirect, useLocalSearchParams } from 'expo-router'
import { useEffect } from 'react'
import { loadIndex } from '@/lib/load-index'
import { toast } from '@/lib/toast'

// longtail://i?i=bitcoin~5000,ethereum~5000 opens the app on that index.
export default function IndexLink() {
  const { i } = useLocalSearchParams<{ i?: string }>()
  useEffect(() => {
    if (i && !loadIndex(i)) toast('That link does not hold a valid index', { error: true })
  }, [i])
  return <Redirect href="/" />
}
