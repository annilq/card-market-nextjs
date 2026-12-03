import { unstable_cache } from 'next/cache'
import { getPayloadClient } from './payload'
import { renderRichText } from './richtext'
import {
  DEFAULT_CARD_SORT,
  type AnnouncementView,
  type BannerView,
  type CardListResult,
  type CardQuery,
  type CardSort,
  type CardView,
  type FacetView,
  type ImageView,
  type InfoPageView,
  type ShopView,
  type SiteSettingsView,
} from './types'
import type { Media } from '@/payload-types'

export type { SiteSettingsView }

const SORT_MAP: Record<CardSort, string | string[]> = {
  // stopBuyback 必须是首个键：停收卡永远归入末组（三个买取标记互斥，停收卡不会同时挂高价 / 不减额标）。
  // 组内先按买取等级、再按价格倒序。末位 id 让价格 / 时间并列时仍有唯一次序，
  // 否则 LIMIT / OFFSET 分页可能重复或漏掉某些行（停收卡通常价格为空，最容易并列）。
  default: ['stopBuyback', '-isNoDeduction', '-isHighValue', '-price', 'id'],
  price_desc: ['-price', 'id'],
  price_asc: ['price', 'id'],
  newest: ['-createdAt', 'id'],
  oldest: ['createdAt', 'id'],
}

