import { JsonRpcProvider, Web3Provider } from '@ethersproject/providers'
import { defaultAbiCoder } from 'ethers/lib/utils'
import { http } from 'viem'
import { resolveName, lookupAddress, isDomain } from '.'
import { createEnsClient } from './client'
import { logError } from '../exceptions'

const UNIVERSAL_RESOLVER = '0xeeeeeeee14d718c2b47d9923deab1335e144eeee'
const RESOLVER = '0x0000000000000000000000000000000000000001'
const ADDRESS = '0x1111111111111111111111111111111111111111'

// Response of `UniversalResolver.resolve` with an `addr` record
const encodeAddress = (address: string) =>
  defaultAbiCoder.encode(['bytes', 'address'], [defaultAbiCoder.encode(['address'], [address]), RESOLVER])

// Response of `UniversalResolver.reverse`
const encodeName = (name: string) =>
  defaultAbiCoder.encode(['string', 'address', 'address'], [name, RESOLVER, RESOLVER])

// Revert of `UniversalResolver` for a name without a resolver
const NOT_FOUND = {
  code: 3,
  message: 'execution reverted',
  data: `0x77209fe8${defaultAbiCoder.encode(['bytes'], ['0x']).slice(2)}`,
}

// Revert that asks the client to fetch offchain data (CCIP Read)
const OFFCHAIN_LOOKUP = {
  code: 3,
  message: 'execution reverted',
  data: `0x556f1830${defaultAbiCoder
    .encode(
      ['address', 'string[]', 'bytes', 'bytes4', 'bytes'],
      [UNIVERSAL_RESOLVER, ['https://gateway.example/{sender}/{data}'], '0x1234', '0x12345678', '0x'],
    )
    .slice(2)}`,
}

const createProvider = (ethCall: () => Promise<string>, chainId = 1) => {
  const request = jest.fn(({ method }: { method: string; params?: any[] }) =>
    method === 'eth_call' ? ethCall() : Promise.resolve(`0x${chainId.toString(16)}`),
  )
  const getCallTargets = () =>
    request.mock.calls.filter(([{ method }]) => method === 'eth_call').map(([{ params }]) => params?.[0].to)

  return { provider: new Web3Provider({ request }), getCallTargets }
}

// mock logError
jest.mock('../exceptions', () => ({
  logError: jest.fn(),
}))

jest.mock('viem', () => {
  const viem = jest.requireActual('viem')
  return { ...viem, http: jest.fn(viem.http) }
})

describe('domains', () => {
  beforeEach(() => {
    jest.clearAllMocks()
  })

  describe('isDomain', () => {
    it('should check the domain format', async () => {
      expect(isDomain('safe.eth')).toBe(true)
      expect(isDomain('safe.com')).toBe(true)
      expect(isDomain('test.safe.xyz')).toBe(true)
      expect(isDomain('safe.')).toBe(false)
      expect(isDomain('0x123')).toBe(false)
    })
  })

  describe('resolveName', () => {
    it.each([
      ['Ethereum', 1],
      ['Sepolia', 11155111],
    ])('should resolve names through the Universal Resolver on %s', async (_, chainId) => {
      const { provider, getCallTargets } = createProvider(() => Promise.resolve(encodeAddress(ADDRESS)), chainId)

      expect(await resolveName(provider, 'Test.eth')).toBe(ADDRESS)
      expect(getCallTargets()).toEqual([UNIVERSAL_RESOLVER])
    })

    it('should return undefined if no address is set', async () => {
      const { provider } = createProvider(() => Promise.resolve(encodeAddress(`0x${'0'.repeat(40)}`)))

      expect(await resolveName(provider, 'test.eth')).toBe(undefined)
      expect(logError).not.toHaveBeenCalled()
    })

    it('should return undefined and log on error', async () => {
      const { provider } = createProvider(() => Promise.reject({ code: 4001, message: 'bad resolveName' }))

      expect(await resolveName(provider, 'safe.eth')).toBe(undefined)
      expect(logError).toHaveBeenCalledWith('101: Failed to resolve the address', expect.any(String))
    })

    it.each([
      ['not nested', (error: object) => error],
      ['nested in data', (error: object) => ({ code: -32603, message: 'Internal error', data: error })],
      [
        'nested in data.originalError',
        (error: object) => ({ code: -32603, message: 'execution reverted', data: { originalError: error } }),
      ],
      ['nested as JSON', (error: object) => ({ code: -32603, message: 'Error', body: JSON.stringify({ error }) })],
    ])('should read reverts from wallet errors (%s)', async (_, wrapError) => {
      global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        headers: new Map([['Content-Type', 'application/json']]),
        json: () => Promise.resolve({ data: '0x5678' }),
      })

      const ethCall = jest
        .fn()
        .mockRejectedValueOnce(wrapError(OFFCHAIN_LOOKUP))
        .mockResolvedValueOnce(encodeAddress(ADDRESS))
        .mockRejectedValueOnce(wrapError(NOT_FOUND))
      const { provider } = createProvider(ethCall)

      expect(await resolveName(provider, 'offchain.eth')).toBe(ADDRESS)
      expect(await resolveName(provider, 'missing.eth')).toBe(undefined)
      expect(ethCall).toHaveBeenCalledTimes(3)
      expect(logError).not.toHaveBeenCalled()
    })

    it('should not look up names on chains without ENS', async () => {
      const { provider, getCallTargets } = createProvider(() => Promise.resolve(encodeAddress(ADDRESS)), 100)

      expect(await resolveName(provider, 'test.eth')).toBe(undefined)
      expect(getCallTargets()).toEqual([])
      expect(logError).toHaveBeenCalledWith('101: Failed to resolve the address', 'ENS is not supported on chain 100')
    })
  })

  describe('lookupAddress', () => {
    it('look up addresses through the Universal Resolver', async () => {
      const { provider, getCallTargets } = createProvider(() => Promise.resolve(encodeName('safe.eth')))

      expect(await lookupAddress(provider, ADDRESS)).toBe('safe.eth')
      expect(getCallTargets()).toEqual([UNIVERSAL_RESOLVER])
    })

    it.each(['safe\u200b.eth', 'Safe.eth'])('should ignore names that are not normalized (%j)', async (name) => {
      const { provider } = createProvider(() => Promise.resolve(encodeName(name)))

      expect(await lookupAddress(provider, ADDRESS)).toBe(undefined)
    })

    it.each([
      ['format', 'safe'],
      ['checksum', '0xD8dA6BF26964aF9D7eEd9e03E53415D37aA96045'],
    ])('should not look up addresses with an invalid %s', async (_, address) => {
      const { provider, getCallTargets } = createProvider(() => Promise.resolve(encodeName('safe.eth')))

      expect(await lookupAddress(provider, address)).toBe(undefined)
      expect(getCallTargets()).toEqual([])
    })

    it('should log an error if lookup fails', async () => {
      const { provider } = createProvider(() => Promise.reject({ code: 4001, message: 'bad lookupAddress' }))

      expect(await lookupAddress(provider, ADDRESS)).toBe(undefined)
      expect(logError).toHaveBeenCalledWith('101: Failed to resolve the address', expect.any(String))
    })
  })

  describe('createEnsClient', () => {
    it('should use the RPC URL of the given provider', async () => {
      const provider = new JsonRpcProvider('https://rpc.example', 1)
      jest.spyOn(provider, 'getNetwork').mockResolvedValue({ chainId: 1, name: 'homestead' })

      await createEnsClient(provider)

      expect(http).toHaveBeenCalledWith('https://rpc.example')
    })
  })
})
