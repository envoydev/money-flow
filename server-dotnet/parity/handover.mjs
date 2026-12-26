import { execFileSync } from 'node:child_process';
import { join, resolve } from 'node:path';
import { DOTNET_PROGRAM, connect, dropDatabase, recreateDatabase, testLogin } from './servers.mjs';

const ROOT = resolve(import.meta.dirname, '../..');
const DATABASE = 'money_flow_parity_handover_test';
const MIGRATE = {
  node: [process.execPath, [join(ROOT, 'server/src/cli/migrate.ts')]],
  dotnet: [DOTNET_PROGRAM, ['migrate']],
};

function migrate(side, login) {
  const [command, args] = MIGRATE[side];
  const env = { ...process.env, ...login, PGDATABASE: DATABASE };
  return execFileSync(command, args, { env, encoding: 'utf8' });
}

const STATE_SQL = [
  'SELECT to_jsonb(m) AS row FROM schema_migrations m ORDER BY m::text',
  `SELECT to_jsonb(c) - 'table_catalog' AS row FROM information_schema.columns c
    WHERE table_schema = 'public' ORDER BY table_name, ordinal_position`,
  `SELECT indexdef AS row FROM pg_indexes WHERE schemaname = 'public' ORDER BY 1`,
  `SELECT conrelid::regclass || ' ' || conname || ' ' || pg_get_constraintdef(oid) AS row
     FROM pg_constraint WHERE connamespace = 'public'::regnamespace ORDER BY 1`,
  `SELECT pg_get_functiondef(oid) AS row FROM pg_proc
    WHERE pronamespace = 'public'::regnamespace ORDER BY 1`,
];

/** The applied versions with their times, then every column, index, constraint and function. */
async function stateOf(login) {
  const pool = connect(login, DATABASE);
  try {
    const parts = [];
    for (const query of STATE_SQL) {
      parts.push((await pool.query(query)).rows.map(({ row }) => row));
    }
    return parts;
  } finally {
    await pool.end();
  }
}

/** One server makes the schema, then the other one must accept it and change nothing. */
async function handOver(login, first, second) {
  await recreateDatabase(login, DATABASE);
  const newText = migrate(first, login);
  const before = await stateOf(login);
  const againText = migrate(second, login);
  const after = await stateOf(login);
  const versions = before[0].length;
  const same = versions > 0 && JSON.stringify(before) === JSON.stringify(after);
  console.log(`${first} then ${second}: ${versions} versions, ${same ? 'no change' : 'CHANGED'}`);
  return { newText, againText, schema: JSON.stringify(before.slice(1)), same };
}

async function main() {
  const login = testLogin();
  try {
    const node = await handOver(login, 'node', 'dotnet');
    const dotnet = await handOver(login, 'dotnet', 'node');
    const checks = {
      'the second server changes nothing': node.same && dotnet.same,
      'both servers make the same schema': node.schema === dotnet.schema,
      'both print the same text on a new database': node.newText === dotnet.newText,
      'both print the same text on a current database': node.againText === dotnet.againText,
    };
    for (const [name, passed] of Object.entries(checks)) {
      console.log(`${passed ? 'ok' : 'FAILED'} - ${name}`);
    }
    process.exitCode = Object.values(checks).every(Boolean) ? 0 : 1;
  } finally {
    await dropDatabase(login, DATABASE);
  }
}

await main();
