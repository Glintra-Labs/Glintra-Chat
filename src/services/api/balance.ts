import { getApiOrigin } from './client.js'

/**
 * DeepSeek 账户余额查询：GET /user/balance（Bearer API Key）。
 * 平台没有账号密码登录接口，API Key 即凭证；设置页输入 Key 后即可查看余额。
 * 返回各币种的余额明细（通常只有一条 CNY 或 USD）。
 */
export type BalanceInfo = {
  currency: string
  total_balance: string
  granted_balance: string
  topped_up_balance: string
}

export class BalanceError extends Error {
  constructor(
    readonly kind: 'unauthorized' | 'network' | 'http' | 'unavailable',
    message: string,
    readonly status?: number
  ) {
    super(message)
    this.name = 'BalanceError'
  }
}

export const fetchBalance = async (apiKey: string): Promise<BalanceInfo[]> => {
  let response: Response
  try {
    response = await fetch(`${getApiOrigin()}/user/balance`, {
      headers: { Authorization: `Bearer ${apiKey}` },
    })
  } catch (error) {
    throw new BalanceError('network', error instanceof Error ? error.message : String(error))
  }
  if (response.status === 401 || response.status === 403) {
    throw new BalanceError('unauthorized', `HTTP ${response.status}`)
  }
  if (!response.ok) {
    throw new BalanceError('http', `HTTP ${response.status}`, response.status)
  }
  const data = (await response.json()) as { is_available?: boolean; balance_infos?: BalanceInfo[] }
  if (!data.is_available || !Array.isArray(data.balance_infos)) {
    throw new BalanceError('unavailable', 'balance_infos missing')
  }
  return data.balance_infos
}

const CURRENCY_SYMBOLS: Record<string, string> = {
  CNY: '¥',
  USD: '$',
  EUR: '€',
  GBP: '£',
}

export const formatBalance = (info: BalanceInfo): string => {
  const symbol = CURRENCY_SYMBOLS[info.currency] ?? `${info.currency} `
  const total = Number.parseFloat(info.total_balance)
  if (!Number.isFinite(total)) {
    return `${symbol}${info.total_balance}`
  }
  return `${symbol}${total.toFixed(2)}`
}
