import { afterEach, describe, expect, it, vi } from 'vitest'
import { BalanceError, fetchBalance, formatBalance } from '../src/services/api/balance.js'

const balanceResponse = (overrides: Record<string, unknown> = {}) =>
  ({
    is_available: true,
    balance_infos: [
      {
        currency: 'CNY',
        total_balance: '123.45',
        granted_balance: '23.45',
        topped_up_balance: '100.00',
      },
    ],
    ...overrides,
  })

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('fetchBalance', () => {
  it('解析余额响应', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify(balanceResponse()), { status: 200 }))
    )
    const infos = await fetchBalance('sk-test')
    expect(infos.length).toBe(1)
    expect(infos[0]).toMatchObject({
      currency: 'CNY',
      total_balance: '123.45',
      granted_balance: '23.45',
      topped_up_balance: '100.00',
    })
  })

  it('携带 Bearer 鉴权头', async () => {
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(balanceResponse()), { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await fetchBalance('sk-abc')
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://api.deepseek.com/user/balance')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-abc')
  })

  it('401 报 unauthorized', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 401 })))
    try {
      await fetchBalance('bad-key')
      expect.unreachable()
    } catch (error) {
      expect(error).toBeInstanceOf(BalanceError)
      expect((error as BalanceError).kind).toBe('unauthorized')
    }
  })

  it('网络错误报 network', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => Promise.reject(new Error('offline'))))
    try {
      await fetchBalance('sk-test')
      expect.unreachable()
    } catch (error) {
      expect((error as BalanceError).kind).toBe('network')
    }
  })

  it('is_available 为 false 时报不可用', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ is_available: false }), { status: 200 }))
    )
    try {
      await fetchBalance('sk-test')
      expect.unreachable()
    } catch (error) {
      expect((error as BalanceError).kind).toBe('unavailable')
    }
  })

  it('非 2xx 报 http 并带状态码', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })))
    try {
      await fetchBalance('sk-test')
      expect.unreachable()
    } catch (error) {
      expect((error as BalanceError).kind).toBe('http')
      expect((error as BalanceError).status).toBe(500)
    }
  })
})

describe('formatBalance', () => {
  it('常见币种符号与两位小数', () => {
    expect(formatBalance({ currency: 'CNY', total_balance: '123.4', granted_balance: '0', topped_up_balance: '0' })).toBe(
      '¥123.40'
    )
    expect(formatBalance({ currency: 'USD', total_balance: '5', granted_balance: '0', topped_up_balance: '0' })).toBe(
      '$5.00'
    )
  })

  it('未知币种回退币种代码前缀', () => {
    expect(formatBalance({ currency: 'HKD', total_balance: '1', granted_balance: '0', topped_up_balance: '0' })).toBe(
      'HKD 1.00'
    )
  })
})
