import { request } from 'node:https';

const port = process.env.PORT ?? 8443;

// The certificate is not checked: the call never leaves the container.
const req = request(
  { host: '127.0.0.1', port, path: '/api/health', rejectUnauthorized: false, timeout: 3000 },
  (res) => {
    res.resume();
    if (res.statusCode === 200) {
      process.exit(0);
    }
    console.error(`healthcheck: status ${res.statusCode}`);
    process.exit(1);
  },
);

req.on('timeout', () => req.destroy(new Error('timed out after 3 s')));
req.on('error', (error) => {
  console.error(`healthcheck: ${error.message}`);
  process.exit(1);
});
req.end();
