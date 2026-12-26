import { spawnSync } from 'node:child_process';

/** With `--images` both sides are the finished images, not the source of Node and the build of .NET. */
export const IMAGES = process.argv.includes('--images');

/** What the container of the app gets in the home stack, without the health check, which writes a log. */
export const HOME_LIMITS = [
  ...['--no-healthcheck', '--init', '--read-only', '--tmpfs', '/tmp', '--cap-drop', 'ALL'],
  ...['--security-opt', 'no-new-privileges:true', '--pids-limit', '100', '--memory', '512m'],
];

/** Several commands run at once in one container, which the home stack never does. */
const ROOM_FOR_ALL = ['--pids-limit', '1000', '--memory', '2g'];

export const IMAGE_OF = { node: 'money-flow:node-parity', dotnet: 'money-flow:dotnet' };

/** The Mac itself, where the test database and the mail server of this tool are. */
export const MAC_HOST = 'host.docker.internal';

const nameOf = (side) => `money-flow-parity-commands-${side}-${process.pid}`;

/** The words that run a command in the waiting container of a side. */
export function wordsInImage(side, name) {
  const variables = ['TERM', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
  return [
    ...['docker', 'exec', '-i', ...variables.flatMap((variable) => ['-e', variable]), nameOf(side)],
    ...(side === 'node' ? ['npm', 'run', '--silent', name, '--'] : ['money-flow', name]),
  ];
}

/** One waiting container for each side; the folder has the same path inside and outside. */
export async function withCommandContainers(folder, work) {
  if (!IMAGES) return work();
  try {
    for (const [side, image] of Object.entries(IMAGE_OF)) {
      docker(
        'run',
        '-d',
        '--rm',
        '--name',
        nameOf(side),
        ...HOME_LIMITS,
        ...ROOM_FOR_ALL,
        '-v',
        `${folder}:${folder}`,
        image,
        'sleep',
        '3600',
      );
    }
    return await work();
  } finally {
    for (const side of Object.keys(IMAGE_OF)) {
      spawnSync('docker', ['rm', '-f', nameOf(side)], { stdio: 'ignore' });
    }
  }
}

/** Runs docker to its end and gives what it wrote. */
export function docker(...args) {
  const { status, stdout, stderr } = spawnSync('docker', args, { encoding: 'utf8' });
  if (status !== 0) throw new Error(`docker ${args[0]} failed: ${stderr}`);
  return stdout.trim();
}
