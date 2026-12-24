import { type ExternalProvider, type JsonRpcProvider, Web3Provider } from '@ethersproject/providers'
import { createClient, custom, getAddress, http } from 'viem'
import { mainnet, sepolia } from 'viem/chains'
import { getEnsAddress, getEnsName, normalize } from 'viem/ens'

// Chains with an ENS Universal Resolver
const ENS_CHAINS = [mainnet, sepolia]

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
      ? custom(rpcProvider.provider as Required<ExternalProvider>, { retryCount: 0 }) // viem would retry reverted calls
      : http(rpcProvider.connection.url)

  const client = createClient({ chain, transport })

  return {
    resolveName: (name: string) => getEnsAddress(client, { name: normalize(name) }),
    lookupAddress: async (address: string) => {
      const name = await getEnsName(client, { address: getAddress(address) })
      // viem doesn't check the returned name, which can contain hidden or look-alike characters
      return name && normalize(name) === name ? name : null
    },
  }
}
