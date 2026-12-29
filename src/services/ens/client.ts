import { type ExternalProvider, type JsonRpcProvider, Web3Provider } from '@ethersproject/providers'
import { getAddress } from 'ethers/lib/utils'
import { type Address, createClient, custom, http, isHex } from 'viem'
import { mainnet, sepolia } from 'viem/chains'
import { getEnsAddress, getEnsName, normalize } from 'viem/ens'

// Chains with an ENS Universal Resolver
const ENS_CHAINS = [mainnet, sepolia]

/**
 * Find the revert data anywhere in an error, like ethers v5 does
 */
const getRevertData = (error: unknown, visited = new Set<unknown>()): string | undefined => {
  if (typeof error === 'string') {
    try {
      return getRevertData(JSON.parse(error), visited)
    } catch {
      return
    }
  }

  if (typeof error !== 'object' || error === null || visited.has(error)) return
  visited.add(error)

  const { message, data } = error as { message?: unknown; data?: unknown }
  if (typeof message === 'string' && message.includes('reverted') && isHex(data)) return data

  for (const value of Object.values(error)) {
    const revertData = getRevertData(value, visited)
    if (revertData) return revertData
  }
}

/**
 * Some wallets nest the error of the node, e.g. in `data.originalError`, where viem doesn't find the revert data.
 * It needs that data to resolve names stored offchain (CCIP Read).
 */
const createWalletTransport = (walletProvider: Required<ExternalProvider>) => {
  const request: typeof walletProvider.request = async (args) => {
    try {
      return await walletProvider.request(args)
    } catch (error) {
      const data = getRevertData(error)
      throw data ? { code: 3, message: 'execution reverted', data } : error
    }
  }

  return custom({ request }, { retryCount: 0 }) // viem would retry reverted calls
}

/**
 * ethers v5 reads the ENS registry directly, which doesn't work with ENSv2.
 * viem goes through the Universal Resolver, using the same RPC as the given provider.
 * @see https://docs.ens.domains/web/ensv2-readiness
 */
export const createEnsClient = async (rpcProvider: JsonRpcProvider) => {
  const { chainId } = await rpcProvider.getNetwork()
  const chain = ENS_CHAINS.find((chain) => chain.id === chainId)

  if (!chain) {
    throw new Error(`ENS is not supported on chain ${chainId}`)
  }

  const transport =
    rpcProvider instanceof Web3Provider
      ? createWalletTransport(rpcProvider.provider as Required<ExternalProvider>)
      : http(rpcProvider.connection.url)

  const client = createClient({ chain, transport })

  return {
    resolveName: (name: string) => getEnsAddress(client, { name: normalize(name) }),
    lookupAddress: async (address: string) => {
      const name = await getEnsName(client, { address: getAddress(address) as Address })
      // viem doesn't check the returned name, which can contain hidden or look-alike characters
      return name && normalize(name) === name ? name : null
    },
  }
}
