import { keepPreviousData, useQueries, useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { api, setLocal, type Asset, type Config, type History, type Quotes, type Seeker, type View } from '@/lib/api'
import { syncClock } from '@/lib/clock'
import { remember, useStore } from '@/lib/store'

export const useConfig = () =>
  useQuery({
    queryKey: ['config'],
    queryFn: async () => {
      const config = await api<Config>('/api/config')
      setLocal(config.local)
      return config
    },
    staleTime: Infinity,
    retry: true,
    retryDelay: 3000,
  })

// Pool state, and the wallet's balances and positions when one is connected. Polled like the web app.
export const useView = (wallet: string | undefined) =>
  useQuery({
    queryKey: ['view', wallet ?? ''],
    queryFn: async () => {
      const view = await api<View>('/api/view', wallet ? { wallet } : {})
      syncClock(view.now)
      return view
    },
    refetchInterval: 7000,
  })

// The wallet's Seeker Genesis Token and .skr name, which the server reads from Solana mainnet.
// For display only; a server without this route simply shows nothing.
export const useSeeker = (wallet: string | undefined) =>
  useQuery({
    queryKey: ['seeker', wallet ?? ''],
    queryFn: () => api<Seeker>('/api/seeker', { wallet: wallet ?? '' }),
    enabled: Boolean(wallet),
    staleTime: 10 * 60_000,
    retry: false,
  })

export const useQuotes = (ids: string[]) => {
  const list = [...new Set(ids)].sort().slice(0, 100).join(',')
  return useQuery({
    queryKey: ['prices', list],
    queryFn: () => api<Quotes>('/api/prices', { ids: list }),
    enabled: list.length > 0,
    refetchInterval: 18000,
    placeholderData: keepPreviousData,
  })
}

// Hourly CoinGecko history per asset. The public allowance refills within a minute, so a failure retries
// by itself. The combined result keeps its identity until a history changes, so charts are not redrawn.
export function useHistories(ids: string[]) {
  return useQueries({
    queries: ids.map((id) => ({
      queryKey: ['history', id],
      queryFn: async () => {
        const rows = await api<History>('/api/history', { id })
        if (rows.length < 2) throw new Error('No history')
        return rows
      },
      staleTime: 10 * 60_000,
      retry: 3,
      retryDelay: (attempt: number) => 20_000 * (attempt + 1),
    })),
    combine: (results) => ({
      histories: Object.fromEntries(results.map((result, i) => [ids[i], result.data])) as Record<
        string,
        History | undefined
      >,
      failed: ids.filter((_, i) => results[i]?.isError),
      retry: () => results.forEach((result) => result.isError && void result.refetch()),
    }),
  })
}

export const useTheme = (id: string) =>
  useQuery({
    queryKey: ['theme', id],
    queryFn: () => api<Asset[]>('/api/theme', { id }),
    enabled: id.length > 0,
    staleTime: 60_000,
  })

export const useSearch = (query: string) =>
  useQuery({
    queryKey: ['search', query],
    queryFn: () => api<Asset[]>('/api/search', { q: query }),
    enabled: query.length >= 2,
    staleTime: 60_000,
  })

// Logos, market caps and proper symbols for assets the app has only seen by CoinGecko ID.
const asked = new Set<string>()
export function useAssetDetails(ids: string[]) {
  const meta = useStore((state) => state.meta)
  const unknown = [...new Set(ids)].filter((id) => meta[id]?.cap === undefined && !asked.has(id)).slice(0, 50)
  const key = unknown.join(',')
  useEffect(() => {
    if (!key) return
    const batch = key.split(',')
    for (const id of batch) asked.add(id)
    api<Asset[]>('/api/assets', { ids: key })
      .then(remember)
      // One retry for this batch after half a minute; until then the IDs stay marked as asked.
      .catch(() => setTimeout(() => batch.forEach((id) => asked.delete(id)), 30_000))
  }, [key])
}