const relId = (value: unknown): number | null => {
  if (value == null) return null
  if (typeof value === 'object') return (value as { id?: number }).id ?? null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** Payload 文档 id 在不同 API 下可能是 string 或 number，统一收成 number 以匹配视图模型。 */
const toId = (value: unknown): number => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const relName = (value: unknown): string | null => {
  if (value && typeof value === 'object' && 'name' in (value as Record<string, unknown>)) {
    return String((value as { name: string }).name)
  }
  return null
}

const relString = (value: unknown, key: string): string | null => {
  if (!value || typeof value !== 'object') return null
  const field = (value as Record<string, unknown>)[key]
  return typeof field === 'string' ? field : null
}

/**
 * 派生尺寸的 URL，但只在它与原图长宽比一致时返回。
 *
 * 旧配置把 thumb / card 写成 480×480 / 800×800，sharp 按 cover 居中裁切：
 * 竖版卡面的上下会被切掉，首页再按 5:7 显示又切一次。改配置只影响新上传的图，
 * 已生成的派生图仍是裁切版，所以这里按长宽比把关——比例变了的派生图不是
 * 「这张图的缩略图」，返回 null 让调用方退回原图。2% 容差吸收像素取整。
 */
function intactSizeUrl(
  media: Media,
  size: { url?: string | null; width?: number | null; height?: number | null } | undefined,
): string | null {
  if (!size?.url) return null
  const originalWidth = media.width
  const originalHeight = media.height
  if (!originalWidth || !originalHeight || !size.width || !size.height) return size.url
  const originalRatio = originalWidth / originalHeight
  const sizeRatio = size.width / size.height
  return Math.abs(sizeRatio - originalRatio) / originalRatio <= 0.02 ? size.url : null
}

function toImageView(value: unknown): ImageView | null {
  if (!value || typeof value !== 'object') return null
  const media = value as Media
  return {
    url: media.url ?? '',
    alt: media.alt ?? '',
    width: media.width ?? null,
    height: media.height ?? null,
    thumbUrl: intactSizeUrl(media, media.sizes?.thumb),
    cardUrl: intactSizeUrl(media, media.sizes?.card),
    bannerUrl: intactSizeUrl(media, media.sizes?.banner),
  }
}

const toImages = (value: unknown): ImageView[] => {
  if (!Array.isArray(value)) return []
  return value.map(toImageView).filter((image): image is ImageView => Boolean(image))
}

/* eslint-disable @typescript-eslint/no-explicit-any */
type Where = Record<string, any>

// 列表卡片（CatalogCard 组件）从不渲染描述，因此列表视图不调用 renderRichText，
// 省去对每张卡做富文本序列化的无谓 CPU 开销；只有详情页才需要描述 HTML。
function toCardView(doc: any, withDescription = false): CardView {
  return {
    id: toId(doc.id),
    name: doc.name,
    code: doc.code ?? null,
    price: doc.price ?? null,
    ipId: relId(doc.ip),
    ipName: relName(doc.ip),
    seriesId: relId(doc.series),
    seriesName: relName(doc.series),
    subSeriesId: relId(doc.subSeries),
    subSeriesName: relName(doc.subSeries),
    rarityId: relId(doc.rarity),
    rarityName: relName(doc.rarity),
    images: toImages(doc.images),
    isHighValue: Boolean(doc.isHighValue),
    isNoDeduction: Boolean(doc.isNoDeduction),
    stopBuyback: Boolean(doc.stopBuyback),
    cardStatusId: relId(doc.cardStatus),
    cardStatusName: relName(doc.cardStatus),
    cardStatusColor: relString(doc.cardStatus, 'color'),
    descriptionHtml: withDescription ? renderRichText(doc.description) : '',
    createdAt: doc.createdAt,
  }
}

/** 站点设置（Payload Global，单例）。depth 1 已足够（logo 是单层媒体关系），
 * 并用 unstable_cache 缓存 10 分钟——它出现在每个页面的布局里，本是最大的重复查询源。 */
export const getSiteSettings = unstable_cache(
  async (): Promise<SiteSettingsView> => {
    const payload = await getPayloadClient()
    const settings = await payload.findGlobal({
      slug: 'site-settings',
      depth: 1,
      overrideAccess: false,
    })
    return {
      // 不在数据层兜一个中文站名：它会被所有语言的页面共享，导致日语/英语页
      // 显示中文。留空由各组件回退到 t('defaultSiteName')（按界面语言取词）。
      siteName: settings.siteName?.trim() || '',
      intro: settings.intro ?? null,
      logo: toImageView(settings.logo),
      xAccount: settings.xAccount ?? null,
    }
  },
  ['site-settings'],
  // 站点设置出现在每个页面布局里，改动极少；后台改完由 afterChange 钩子主动失效，
  // 因此可以把缓存放到最长（1 天），大幅减少重复读取。
  { revalidate: 86400, tags: ['site-settings'] },
)

/** 首页轮播（单槽位，按 sort 升序）。缓存 5 分钟。 */
export const getBanners = unstable_cache(
  async (): Promise<BannerView[]> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'banners',
      depth: 1,
      overrideAccess: false,
      sort: 'sort',
      limit: 20,
    })
    return result.docs.map((doc) => ({
      id: toId(doc.id),
      title: doc.title ?? null,
      description: doc.description ?? null,
      image: toImageView(doc.image),
      link: doc.link ?? null,
    }))
  },
  ['banners'],
  // 轮播图改动极少，后台改完由 afterChange 钩子主动失效；缓存放到最长（1 天）。
  { revalidate: 86400, tags: ['banners'] },
)

type AnnouncementListOptions = {
  limit?: number
  page?: number
  /** 置顶最多展示几条：置顶再多也只取排序最靠前的这几条（首页用）。 */
  maxPinned?: number
}

type AnnouncementSortInput = {
  isPinned?: boolean | null
  sort?: number | null
  publishedAt?: string | null
  createdAt?: string | null
}

/** 公告的「有效时间」：设了发布时间按发布时间，否则按创建时间（留空 = 立即展示）。 */
function announcementTime(doc: AnnouncementSortInput): number {
  const value = doc.publishedAt ?? doc.createdAt
  const time = value ? Date.parse(value) : 0
  return Number.isNaN(time) ? 0 : time
}

/**
 * 前台展示用的发布时间：新公告在发布时由 beforeChange 自动补 publishedAt；
 * 历史数据可能仍为空，此时回退到创建时间——那些公告创建时即已可见，
 * 创建时间就是它们实际的上线时间。返回 null 只发生在两个字段都缺失的异常数据上。
 */
