import { Connection, Transaction, type PublicKey, type TransactionInstruction } from '@solana/web3.js'
import { useQueryClient } from '@tanstack/react-query'
import { explorerUrl } from '@/lib/api'
import { API_URL } from '@/lib/config'
import { failure, success } from '@/lib/haptics'
import { getState, update } from '@/lib/store'
import { toast } from '@/lib/toast'
import { useWallet } from '@/lib/wallet'

// The server's RPC proxy: the same endpoint the web app sends through, on Devnet or a local validator.
export const connection = new Connection(API_URL + '/rpc', 'confirmed')

const programErrors: Record<number, string> = {
  1: 'Not enough test USDC in this wallet',
  7: 'Order rejected: check collateral, leverage and weights',
  8: 'The pool is at its exposure cap. Try a smaller order',
  9: 'This position already moved on. Refreshing',
  11: 'Nothing to claim yet',
  12: 'Staking request rejected: check the amount',
}

type Failure = { message?: unknown; code?: unknown; logs?: string[] }
const text = (error: unknown) => String((error as Failure)?.message ?? error).split('\n')[0]
const cancelled = (error: unknown) =>
  (error as Failure)?.code === 'ERROR_ASSOCIATION_CANCELLED' ||
  /cancel|declined|user rejected|not signed|authorization (request )?(failed|declined)/i.test(text(error))
const noWallet = (error: unknown) =>
  (error as Failure)?.code === 'ERROR_WALLET_NOT_FOUND' || /no installed wallet|wallet not found/i.test(text(error))
// Mobile Wallet Adapter 2.0 makes sign-only optional; a wallet without it answers "method not found".
const signOnlyMissing = (error: unknown) =>
  (error as Failure)?.code === -32601 || /method not found|not supported|unsupported/i.test(text(error))

export function actionError(error: unknown) {
  const message = text(error)
  const detail = [message, ...((error as Failure)?.logs ?? [])].join(' ')
  const code = /custom program error: 0x([0-9a-f]+)/i.exec(detail)
  if (noWallet(error)) return 'No Solana wallet found on this phone. Install one and try again'
  if (cancelled(error)) return 'Cancelled in the wallet'
  if (/insufficient lamports|insufficient funds for (fee|rent)|no record of a prior credit/i.test(detail)) {
    return 'This wallet needs test SOL for fees'
  }
  if (code && programErrors[parseInt(code[1], 16)]) return programErrors[parseInt(code[1], 16)]
  if (/simulation failed|failed to send transaction/i.test(message)) return 'Transaction failed'
  if (/network request failed|failed to fetch/i.test(message)) return 'Connection unavailable'
  return message
}

async function confirm(signature: string, lastValidBlockHeight: number) {
  for (let i = 0; i < 45; i++) {
    const status = (await connection.getSignatureStatuses([signature])).value[0]
    if (status?.err) throw new Error('Transaction failed')
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return
    if (i % 5 === 0 && (await connection.getBlockHeight()) > lastValidBlockHeight)
      throw new Error('Transaction expired')
    await new Promise((resolve) => setTimeout(resolve, 700))
  }
  throw new Error('Confirmation pending')
}

export function useConnect() {
  const wallet = useWallet()
  return async function connect() {
    if (getState().busy) return false
    update({ busy: true }, false)
    try {
      await wallet.connect()
      success()
      return true
    } catch (error) {
      if (!cancelled(error) || noWallet(error)) toast(actionError(error), { error: true })
      return false
    } finally {
      update({ busy: false }, false)
    }
  }
}

// Builds a transaction, has the wallet sign it, sends it and waits for confirmation.
// Resolves to the signature, or null when nothing was confirmed (the reason has been shown).
export function useTransact() {
  const wallet = useWallet()
  const queryClient = useQueryClient()
  return async function transact(
    make: (owner: PublicKey) => TransactionInstruction[],
    complete: string | (() => string),
  ): Promise<string | null> {
    const owner = wallet.address
    if (getState().busy || !owner) return null
    update({ busy: true }, false)
    try {
      const instructions = make(owner)
      const latest = await connection.getLatestBlockhashAndContext('confirmed')
      const { blockhash, lastValidBlockHeight } = latest.value
      const transaction = new Transaction({ feePayer: owner, blockhash, lastValidBlockHeight }).add(...instructions)
      let signature: string
      try {
        const signed = await wallet.sign(transaction)
        signature = await connection.sendRawTransaction(signed.serialize(), { maxRetries: 3 })
      } catch (error) {
        if (!signOnlyMissing(error)) throw error
        signature = await wallet.signAndSend(transaction, latest.context.slot)
      }
      await confirm(signature, lastValidBlockHeight)
      success()
      toast(typeof complete === 'function' ? complete() : complete, { link: explorerUrl('tx', signature) })
      return signature
    } catch (error) {
      failure()
      toast(actionError(error), { error: true })
      return null
    } finally {
      update({ busy: false }, false)
      void queryClient.invalidateQueries({ queryKey: ['view'] })
    }
  }
}
