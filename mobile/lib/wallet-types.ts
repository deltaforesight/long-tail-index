import type { PublicKey, Transaction } from '@solana/web3.js'

export type Wallet = {
  address: PublicKey | undefined
  label: string | undefined
  connect: () => Promise<PublicKey>
  disconnect: () => Promise<void>
  // Signs without sending: the app sends through its own server's RPC.
  sign: (transaction: Transaction) => Promise<Transaction>
  // For a wallet that only offers sign-and-send.
  signAndSend: (transaction: Transaction, minContextSlot: number) => Promise<string>
}
