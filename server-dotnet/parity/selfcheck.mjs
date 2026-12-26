import assert from 'node:assert/strict';
import { comparable, createMasks, differences } from './compare.mjs';

const answer = (change = {}) => ({
  status: 200,
  headers: [
    ['date', new Date().toUTCString()],
    ['x-frame-options', 'DENY'],
    ['set-cookie', `mf_session=${'a'.repeat(43)}; Path=/api`],
    ['x-ratelimit-reset', '60'],
  ],
  text: `{"id":1,"note":"ZZ","createdAt":"${new Date().toISOString()}"}`,
  ...change,
});

const header = (name, value) => ({
  headers: answer().headers.map((pair) => (pair[0] === name ? [name, value] : pair)),
});

function count(change) {
  const masks = createMasks();
  return differences(comparable(answer(), masks), comparable(answer(change), masks)).length;
}

/** Proves that the comparison can fail, so 0 differences means something. */
export function selfCheck() {
  assert.equal(count({}), 0);
  assert.equal(count(header('date', 'Thu, 01 Jan 2026 00:00:00 GMT')), 0);
  assert.equal(count(header('set-cookie', `mf_session=${'b'.repeat(43)}; Path=/api`)), 0);
  assert.equal(count(header('x-ratelimit-reset', '59')), 0);

  assert.equal(count({ status: 201 }), 1);
  assert.equal(
    count({ text: answer().text.replace('"id":1,"note":"ZZ"', '"note":"ZZ","id":1') }),
    1,
  );
  assert.equal(count({ text: '{"id":1,"note":"ZZ","createdAt":"2026-01-01T00:00:00.000Z"}' }), 1);
  assert.equal(count({ text: answer().text.replace(/\.\d{3}Z/, 'Z') }), 1);
  assert.equal(count(header('x-frame-options', 'deny')), 1);
  assert.equal(count(header('date', 'yesterday')), 1);
  assert.equal(count(header('set-cookie', `mf_session=${'b'.repeat(43)}; Path=/`)), 1);
  assert.equal(count(header('x-ratelimit-reset', '40')), 1);
  assert.equal(count({ headers: answer().headers.slice(1) }), 1);
  assert.equal(count({ headers: [...answer().headers, ['server', 'Kestrel']] }), 1);
}
