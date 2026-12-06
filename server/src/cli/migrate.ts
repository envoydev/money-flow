import { parsePgConfig } from '../config.ts';
import { migrate } from '../db/migrate.ts';
import { createPool } from '../db/pool.ts';

function line(level: string, msg: string, fields: object = {}): void {
  process.stdout.write(`${JSON.stringify({ level, msg, ...fields })}\n`);
}

async function main(): Promise<void> {
  let pool;
  try {
    pool = createPool(parsePgConfig(process.env), { error: (obj, msg) => line('error', msg, obj) });
    await migrate(pool, {
      log: {
        info: (obj, msg) => line('info', msg, obj),
        warn: (obj, msg) => line('warn', msg, obj),
      },
    });
    line('info', 'migrations up to date');
  } catch (error) {
    line('error', 'migrate failed', {
      err: error instanceof Error ? error.message : String(error),
    });
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}

if (import.meta.main) {
  await main();
}
