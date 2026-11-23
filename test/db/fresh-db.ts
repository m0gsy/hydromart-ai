import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { describe } from 'vitest';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * A database of its own for each test file, migrated by `prisma migrate deploy` exactly as the
 * server is, and owned by a role that is neither a superuser nor BYPASSRLS, as the app's role
 * on the server must be: row level security means nothing to a superuser.
 *
 * TEST_ADMIN_DATABASE_URL is a superuser connection that may create databases and roles
 * (CI: the job's Postgres service; a laptop: the compose database, npm run db:up). Without it
 * the database tests are skipped, never passed: CI sets it on every run.
 */
const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const ROLE = 'ai_test_app';

export const describeDb = ADMIN ? describe : describe.skip;

export interface FreshDatabase {
  app: PrismaClient;
  drop: () => Promise<void>;
}

export async function freshDatabase(): Promise<FreshDatabase> {
  if (!ADMIN) throw new Error('TEST_ADMIN_DATABASE_URL is not set');
  const name = `ai_test_${randomBytes(5).toString('hex')}`;
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: ADMIN }) });
  await admin.$executeRawUnsafe(
    `DO $$ BEGIN
       IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = '${ROLE}') THEN
         CREATE ROLE ${ROLE} LOGIN PASSWORD '${ROLE}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
       END IF;
     END $$`,
  );
  await admin.$executeRawUnsafe(`CREATE DATABASE ${name} OWNER ${ROLE}`);

  const url = new URL(ADMIN);
  url.username = ROLE;
  url.password = ROLE;
  url.pathname = `/${name}`;
  execFileSync('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], {
    env: { ...process.env, DATABASE_URL: url.toString() },
    stdio: 'pipe',
    shell: process.platform === 'win32',
  });

  const app = new PrismaClient({ adapter: new PrismaPg({ connectionString: url.toString() }) });
  return {
    app,
    drop: async () => {
      await app.$disconnect();
      await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.$disconnect();
    },
  };
}
