import { readFileSync } from "node:fs";

export const SUPABASE_STUB = `
  create schema if not exists auth;
  create table auth.users (id uuid primary key, instance_id uuid, aud text, role text, email text, encrypted_password text,
    email_confirmed_at timestamptz, raw_app_meta_data jsonb, raw_user_meta_data jsonb, created_at timestamptz,
    updated_at timestamptz, confirmation_token text, email_change text, email_change_token_new text, recovery_token text);
  create table auth.identities (id uuid primary key, user_id uuid, provider_id text, identity_data jsonb, provider text,
    last_sign_in_at timestamptz, created_at timestamptz, updated_at timestamptz);
  create schema if not exists storage;
  create table storage.buckets (id text primary key, name text, public boolean, file_size_limit bigint, allowed_mime_types text[]);
  create schema if not exists extensions;
  create role anon; create role authenticated; create role service_role;
`;

export const seedSql = (file: string) =>
  readFileSync(file, "utf8").replaceAll("extensions.crypt", "crypt").replaceAll("extensions.gen_salt", "gen_salt");

// Seed tanpa data bank cash. Dipakai uji migrasi yang menyiapkan database SEBELUM tabel bank cash ada
// (seed.sql sekarang ikut mengisi bank_cash_*, yang baru dibuat oleh migrasi itu).
export const seedWithoutBankCash = (file: string) =>
  seedSql(file).replace(/^insert into bank_cash_[\s\S]*?;\r?\n/gm, "").replace(/^alter table bank_cash_\w+ (?:disable|enable) trigger .*;\r?\n/gm, "");
