import { revalidateTag } from 'next/cache'
// 用于在调用前判断当前是否处于 Next 请求渲染上下文。脚本（seed / 迁移 / 控制台）
// 里这个 store 为空，revalidateTag 会抛 Invariant，需要先跳过。
import { workAsyncStorage } from 'next/dist/server/app-render/work-async-storage.external'

import type {
  CollectionAfterChangeHook,
  CollectionAfterDeleteHook,
  GlobalAfterChangeHook,
} from 'payload'

/**
 * 后台内容变更后，主动让对应的 Data Cache 标签失效，使前台在下次请求时立即回源重取，
 * 而不是等 TTL 自然过期。配合 src/lib/data.ts 里被调大（甚至 1 天）的 unstable_cache，
 * 既保证了「改完秒级生效」，又避免了重复请求的数据库压力。
 *
 * 注意：revalidateTag 只能在 Next 的请求渲染上下文里调用。集合 / 全局的 afterChange /
 * afterDelete 钩子都是在处理请求的线程里触发的，因此在这里调用是安全的。
 * 但 Payload Local API 在脚本里（seed.ts / 迁移）被调用时不存在这个上下文，
 * revalidateTag 会抛 Invariant: static generation store missing，所以先探测再跳过。
 */
export function revalidateOnChange(tags: string[]): void {
  // 非 Next 渲染上下文（脚本）直接跳过缓存失效，不影响数据写入。
  if (!workAsyncStorage.getStore()) return
  // expire: 0 = 硬失效：下次请求阻塞回源，不再先返回旧内容。
  // 之前用 'max'（stale-while-revalidate），第一次访问往往仍拿到旧价格，
  // 冷门深页（第 7/8 页）可能几小时都停在过期数据上。这里用 Next 16 文档
  // 推荐的 Route Handler 写法（updateTag 仅限 Server Action，不适用后台 REST 写入）。
  for (const tag of tags) {
    revalidateTag(tag, { expire: 0 })
  }
}

/** 生成一个集合用的 afterChange / afterDelete 钩子：变更后失效给定标签。 */
export function revalidateHook(...tags: string[]): CollectionAfterChangeHook & CollectionAfterDeleteHook {
  const hook: CollectionAfterChangeHook & CollectionAfterDeleteHook = () => {
    revalidateOnChange(tags)
  }
  return hook
}

/** 生成一个全局（Global）用的 afterChange 钩子：变更后失效给定标签。 */
export function revalidateGlobalHook(...tags: string[]): GlobalAfterChangeHook {
  return () => {
    revalidateOnChange(tags)
  }
}
