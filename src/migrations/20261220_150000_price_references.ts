import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

/**
 * 参考价快照与审核记录：新增 price-references 集合并扩展角色权限模块。
 */
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TYPE "public"."enum_price_references_price_type" AS ENUM('buyback', 'sale', 'unknown');
    CREATE TYPE "public"."enum_price_references_suggested_buy_mark" AS ENUM('high_value', 'no_deduction');
    CREATE TYPE "public"."enum_price_references_rule_hit" AS ENUM('R1', 'R2', 'R3_R4', 'R5', 'R6');
    CREATE TYPE "public"."enum_price_references_fluctuation_level" AS ENUM('normal', 'large');
    CREATE TYPE "public"."enum_price_references_status" AS ENUM('pending', 'approved', 'ignored');

    CREATE TABLE "price_references" (
      "id" serial PRIMARY KEY NOT NULL,
      "card_id" integer NOT NULL,
      "date" varchar NOT NULL,
      "price_type" "public"."enum_price_references_price_type" DEFAULT 'buyback' NOT NULL,
      "market_price" numeric,
      "local_price" numeric,
      "market_count" numeric DEFAULT 0,
      "local_count" numeric DEFAULT 0,
      "reference_price" numeric,
      "suggested_buy_mark" "public"."enum_price_references_suggested_buy_mark",
      "rule_hit" "public"."enum_price_references_rule_hit",
      "fluctuation_rate" numeric,
      "fluctuation_level" "public"."enum_price_references_fluctuation_level" DEFAULT 'normal' NOT NULL,
      "previous_reference_price" numeric,
      "requires_confirmation" boolean DEFAULT false,
      "status" "public"."enum_price_references_status" DEFAULT 'pending' NOT NULL,
      "reviewed_by_id" integer,
      "reviewed_at" timestamp(3) with time zone,
      "applied_price" numeric,
      "applied_is_high_value" boolean DEFAULT false,
      "applied_is_no_deduction" boolean DEFAULT false,
      "previous_price" numeric,
      "previous_is_high_value" boolean DEFAULT false,
      "previous_is_no_deduction" boolean DEFAULT false,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );

    ALTER TABLE "price_references" ADD CONSTRAINT "price_references_card_id_cards_id_fk" FOREIGN KEY ("card_id") REFERENCES "public"."cards"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "price_references" ADD CONSTRAINT "price_references_reviewed_by_id_users_id_fk" FOREIGN KEY ("reviewed_by_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;

    CREATE INDEX "price_references_card_idx" ON "price_references" USING btree ("card_id");
    CREATE INDEX "price_references_date_idx" ON "price_references" USING btree ("date");
    CREATE INDEX "price_references_price_type_idx" ON "price_references" USING btree ("price_type");
    CREATE INDEX "price_references_status_idx" ON "price_references" USING btree ("status");
    CREATE UNIQUE INDEX "price_references_card_date_price_type_idx" ON "price_references" USING btree ("card_id", "date", "price_type");
    CREATE INDEX "price_references_updated_at_idx" ON "price_references" USING btree ("updated_at");
    CREATE INDEX "price_references_created_at_idx" ON "price_references" USING btree ("created_at");

    ALTER TYPE "public"."enum_roles_permissions_module" ADD VALUE IF NOT EXISTS 'price-references';

    ALTER TABLE "payload_locked_documents_rels" ADD COLUMN "price_references_id" integer;
    ALTER TABLE "payload_locked_documents_rels" ADD CONSTRAINT "payload_locked_documents_rels_price_references_fk" FOREIGN KEY ("price_references_id") REFERENCES "public"."price_references"("id") ON DELETE cascade ON UPDATE no action;
    CREATE INDEX "payload_locked_documents_rels_price_references_id_idx" ON "payload_locked_documents_rels" USING btree ("price_references_id");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP INDEX IF EXISTS "payload_locked_documents_rels_price_references_id_idx";
    ALTER TABLE "payload_locked_documents_rels" DROP CONSTRAINT IF EXISTS "payload_locked_documents_rels_price_references_fk";
    ALTER TABLE "payload_locked_documents_rels" DROP COLUMN IF EXISTS "price_references_id";

    DELETE FROM "roles_permissions" WHERE "module" = 'price-references';
    ALTER TYPE "public"."enum_roles_permissions_module" RENAME TO "enum_roles_permissions_module_prev";
    CREATE TYPE "public"."enum_roles_permissions_module" AS ENUM(
      'announcements', 'banners', 'cards', 'card-statuses', 'info-pages', 'ips',
      'series', 'sub-series', 'rarities', 'shops', 'messages', 'market-sources',
      'market-observations', 'media', 'site-settings'
    );
    ALTER TABLE "roles_permissions" ALTER COLUMN "module" TYPE "public"."enum_roles_permissions_module" USING "module"::text::"public"."enum_roles_permissions_module";
    DROP TYPE "public"."enum_roles_permissions_module_prev";

    DROP TABLE IF EXISTS "price_references" CASCADE;
    DROP TYPE IF EXISTS "public"."enum_price_references_status";
    DROP TYPE IF EXISTS "public"."enum_price_references_fluctuation_level";
    DROP TYPE IF EXISTS "public"."enum_price_references_rule_hit";
    DROP TYPE IF EXISTS "public"."enum_price_references_suggested_buy_mark";
    DROP TYPE IF EXISTS "public"."enum_price_references_price_type";
  `)
}
