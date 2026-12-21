import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    ALTER TYPE "public"."enum_market_sources_kind" ADD VALUE IF NOT EXISTS 'image-upload';
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    UPDATE "market_sources" SET "kind" = NULL WHERE "kind" = 'image-upload';
    ALTER TYPE "public"."enum_market_sources_kind" RENAME TO "enum_market_sources_kind_prev";
    CREATE TYPE "public"."enum_market_sources_kind" AS ENUM('x-account', 'x-post', 'web-list', 'web-page');
    ALTER TABLE "market_sources" ALTER COLUMN "kind" TYPE "public"."enum_market_sources_kind" USING "kind"::text::"public"."enum_market_sources_kind";
    DROP TYPE "public"."enum_market_sources_kind_prev";
  `)
}