function announcementPublishedAt(doc: AnnouncementSortInput): string | null {
  return doc.publishedAt ?? doc.createdAt ?? null
}

/**
 * 公告排序：置顶组在前，组内按 sort 升序、再按时间倒序；
 * 未置顶组的 sort 不参与排序——它们只按时间倒序。
 */
function compareAnnouncements(a: AnnouncementSortInput, b: AnnouncementSortInput): number {
  const pinnedDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned))
  if (pinnedDiff !== 0) return pinnedDiff
  if (a.isPinned) {
    const orderDiff = (a.sort ?? 0) - (b.sort ?? 0)
    if (orderDiff !== 0) return orderDiff
  }
  return announcementTime(b) - announcementTime(a)
}

/**
 * 公告列表：置顶优先（置顶内按 sort 升序，其次时间倒序），未置顶按时间倒序。
 *
 * 排序不交给数据库：置顶/未置顶需要两套排序键，且「未设发布时间」要回退到创建时间
 * （Postgres 的 DESC 会把 NULL 排在最前）。公告量小（人工运营），因此一次取回全部
 * 可见条目在内存中排好再分页。这里不能用 Select API 只挑字段——createdAt 是内部字段，
 * 不在 select 结果里，而它正是「未设发布时间」时的排序兜底。
 * 这也修掉了「置顶了 B，首页却看不到」的根因：旧实现先按时间取前 N 条再排置顶，
 * 不在时间窗口里的置顶公告永远进不来。
 *
 * maxPinned 只用于首页：前若干条名额优先给置顶（按置顶排序），剩余名额按时间倒序补满，
 * 补位时**不排除置顶**——置顶超过 maxPinned 条时，多出来的回到时间序里参与。
 * 缓存 10 分钟，后台改完由 afterChange 钩子主动失效。
 */
export const getAnnouncements = unstable_cache(
  async (options: AnnouncementListOptions = {}) => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'announcements',
      depth: 0,
      overrideAccess: false,
      pagination: false,
    })

    const docs = [...result.docs].sort(compareAnnouncements)
    const limit = options.limit ?? 20
    const page = options.page ?? 1
    const total = docs.length
    const totalPages = limit > 0 ? Math.ceil(total / limit) : 0

    let items = docs
    if (options.maxPinned != null) {
      // 前几个名额优先给置顶（按置顶排序）。剩余名额按时间倒序补满，
      // 其余置顶公告也回到时间序里参与：否则「全是置顶、没有非置顶」时，
      // 首页只会显示 maxPinned 条，明明没到上限却有公告被漏掉。
      const head = docs.filter((doc) => doc.isPinned).slice(0, Math.min(options.maxPinned, limit))
      const headIds = new Set(head.map((doc) => toId(doc.id)))
      const rest = docs
        .filter((doc) => !headIds.has(toId(doc.id)))
        .sort((a, b) => announcementTime(b) - announcementTime(a))
        .slice(0, Math.max(0, limit - head.length))
      items = [...head, ...rest]
    } else {
      const start = (page - 1) * limit
      items = docs.slice(start, start + limit)
    }

    return {
      items: items.map(
        (doc): AnnouncementView => ({
          id: toId(doc.id),
          title: doc.title,
          // 列表视图从不渲染正文；详情页由 getAnnouncement 单独取回完整文档。
          bodyHtml: '',
          publishedAt: announcementPublishedAt(doc),
          isPinned: Boolean(doc.isPinned),
        }),
      ),
      total,
      totalPages,
    }
  },
  // unstable_cache 默认已把函数参数（options）纳入缓存键，不同 limit/page 组合各自独立缓存。
  // keyParts 带版本：发布时间展示逻辑上线后强制换一次缓存键，避免旧缓存里 publishedAt 为空
  // 的视图继续把日期藏掉（缓存 TTL 10 分钟，不换键会有一段时间的「看起来没修好」）。
  ['announcements-published-at-v1'],
  { revalidate: 600, tags: ['announcements'] },
)

