/** The requests that change and remove records, part of the group `records`. */

const PATH = '/api/records';
const MAX = 999_999_999_999_999;
export const CAR = 'savings:zz-car';
export const GOOD = {
  occurredOn: '2026-03-20',
  amountMinor: 500,
  currency: 'UAH',
  direction: 'spend',
};

/** Wrong types, wrong values and an unknown field, for a create and for a change. */
export function wrongFields() {
  return [
    ...['2026-02-30', '2026-3-1', '', null, 5].map((occurredOn) => ({ occurredOn })),
    ...[0, 1.5, '5', null, MAX + 1].map((amountMinor) => ({ amountMinor })),
    ...[{ currency: 'uah' }, { direction: 'other' }, { note: 5 }, { storageId: 0 }],
    ...[{ storageId: '1' }, { saving: '' }, { saving: 5 }, { category: 5 }, { category: ' ' }],
    ...[{ labels: 'a' }, { labels: [5] }, { labels: [''] }, { labels: null }],
    ...[{ counted: 'yes' }, { cameBack: 1 }, { unsettledCellId: 0 }, { a: 1 }],
  ];
}

export async function changes(t, as, { sheet, labelled, inCard, card, cash }) {
  const kept = { category: 'daily', labels: [] };
  const change = async (id, body) => {
    await t.send('PATCH', `${PATH}/${id}`, { as, body: { ...kept, ...body }, status: 200 });
    await t.send('GET', `${PATH}/${id}`, { as, status: 200 });
  };
  await change(labelled, { labels: ['ZZ-new'], counted: false, cameBack: true });
  await change(labelled, { occurredOn: '2026-05-01', amountMinor: 7, note: ' ZZ-n ' });
  await change(inCard, { category: null, note: null, storageId: cash });
  await change(inCard, { category: null, storageId: null, saving: CAR });
  await change(inCard, { category: null, saving: null, storageId: card });
  await change(sheet, {});
  await change(sheet, { storageId: card });
  await change(sheet, { storageId: null });
  await change(sheet, { labels: ['ZZ-own'] });
  await t.send('GET', '/api/storages', { as, status: 200, name: 'balances after the changes' });
}

export async function refusedChanges(t, as, { sheet, leg, labelled, inCard, card, far }) {
  const refuse = (id, body, status = 400) =>
    t.send('PATCH', `${PATH}/${id}`, { as, body: { category: null, labels: [], ...body }, status });
  await refuse(sheet, { amountMinor: 5 }, 409);
  await refuse(sheet, { note: 'ZZ-n' }, 409);
  await refuse(sheet, { saving: CAR }, 409);
  await refuse(leg, { occurredOn: '2026-03-02' }, 409);
  await refuse(leg, { cameBack: true }, 409);
  await refuse(labelled, { note: 'x'.repeat(201) });
  await refuse(labelled, { labels: Array.from({ length: 21 }, (_, i) => `zz-${i}`) });
  await refuse(labelled, { storageId: far });
  await refuse(inCard, { saving: CAR });
  await refuse(inCard, { category: 'daily', storageId: card, direction: 'income' });
  for (const body of wrongFields()) {
    const known = !['currency', 'direction', 'unsettledCellId'].some((name) => name in body);
    const cleared = ['note', 'storageId', 'saving'].some((name) => body[name] === null);
    if (known && !cleared) await refuse(labelled, body);
  }
  for (const body of [{}, { category: null }, { labels: [] }]) {
    await t.send('PATCH', `${PATH}/${labelled}`, { as, body, status: 400 });
  }
}

/** No session, no XSRF header, the record of another user, and ids that are no ids. */
export async function guards(t, as, other, { noDay }) {
  const noXsrf = as.map(({ cookie }) => ({ cookie }));
  const calls = [
    ['POST', PATH, GOOD],
    ['PATCH', `${PATH}/${noDay}`, { category: null, labels: [] }],
    ['DELETE', `${PATH}/${noDay}`],
  ];
  for (const path of [PATH, `${PATH}/summary`, `${PATH}/labels`, `${PATH}/${noDay}`]) {
    await t.send('GET', path, { status: 401 });
  }
  for (const [method, path, body] of calls) {
    await t.send(method, path, { body, status: 401 });
    await t.send(method, path, { as: noXsrf, body, status: 403 });
  }
  await t.send('GET', `${PATH}/${noDay}`, { as: other, status: 404 });
  for (const [method, path, body] of calls.slice(1)) {
    await t.send(method, path, { as: other, body, status: 404 });
  }
  for (const id of ['999999999', '0', 'x', '01', '-1', '1.5', '1234567890123456']) {
    const status = id === '999999999' ? 404 : 400;
    for (const [method, , body] of calls.slice(1)) {
      await t.send(method, `${PATH}/${id}`, { as, body, status });
    }
    await t.send('GET', `${PATH}/${id}`, { as, status });
  }
}

export async function removes(t, as, { sheet, leg, otherLeg, labelled, noDay }) {
  const remove = (id, status) => t.send('DELETE', `${PATH}/${id}`, { as, status });
  await remove(sheet, 409);
  await remove(noDay, 204);
  await remove(noDay, 404);
  await remove(labelled, 204);
  await remove(leg, 204);
  await remove(otherLeg, 404);
  await t.send('GET', PATH, { as, status: 200, name: 'records after the removals' });
  await t.send('GET', '/api/storages', { as, status: 200, name: 'balances after the removals' });
}
