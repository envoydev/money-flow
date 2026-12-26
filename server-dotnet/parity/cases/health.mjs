export async function health(t) {
  for (const path of ['/api/health', '/api/health?x=1', '/api/%68ealth']) {
    await t.send('GET', path, { status: 200 });
    await t.send('HEAD', path, { status: 200 });
  }
  await t.send('GET', '/api/health', { headers: { connection: 'close' }, status: 200 });
}
