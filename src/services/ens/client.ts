import { type ExternalProvider, type JsonRpcProvider, Web3Provider } from '@ethersproject/providers'
import { type Address, createClient, custom, http } from 'viem'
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
      ? custom(rpcProvider.provider as Required<ExternalProvider>)
      : http(rpcProvider.connection.url)

  const client = createClient({ chain, transport })

  return {
    resolveName: (name: string) => getEnsAddress(client, { name: normalize(name) }),
    lookupAddress: (address: string) => getEnsName(client, { address: address as Address }),
  }
}
