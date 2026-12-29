import { type JsonRpcProvider } from '@ethersproject/providers'
import { type BaseError } from 'viem'
import { logError } from '../exceptions'
import ErrorCodes from '../exceptions/ErrorCodes'

const getEnsClient = async (rpcProvider: JsonRpcProvider) => {
  // Loaded on demand to keep viem out of the main bundle
  const { createEnsClient } = await import('./client')
  return createEnsClient(rpcProvider)
}

// ENS domains can have any TLD, so just check that it ends with a dot-separated tld
const DOMAIN_RE = /[^.]+[.][^.]+$/iu

export function isDomain(domain: string): boolean {
  return DOMAIN_RE.test(domain)
}

export const resolveName = async (rpcProvider: JsonRpcProvider, name: string): Promise<string | undefined> => {
  try {
    const client = await getEnsClient(rpcProvider)
    return (await client.resolveName(name)) || undefined
  } catch (e) {
    const err = e as BaseError
    logError(ErrorCodes._101, err.shortMessage || err.message)
  }
}

export const lookupAddress = async (rpcProvider: JsonRpcProvider, address: string): Promise<string | undefined> => {
  try {
    const client = await getEnsClient(rpcProvider)
    return (await client.lookupAddress(address)) || undefined
  } catch (e) {
    const err = e as BaseError
    logError(ErrorCodes._101, err.shortMessage || err.message)
  }
}
