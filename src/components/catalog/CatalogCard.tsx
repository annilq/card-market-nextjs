'use client'

// 筛选结果网格卡片（设计图：`-h-index` / 分类筛选下方的卡牌网格）。
//
// 与首页横条卡（`HighValueCard`）分成两个组件：网格里没有卡片底板，图直接
// 铺在页面底色上；买取标压在图角，标题/状态+编号/价格构成三行文字。
//
// 设计实测（1920 画板，内容列 1200）：
//   8 列 gap 8；图位 143×200（5:7，object-contain 完整显示，四周浅灰留边）；图下 12 文字；
//   标题两行、状态徽章排在编号前面、价格 24 加粗右对齐；行距 24。
//   标题设计是 16/20，这里按需求放大到 18/22 加粗。稀有度不展示
//   （列表里没有这个字段的位置）。
//   「高价买取」红标 80×30，压在图左上角（内缩 4），右下圆角。
//
// 客户端组件的原因：给了 `onOpen` 时普通左键改成就地弹窗，
// 但元素仍是带 href 的 `<Link>`，中键 / Cmd / Ctrl / Shift 点击照旧开新标签。

import Link from 'next/link'

import { CardImage } from '@/components/CardImage'
import { buybackBadge } from '@/lib/card-badge'
import { statusBadgeClass } from '@/lib/card-status'
import { formatYen } from '@/lib/format'
import { getTranslator } from '@/lib/i18n/t'
import { localizeHref, type Locale } from '@/lib/i18n/locales'
import type { CardView } from '@/lib/types'

export function CatalogCard({
  card,
  locale,
  onOpen,
  priority = false,
}: {
  card: CardView
  locale: Locale
  /** 给了这个回调，普通左键点击就改成弹出卡牌弹窗而不是跳详情页。 */
  onOpen?: (card: CardView) => void
  /** 首屏卡片的图片设 fetchPriority=high，优化 LCP（媒体走 S3 302，不能用 next/image）。 */
  priority?: boolean
}) {
  const t = getTranslator(locale)
  const img = card.images[0]
  // 网格卡位 143–175px：cardUrl 与缩略图都够用，优先更清晰的 cardUrl。
  const src = img?.cardUrl || img?.thumbUrl || img?.url
  const badgeInfo = buybackBadge(card)
  const badge = badgeInfo ? t(badgeInfo.label) : null
  const status = card.cardStatusName?.trim()

  return (
    <Link
      href={localizeHref(`/cards/${card.id}`, locale)}
      prefetch
      onClick={(e) => {
        if (!onOpen) return
        // 修饰键与中键留给浏览器：那是在要求「开新标签 / 新窗口」，
        // 拦下来会把用户想开的新标签页变成一个弹窗。
        if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return
        e.preventDefault()
        onOpen(card)
      }}
      className="group focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-muted flex flex-col"
    >
      <div className="bg-surface p-0.5 md:p-1">
        {/* 图位锁定设计稿的 5:7，与首页横条卡一致：浅灰图框 + 内边距 +
            object-contain，让不同宽高比的卡面都完整显示，不再上下裁切。 */}
        <div className="relative aspect-[5/7] w-full overflow-hidden bg-[#fafafa] p-1.5 dark:bg-surface-2 md:p-2">
          {src ? (
            <CardImage
              src={src}
              alt={img?.alt || card.name}
              loading={priority ? 'eager' : 'lazy'}
              fetchPriority={priority ? 'high' : 'auto'}
              imgClassName="object-contain transition-transform duration-200 ease-out group-hover:scale-[1.03] motion-reduce:transform-none"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center text-[10px] text-hint md:text-sm">
              {t('noImage')}
            </div>
          )}
          {badge && (
            // 压在图左上角：图位的圆角会裁掉徽章左上角，因此只给右下圆角。
            <span className={`absolute top-0 left-0 rounded-full ${badgeInfo!.className} px-1.5 h-5 font-semibold flex items-center justify-center text-white text-[10px] md:px-2 md:h-7.5 md:text-base`}>
              {badge}
            </span>
          )}
        </div>
      </div>

      <div className="pt-1 flex-1 flex flex-col md:pt-2">
        <div className="line-clamp-2 text-xs font-bold leading-tight text-fg flex-1 md:text-base">
          {card.name}
        </div>
        {/* 状态徽章排在编号前面；整行固定占一行，缺编号的卡也不会把价格往上顶。 */}
        <div className="mt-0.5 flex h-4 min-w-0 items-center gap-1 text-[10px] text-faint leading-none md:mt-1 md:h-5 md:gap-1.5 md:text-sm">
          {status && (
            <span
              className={`inline-flex h-4 shrink-0 items-center rounded px-1 text-[9px] font-semibold ${statusBadgeClass(card.cardStatusColor)} md:h-5 md:px-1.5 md:text-xs`}
            >
              {status}
            </span>
          )}
          <span className="min-w-0 truncate tabular-nums">{card.code || t('noCode')}</span>
        </div>
        <div className="mt-1 text-right text-sm font-bold leading-none tabular-nums text-price md:mt-2 md:text-xl">
          {card.stopBuyback
            ? t('stopBuyback')
            : card.price != null
              ? t('priceTag', { price: formatYen(card.price) })
              : t('priceOnRequest')}
        </div>
      </div>
    </Link>
  )
}
