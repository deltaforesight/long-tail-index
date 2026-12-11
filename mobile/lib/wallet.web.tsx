// Browser stand-in for Mobile Wallet Adapter, used only to preview the screens with `expo start --web`.
// It signs with a throwaway key kept in this browser. The Android app never loads this file.
import { Keypair, type Transaction } from '@solana/web3.js'
import { createContext, useContext, useMemo, useState, type PropsWithChildren } from 'react'
import type { Wallet } from '@/lib/wallet-types'

const KEY = 'lti.preview-key'
function previewKey() {
  try {
    return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(localStorage.getItem(KEY) ?? '')))
  } catch {
    const keypair = Keypair.generate()
    localStorage.setItem(KEY, JSON.stringify([...keypair.secretKey]))
    return keypair
  }
}

const Context = createContext<Wallet | null>(null)

export function WalletProvider({ children }: PropsWithChildren) {
  const [keypair, setKeypair] = useState<Keypair | null>(null)
  const wallet = useMemo<Wallet>(
    () => ({
      address: keypair?.publicKey,
      label: keypair ? 'Preview key' : undefined,
      connect: async () => {
        const next = previewKey()
        setKeypair(next)
        return next.publicKey
      },
      disconnect: async () => setKeypair(null),
      sign: async (transaction: Transaction) => {
        if (!keypair) throw new Error('Connect a wallet first')
        transaction.partialSign(keypair)
        return transaction
      },
      signAndSend: async () => {
        throw new Error('The preview key only signs')
      },
    }),
    [keypair],
  )
  return <Context.Provider value={wallet}>{children}</Context.Provider>
}

export function useWallet(): Wallet {
  const wallet = useContext(Context)
  if (!wallet) throw new Error('WalletProvider is missing')
  return wallet
}