export const getAnnouncement = unstable_cache(
  async (id: number): Promise<AnnouncementView | null> => {
    const payload = await getPayloadClient()
    try {
      const doc = await payload.findByID({
        collection: 'announcements',
        id,
        depth: 1,
        overrideAccess: false,
      })
      return {
        id: toId(doc.id),
        title: doc.title,
        bodyHtml: renderRichText(doc.body),
        publishedAt: announcementPublishedAt(doc),
        isPinned: Boolean(doc.isPinned),
      }
    } catch {
      return null
    }
  },
  // unstable_cache 默认已把函数参数（id）纳入缓存键。后台改完由 afterChange 钩子主动失效。
  // keyParts 版本同上：换键一次，让旧缓存里的空 publishedAt 失效。
  ['announcement-published-at-v1'],
  { revalidate: 86400, tags: ['announcements'] },
)

/** `getCards` 与 `getHomeCards` 共用的筛选条件：两处各写一遍迟早会走样。 */
function cardFilter(query: CardQuery): Where[] {
  const and: Where[] = []
  if (query.ipIds?.length) and.push({ ip: { in: query.ipIds } })
  if (query.seriesIds?.length) and.push({ series: { in: query.seriesIds } })
  if (query.subSeriesIds?.length) and.push({ subSeries: { in: query.subSeriesIds } })
  if (query.rarityIds?.length) and.push({ rarity: { in: query.rarityIds } })
  if (query.cardStatusIds?.length) and.push({ cardStatus: { in: query.cardStatusIds } })
  // 两个开关都是「买取等级」的子集，同时打开时用户要的是并集；
  // 两个 clause 相 AND 会剩下几乎为空的交集。
  if (query.highValueOnly && query.noDeductionOnly) {
    and.push({ or: [{ isHighValue: { equals: true } }, { isNoDeduction: { equals: true } }] })
  } else if (query.highValueOnly) {
    and.push({ isHighValue: { equals: true } })
  } else if (query.noDeductionOnly) {
    and.push({ isNoDeduction: { equals: true } })
  }
  if (query.minPrice != null || query.maxPrice != null) {
    const price: Where = {}
    if (query.minPrice != null) price.greater_than_equal = query.minPrice
    if (query.maxPrice != null) price.less_than_equal = query.maxPrice
    and.push({ price })
  }
  const q = query.q?.trim()
  // 与后台列表搜索同一组字段：卡名 / 编号 / 稀有度名称。
  // 'rarity.name' 是关系字段的嵌套路径，Payload 会 JOIN rarities 表后按名字做 like。
  if (q) and.push({ or: [{ name: { like: q } }, { code: { like: q } }, { 'rarity.name': { like: q } }] })
  return and
}

/** 卡牌列表：级联筛选 + 价格区间 + 关键词（卡名 / 编号）+ 排序 + 分页。
 * depth 1 已足够（列表只需要 IP/系列/子系列/稀有度的 name，嵌套一层即可），
 * 并用 unstable_cache 缓存 30 分钟——不同筛选/分页/关键词组合各自独立缓存，
 * 重复浏览（包括客户端页面跳转）命中缓存后不再打数据库。 */
export const getCards = unstable_cache(
  async (query: CardQuery = {}): Promise<CardListResult> => {
    const payload = await getPayloadClient()
    const and = cardFilter(query)

    const result = await payload.find({
      collection: 'cards',
      depth: 1,
      overrideAccess: false,
      where: and.length ? { and } : {},
      sort: SORT_MAP[query.sort ?? DEFAULT_CARD_SORT],
      limit: query.limit ?? 48,
      page: query.page ?? 1,
    })

    return {
      items: result.docs.map((doc) => toCardView(doc, false)),
      total: result.totalDocs,
      page: result.page ?? 1,
      totalPages: result.totalPages,
    }
  },
  // unstable_cache 默认已把函数参数（query）纳入缓存键，不同筛选/分页/关键词组合各自独立缓存。
  // 后台改完由 afterChange 钩子主动失效；30 分钟是硬上限，保证即使失效没传达到
  // 某个实例（多实例部署），深页也最多半小时就会回源，不会再出现「改价两小时后还是旧价」。
  // 版本号在排序规则 / 缓存策略变更时递增：Data Cache 会跨部署保留，不换键会继续吃旧缓存。
  ['cards-sort-v3'],
  { revalidate: 1800, tags: ['cards'] },
)

