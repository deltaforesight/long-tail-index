// What Solana mainnet says about a wallet as a Seeker owner: whether it holds a Seeker Genesis Token
// (one is minted per Seeker phone) and the primary .skr name it chose. Both exist only on mainnet,
// so they are read there whatever cluster the pool is on.
// The answer is for display. Granting anything on it would first need the wallet to prove itself
// with Sign-in-with-Solana, because anyone can ask about anyone's address.
import { hasSeekerGenesisToken } from '@solana-mobile/skr-genesis-token';
import { getPrimarySkrDomain } from '@solana-mobile/skr-domain';
import { address, createSolanaRpc } from '@solana/kit';

export function seekerLookup(url) {
  const rpc = createSolanaRpc(url);
  return async wallet => {
    const owner = address(wallet);
    const signal = { abortSignal: AbortSignal.timeout(10_000) };
    const [genesis, name] = await Promise.all([hasSeekerGenesisToken(rpc, owner, signal), getPrimarySkrDomain(rpc, owner, signal)]);
    return { genesis, name };
  };
}
