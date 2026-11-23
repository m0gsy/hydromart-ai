import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { PrismaPg } from '@prisma/adapter-pg';
import { describe } from 'vitest';
import { PrismaClient } from '@/generated/prisma/client';

/**
 * A database of its own for each test file, set up the way the server's is (README, "What
 * HD-9 has to give the database"): an owning role runs `prisma migrate deploy`, and the app
 * connects as a second role that holds only the table privileges the owner's default
 * privileges hand out. Neither is a superuser or BYPASSRLS, and the app's role does not own the
 * tables, so it can neither get past row level security nor switch it off.
 *
 * TEST_ADMIN_DATABASE_URL is a superuser connection that may create databases and roles
 * (CI: the job's Postgres service; a laptop: the compose database, npm run db:up). Without it
 * the database tests are skipped, never passed: CI sets it on every run.
 */
const ADMIN = process.env.TEST_ADMIN_DATABASE_URL;
const OWNER = 'ai_test_owner';
const APP = 'ai_test_app';

export const describeDb = ADMIN ? describe : describe.skip;

export interface FreshDatabase {
  /** Connected as the app's role. */
  app: PrismaClient;
  /** Connected as the role that owns the tables, as the migration job is. */
  owner: PrismaClient;
  /** Connected to the same database as the admin superuser. */
  superuser: PrismaClient;
  drop: () => Promise<void>;
}

function urlAs(role: string, database: string): string {
  const url = new URL(ADMIN ?? '');
  url.username = role;
  url.password = role;
  url.pathname = `/${database}`;
  return url.toString();
}

export async function freshDatabase(): Promise<FreshDatabase> {
  if (!ADMIN) throw new Error('TEST_ADMIN_DATABASE_URL is not set');
  const name = `ai_test_${randomBytes(5).toString('hex')}`;
  const admin = new PrismaClient({ adapter: new PrismaPg({ connectionString: ADMIN }) });
  let inDb: PrismaClient | undefined;
  let app: PrismaClient | undefined;
  let superuser: PrismaClient | undefined;
  const drop = async () => {
    await app?.$disconnect();
    await inDb?.$disconnect();
    await superuser?.$disconnect();
    await admin.$executeRawUnsafe(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.$disconnect();
  };
  try {
    for (const role of [OWNER, APP]) {
      await admin.$executeRawUnsafe(
        `DO $$ BEGIN
           CREATE ROLE ${role} LOGIN PASSWORD '${role}' NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE;
         EXCEPTION WHEN duplicate_object THEN NULL;
         END $$`,
      );
    }
    await admin.$executeRawUnsafe(`CREATE DATABASE ${name} OWNER ${OWNER}`);
    // Default privileges live in a database, so they are set inside the new one, before any
    // table exists: every table the owner's migrations create is then open to the app's role
    // for reading and writing rows, and for nothing else.
    inDb = new PrismaClient({ adapter: new PrismaPg({ connectionString: urlAs(OWNER, name) }) });
    await inDb.$executeRawUnsafe(
      `ALTER DEFAULT PRIVILEGES FOR ROLE ${OWNER} IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO ${APP}`,
    );
    execFileSync('npx', ['--no-install', 'prisma', 'migrate', 'deploy'], {
      env: { ...process.env, DATABASE_URL: urlAs(OWNER, name) },
      stdio: 'pipe',
      shell: process.platform === 'win32',
    });
    app = new PrismaClient({ adapter: new PrismaPg({ connectionString: urlAs(APP, name) }) });
    const asAdmin = new URL(ADMIN);
    asAdmin.pathname = `/${name}`;
    superuser = new PrismaClient({ adapter: new PrismaPg({ connectionString: asAdmin.toString() }) });
    return { app, owner: inDb, superuser, drop };
  } catch (error) {
    // A setup that fails half way must not leave its database behind.
    await drop().catch(() => undefined);
    throw error;
  }
}