/**
 * 首页卡牌：默认排序不是单一字段，而是「高价组 → 普通组 → 停收组」三段。
 * 因此按同一组筛选并发取三次，各自价格倒序，再按组拼接；停止买取永远排在最后。
 * 用户显式选了其它排序时仍交给 getCards，显式选择优先。
 */
export const getHomeCards = unstable_cache(
  async (query: CardQuery = {}): Promise<CardListResult> => {
    if ((query.sort ?? DEFAULT_CARD_SORT) !== DEFAULT_CARD_SORT) return getCards(query)

    const payload = await getPayloadClient()
    const limit = query.limit ?? 48
    const base = cardFilter(query)
    // stopBuyback 是非空布尔列（默认 false），not_equals: true 等价于「未停收」。
    const find = (clauses: Where[]) =>
      payload.find({
        collection: 'cards',
        depth: 1,
        overrideAccess: false,
        where: { and: [...base, ...clauses] },
        sort: '-price',
        limit,
      })

    const [featured, normal, stopped] = await Promise.all([
      find([
        { stopBuyback: { not_equals: true } },
        { or: [{ isNoDeduction: { equals: true } }, { isHighValue: { equals: true } }] },
      ]),
      find([
        { stopBuyback: { not_equals: true } },
        { isNoDeduction: { equals: false } },
        { isHighValue: { equals: false } },
      ]),
      find([{ stopBuyback: { equals: true } }]),
    ])

    const items = [...featured.docs, ...normal.docs, ...stopped.docs]
      .slice(0, limit)
      .map((doc) => toCardView(doc, false))

    return {
      items,
      total: featured.totalDocs + normal.totalDocs + stopped.totalDocs,
      page: 1,
      totalPages: 1,
    }
  },
  // 与 getCards 区分开：两者的默认排序规则不同，不能共用缓存条目。
  ['home-cards-v2'],
  { revalidate: 1800, tags: ['cards'] },
)

export const getCard = unstable_cache(
  async (id: number): Promise<CardView | null> => {
    const payload = await getPayloadClient()
    try {
      const doc = await payload.findByID({ collection: 'cards', id, depth: 1, overrideAccess: false })
      return toCardView(doc, true)
    } catch {
      return null
    }
  },
  // unstable_cache 默认已把函数参数（id）纳入缓存键。后台改完由 afterChange 钩子主动失效；
  // 与列表一致，30 分钟硬上限兜底，避免详情页长期停留在旧价格。
  undefined,
  { revalidate: 1800, tags: ['cards'] },
)

/** 首页「最新上架」。 */
export async function getLatestCards(limit = 8): Promise<CardView[]> {
  const result = await getCards({ limit, sort: 'newest' })
  return result.items
}

/** 首页「不减额买取」栏目：只取不减额买取卡牌，按后台排序号升序，最多 10 张。 */
export const getHighValueCards = unstable_cache(
  async (limit = 10): Promise<CardView[]> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'cards',
      depth: 1,
      overrideAccess: false,
      where: { isNoDeduction: { equals: true } },
      sort: ['sort', '-createdAt'],
      limit,
    })
    return result.docs.map((doc) => toCardView(doc, false))
  },
  ['high-value-cards-v2'],
  // 与 getCards 共用 cards 标签，后台改完由 afterChange 钩子主动失效；30 分钟硬上限兜底。
  { revalidate: 1800, tags: ['cards'] },
)

/** 筛选用维度：IP → 系列 → 子系列，外加稀有度与卡牌状态。缓存 5 分钟——它出现在
 * 首页与列表页，是最常被重复查询的静态维度。 */
