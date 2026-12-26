import { MigrateDownArgs, MigrateUpArgs, sql } from '@payloadcms/db-postgres'

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(sql`
    CREATE TABLE IF NOT EXISTS "card_attribute_fingerprints" (
      "id" serial PRIMARY KEY NOT NULL,
      "marker_key" varchar NOT NULL,
      "marker_text" varchar NOT NULL,
      "source" varchar NOT NULL,
      "attribute_key" varchar NOT NULL,
      "attribute_value" varchar NOT NULL,
      "attribute_fingerprint_key" varchar NOT NULL,
      "created_at" timestamp(3) with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp(3) with time zone DEFAULT now() NOT NULL
    );
  `)
  await db.execute(sql`
    CREATE UNIQUE INDEX IF NOT EXISTS "card_attribute_fingerprints_marker_attribute_idx"
      ON "card_attribute_fingerprints" ("marker_key", "attribute_key", "attribute_value");
  `)
  await db.execute(sql`
    CREATE INDEX IF NOT EXISTS "card_attribute_fingerprints_marker_key_idx"
      ON "card_attribute_fingerprints" ("marker_key");
  `)
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(sql`
    DROP TABLE IF EXISTS "card_attribute_fingerprints";
  `)
}
