import { NextResponse } from 'next/server'
import type { Payload } from 'payload'

import { resolveUserRole, type ModuleSlug } from '@/access/roles'

type AdminAction = 'view' | 'create' | 'update' | 'delete'

interface AuthenticatedUser {
  id: number | string
  email?: string | null
  [key: string]: unknown
}

export type AdminModuleAuthResult =
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; response: NextResponse }

/**
 * Admin 自定义接口的统一鉴权：解析登录用户，再按角色权限矩阵检查模块操作。
 * 管理员角色直接放行；普通角色必须拥有对应模块的对应操作。
 */
export async function requireAdminModule(
  payload: Payload,
  headers: Headers,
  module: ModuleSlug,
  action: AdminAction,
): Promise<AdminModuleAuthResult> {
  let user: AuthenticatedUser | null = null
  try {
    const auth = await payload.auth({ headers })
    user = (auth.user as AuthenticatedUser | null) ?? null
  } catch {
    return { ok: false, response: NextResponse.json({ error: '未授权' }, { status: 401 }) }
  }
  if (!user) {
    return { ok: false, response: NextResponse.json({ error: '未授权' }, { status: 401 }) }
  }

  const reqLike = { payload, user } as unknown as Parameters<typeof resolveUserRole>[0]
  const role = await resolveUserRole(reqLike)
  if (!role) {
    return { ok: false, response: NextResponse.json({ error: '无权操作' }, { status: 403 }) }
  }
  if (role.isAdmin) return { ok: true, user }

  const permission = (role.permissions ?? []).find((item) => item.module === module)
  if (!permission || permission[action] !== true) {
    return { ok: false, response: NextResponse.json({ error: '无权操作' }, { status: 403 }) }
  }
  return { ok: true, user }
}

export function parsePositiveInteger(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0) return value
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 ? parsed : null
  }
  return null
}
