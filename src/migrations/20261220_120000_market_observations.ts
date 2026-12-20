import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * 外部行情：新增 market-sources / market-observations 两个集合并扩展角色权限模块。
 * 关系目标集合需要在 payload_locked_documents_rels 里补对应列与外键。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "public"."enum_market_sources_source_type" AS ENUM('market', 'local');
    CREATE TYPE "public"."enum_market_sources_kind" AS ENUM('x-account', 'x-post', 'web-list', 'web-page');
    CREATE TYPE "public"."enum_market_observations_source_type" AS ENUM('market', 'local');
    CREATE TYPE "public"."enum_market_observations_price_type" AS ENUM('buyback', 'sale', 'unknown');
    CREATE TYPE "public"."enum_market_observations_card_link_source" AS ENUM('none', 'auto', 'manual');
    CREATE TYPE "public"."enum_market_observations_match_decision" AS ENUM('auto_match', 'needs_review', 'no_match', 'error');

    CREATE TABLE "market_sources" (
      "id" serial PRIMARY KEY NOT NULL,
      "source_key" varchar NOT NULL,
      "name" varchar NOT NULL,
      "source_type" "public"."enum_market_sources_source_type" DEFAULT 'market' NOT NULL,
      "kind" "public"."enum_market_sources_kind",
      "target" varchar,
      "region" varchar,
      "enabled" boolean DEFAULT true,
      "notes" varchar,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    CREATE TABLE "market_observations" (
      "id" serial PRIMARY KEY NOT NULL,
      "idempotency_key" varchar NOT NULL,
      "source_id" integer NOT NULL,
      "source_type" "public"."enum_market_observations_source_type" DEFAULT 'market' NOT NULL,
      "source_url" varchar NOT NULL,
      "published_at" timestamp(3) with time zone,
      "image_index" numeric DEFAULT 0,
      "card_index" numeric DEFAULT 0,
      "card_name" varchar,
      "card_name_normalized" varchar,
      "collector_no" varchar,
      "set_code" varchar,
      "series" varchar,
      "era" varchar,
      "rarity" varchar,
      "rarity_normalized" varchar,
      "language" varchar,
      "year" numeric,
      "print_edition" varchar,
      "foil" varchar,
      "illustration_version" varchar,
      "pack_name" varchar,
      "artist" varchar,
      "condition" varchar,
      "price" numeric,
      "price_type" "public"."enum_market_observations_price_type" DEFAULT 'unknown' NOT NULL,
      "currency" varchar DEFAULT 'JPY',
      "evidence" jsonb,
      "confidence" jsonb,
      "attribute_status" jsonb,
      "source_fingerprint" jsonb,
      "card_id" integer,
      "card_link_source" "public"."enum_market_observations_card_link_source" DEFAULT 'none' NOT NULL,
      "match_decision" "public"."enum_market_observations_match_decision" DEFAULT 'no_match' NOT NULL,
      "match_score" numeric,
      "match_margin" numeric,
      "match_candidates" jsonb,
      "matched_at" timestamp(3) with time zone,
      "synced_at" timestamp(3) with time zone,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    ALTER TABLE "market_observations" ADD CONSTRAINT "market_observations_source_id_market_sources_id_fk" FOREIGN KEY ("source_id") REFERENCES "public"."market_sources"("id") ON DELETE set null ON UPDATE no action;
    ALTER TABLE "market_observations" ADD CONSTRAINT "market_observations_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE set null ON UPDATE no action;

    CREATE UNIQUE INDEX "market_sources_source_key_idx" ON "market_sources" USING btree ("source_key");
    CREATE INDEX "market_sources_enabled_idx" ON "market_sources" USING btree ("enabled");
    CREATE INDEX "market_sources_updated_at_idx" ON "market_sources" USING btree ("updated_at");
    CREATE INDEX "market_sources_created_at_idx" ON "market_sources" USING btree ("created_at");

    CREATE UNIQUE INDEX "market_observations_idempotency_key_idx" ON "market_observations" USING btree ("idempotency_key");
    CREATE INDEX "market_observations_source_idx" ON "market_observations" USING btree ("source_id");
    CREATE INDEX "market_observations_published_at_idx" ON "market_observations" USING btree ("published_at");
    CREATE INDEX "market_observations_card_name_idx" ON "market_observations" USING btree ("card_name");
    CREATE INDEX "market_observations_collector_no_idx" ON "market_observations" USING btree ("collector_no");
    CREATE INDEX "market_observations_price_idx" ON "market_observations" USING btree ("price");
    CREATE INDEX "market_observations_card_idx" ON "market_observations" USING btree ("card_id");
    CREATE INDEX "market_observations_synced_at_idx" ON "market_observations" USING btree ("synced_at");
    CREATE INDEX "market_observations_updated_at_idx" ON "market_observations" USING btree ("updated_at");
    CREATE INDEX "market_observations_created_at_idx" ON "market_observations" USING btree ("created_at");

    ALTER TYPE "public"."enum_roles_permissions_module" ADD VALUE IF NOT EXISTS 'market-sources';
    ALTER TYPE "public"."enum_roles_permissions_module" ADD VALUE IF NOT EXISTS 'market-observations';

    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "market_sources_id" integer;
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_market_sources_fk" FOREIGN KEY ("market_sources_id") REFERENCES "public"."market_sources"("id") ON DELETE cascade ON UPDATE no action;
    CREATE INDEX "payload_locked_documents_rels_market_sources_id_idx" ON "payload_locked_documents_rels" USING btree ("market_sources_id");
    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "market_observations_id" integer;
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_market_observations_fk" FOREIGN KEY ("market_observations_id") REFERENCES "public"."market_observations"("id") ON DELETE cascade ON UPDATE no action;
    CREATE INDEX "payload_locked_documents_rels_market_observations_id_idx" ON "payload_locked_documents_rels" USING btree ("market_observations_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "payload_locked_documents_rels_market_observations_id_idx";
    ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_market_observations_fk";
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "market_observations_id";
    DROP INDEX IF EXISTS "payload_locked_documents_rels_market_sources_id_idx";
    ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_market_sources_fk";
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "market_sources_id";

    DELETE FROM "roles_permissions" WHERE "module" IN ('market-sources', 'market-observations');
    ALTER TYPE "public"."enum_roles_permissions_module" RENAME TO "enum_roles_permissions_module_prev";
    CREATE TYPE "public"."enum_roles_permissions_module" AS ENUM(
      'announcements', 'banners', 'cards', 'card-statuses', 'info-pages', 'ips',
      'series', 'sub-series', 'rarities', 'shops', 'messages', 'media', 'site-settings'
    );
    ALTER TABLE "roles_permissions" ALTER COLUMN "module" TYPE "public"."enum_roles_permissions_module" USING "module"::text::"public"."enum_roles_permissions_module";
    DROP TYPE "public"."enum_roles_permissions_module_prev";

    DROP TABLE IF EXISTS "market_observations" CASCADE;
    DROP TABLE IF EXISTS "market_sources" CASCADE;
    DROP TYPE IF EXISTS "public"."enum_market_observations_match_decision";
    DROP TYPE IF EXISTS "public"."enum_market_observations_card_link_source";
    DROP TYPE IF EXISTS "public"."enum_market_observations_price_type";
    DROP TYPE IF EXISTS "public"."enum_market_observations_source_type";
    DROP TYPE IF EXISTS "public"."enum_market_sources_kind";
    DROP TYPE IF EXISTS "public"."enum_market_sources_source_type";
  `)
}
