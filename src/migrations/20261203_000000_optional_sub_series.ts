import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * 卡牌子系列改为可选，使后台筛选「子系列 等于 无」能查到没有子系列的卡。
 *
 * 历史背景：cards.sub_series_id NOT NULL 只是为了让旧组合唯一键（dedupe_key）
 * 能参与计算——SQL NULL 不进唯一索引。那个唯一键已在 20261123 迁移中删除，
 * 所以约束本身失去了意义，却让 Payload 的「无」筛选（IS NULL）永远返回空集。
 *
 * 原来的「没有子系列」用空壳子系列文档表示（如「（通用）」）。这里把这些
 * 占位的名字统一转成真正的 NULL。
 */
const PLACEHOLDER_NAMES = ['（通用）', '(通用)', '通用', '无', '无子系列', 'なし', 'None']

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TABLE "cards" ALTER COLUMN "sub_series_id" DROP NOT NULL;
  `)

  // 只改名字明确是占位的记录，避免误伤真实子系列。
  for (const name of PLACEHOLDER_NAMES) {
    await db.execute(sql`
      UPDATE "cards" SET "sub_series_id" = NULL
      WHERE "sub_series_id" IN (SELECT "id" FROM "sub_series" WHERE "name" = ${name});
    `)
  }
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // 恢复旧逻辑：仍存在的空壳文档重新挂回去，无法匹配的行先指向兜底文档。
  await db.execute(sql`
    INSERT INTO "sub_series" ("name", "ip_id", "series_id", "sort", "enabled", "created_at", "updated_at")
    SELECT '（通用）',
      (SELECT "id" FROM "ips" ORDER BY "id" LIMIT 1),
      (SELECT "id" FROM "series" ORDER BY "id" LIMIT 1),
      0, true, NOW(), NOW()
    WHERE NOT EXISTS (SELECT 1 FROM "sub_series" WHERE "name" = '（通用）');

    UPDATE "cards" SET "sub_series_id" = (
      SELECT "id" FROM "sub_series" WHERE "name" = '（通用）' ORDER BY "id" LIMIT 1
    ) WHERE "sub_series_id" IS NULL;
    ALTER TABLE "cards" ALTER COLUMN "sub_series_id" SET NOT NULL;
  `)
}