export const getFacets = unstable_cache(
  async (): Promise<{
    ips: FacetView[]
    series: FacetView[]
    subSeries: FacetView[]
    rarities: FacetView[]
    cardStatuses: FacetView[]
  }> => {
    const payload = await getPayloadClient()
    const [ips, series, subSeries, rarities, cardStatuses] = await Promise.all([
      payload.find({ collection: 'ips', depth: 0, overrideAccess: false, limit: 200, sort: 'sort' }),
      payload.find({ collection: 'series', depth: 0, overrideAccess: false, limit: 500, sort: 'sort' }),
      payload.find({ collection: 'sub-series', depth: 0, overrideAccess: false, limit: 1000, sort: 'sort' }),
      payload.find({ collection: 'rarities', depth: 0, overrideAccess: false, limit: 200, sort: 'sort' }),
      payload.find({ collection: 'card-statuses', depth: 0, overrideAccess: false, limit: 200, sort: 'sort' }),
    ])
    return {
      ips: ips.docs.map((doc) => ({ id: toId(doc.id), name: doc.name, sort: doc.sort ?? 0 })),
      series: series.docs.map((doc) => ({
        id: toId(doc.id),
        name: doc.name,
        sort: doc.sort ?? 0,
        parentId: relId(doc.ip),
      })),
      subSeries: subSeries.docs.map((doc) => ({
        id: toId(doc.id),
        name: doc.name,
        sort: doc.sort ?? 0,
        parentId: relId(doc.series),
      })),
      rarities: rarities.docs.map((doc) => ({ id: toId(doc.id), name: doc.name, sort: doc.sort ?? 0 })),
      cardStatuses: cardStatuses.docs.map((doc) => ({ id: toId(doc.id), name: doc.name, sort: doc.sort ?? 0 })),
    }
  },
  ['facets'],
  // 维度（IP/系列/子系列/稀有度/卡牌状态）改动极少，后台改完由 afterChange 钩子主动失效；缓存放最长（1 天）。
  { revalidate: 86400, tags: ['facets'] },
)

export const getShops = unstable_cache(
  async (): Promise<ShopView[]> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'shops',
      depth: 1,
      overrideAccess: false,
      limit: 100,
      sort: 'sort',
    })
    return result.docs.map((doc) => ({
      id: toId(doc.id),
      name: doc.name,
      address: doc.address ?? null,
      lat: doc.lat ?? null,
      lng: doc.lng ?? null,
      phone: doc.phone ?? null,
      businessHours: doc.businessHours ?? null,
      description: doc.description ?? null,
      image: toImageView(doc.image),
    }))
  },
  ['shops'],
  // 门店列表改动极少，后台改完由 afterChange 钩子主动失效；缓存放最长（1 天）。
  { revalidate: 86400, tags: ['shops'] },
)

export const getInfoPage = unstable_cache(
  async (key: string): Promise<InfoPageView | null> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'info-pages',
      depth: 1,
      overrideAccess: false,
      limit: 1,
      where: { pageKey: { equals: key } },
    })
    const doc = result.docs[0]
    if (!doc) return null
    return { id: toId(doc.id), pageKey: doc.pageKey, title: doc.title, bodyHtml: renderRichText(doc.body) }
  },
  // unstable_cache 默认已把函数参数（key）纳入缓存键。后台改完由 afterChange 钩子主动失效。
  undefined,
  { revalidate: 86400, tags: ['info-pages'] },
)

/** 首页「按 IP 浏览」只需要 IP 一层，不值得拉全套维度。 */
export const getIps = unstable_cache(
  async (): Promise<FacetView[]> => {
    const payload = await getPayloadClient()
    const result = await payload.find({
      collection: 'ips',
      depth: 0,
      overrideAccess: false,
      limit: 200,
      sort: 'sort',
    })
    return result.docs.map((doc) => ({ id: toId(doc.id), name: doc.name, sort: doc.sort ?? 0 }))
  },
  ['ips'],
  { revalidate: 300, tags: ['facets'] },
)
