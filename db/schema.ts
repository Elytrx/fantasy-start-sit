import { sqliteTable, text, integer } from 'drizzle-orm/sqlite-core';
export const sourceCache=sqliteTable('source_cache',{key:text('key').primaryKey(),objectKey:text('object_key'),fetchedAt:integer('fetched_at').notNull().default(0),sourceAt:text('source_at'),expiresAt:integer('expires_at').notNull().default(0),lockUntil:integer('lock_until').notNull().default(0),error:text('error')});
export const oddsBudget=sqliteTable('odds_budget',{month:text('month').primaryKey(),used:integer('used').notNull().default(0),remaining:integer('remaining').notNull().default(500)});
