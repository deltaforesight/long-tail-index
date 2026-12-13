// The browser preview already has Web Crypto; it only lacks Node's Buffer, which the Solana libraries expect.
import { Buffer } from 'buffer'

globalThis.Buffer ??= Buffer
