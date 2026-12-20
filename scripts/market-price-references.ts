// 重算行情参考价快照（price-references）。
// 用法：npm run market:references -- [--date YYYY-MM-DD] [--card ID] [--price-type buyback|sale|unknown]
import configPromise from '@payload-config'
import { getPayload } from 'payload'

import { computePriceReferencesForCards } from '../src/lib/market-pricing'
import { PRICING_PRICE_TYPES, type PricingPriceType } from '../src/lib/price-reference'

interface CliOptions {
  date?: string
  cardIds?: number[]
  priceType?: PricingPriceType
}

function parseArgs(argv: readonly string[]): CliOptions {
  const options: CliOptions = {}
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--date') {
      const value = argv[i + 1] ?? ''
      if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('--date 格式必须为 YYYY-MM-DD')
      options.date = value
      i += 1
    } else if (arg === '--card') {
      const value = Number(argv[i + 1])
      if (!Number.isInteger(value) || value <= 0) throw new Error('--card 必须是正整数')
      options.cardIds = [...(options.cardIds ?? []), value]
      i += 1
    } else if (arg === '--price-type') {
      const value = argv[i + 1] ?? ''
      if (!(PRICING_PRICE_TYPES as readonly string[]).includes(value)) {
        throw new Error(`--price-type 必须是 ${PRICING_PRICE_TYPES.join(' / ')}`)
      }
      options.priceType = value as PricingPriceType
      i += 1
    } else if (arg === '--help' || arg === '-h') {
      console.log('用法：npm run market:references -- [--date YYYY-MM-DD] [--card ID] [--price-type buyback|sale|unknown]')
      process.exit(0)
    } else {
      throw new Error(`未知参数：${arg}`)
    }
  }
  return options
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2))
  const payload = await getPayload({ config: configPromise })
  const summary = await computePriceReferencesForCards(payload, options)
  console.log(
    `[market-references] 完成：卡牌 ${summary.cardCount} 张，价格组 ${summary.groupCount} 组，` +
      `新增 ${summary.created}，更新 ${summary.updated}，跳过已审核 ${summary.skippedReviewed}，清理 ${summary.deleted}`,
  )
  process.exit(0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
