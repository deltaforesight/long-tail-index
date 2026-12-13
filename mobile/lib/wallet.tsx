// The wallet, through Mobile Wallet Adapter: Seed Vault Wallet on a Seeker, or any MWA wallet on Android.
import type { Transaction } from '@solana/web3.js'
import { MobileWalletProvider, useMobileWallet, type AppIdentity } from '@wallet-ui/react-native-web3js'
import type { PropsWithChildren } from 'react'
import { API_URL, APP_NAME } from '@/lib/config'
import type { Wallet } from '@/lib/wallet-types'

// Wallets show this while asking to authorize. The site only exists for an HTTPS server.
const identity: AppIdentity = API_URL.startsWith('https://')
  ? { name: APP_NAME, uri: API_URL, icon: 'icon.png' }
  : { name: APP_NAME }

export function WalletProvider({ children }: PropsWithChildren) {
  return (
    <MobileWalletProvider chain="solana:devnet" endpoint={API_URL + '/rpc'} identity={identity}>
      {children}
    </MobileWalletProvider>
  )
}

export function useWallet(): Wallet {
  const { account, connect, disconnect, signTransaction, signAndSendTransaction } = useMobileWallet()
  return {
    // The wallet SDK's cache rehydrates publicKey as a PublicKey; address is stored as a string.
    address: account?.publicKey,
    label: account?.label,
    connect: async () => (await connect()).publicKey,
    disconnect,
    sign: (transaction: Transaction) => signTransaction(transaction),
    signAndSend: (transaction: Transaction, minContextSlot: number) =>
      signAndSendTransaction(transaction, minContextSlot),
  }
}
