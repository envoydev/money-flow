/** Invented rows that several groups of cases put straight into both databases. */

const DEFAULTS = { currency: 'UAH', direction: 'spend', counted: true, back: false };

/** One category for each name; the answer has its id by its name. */
export async function addCategories(t, username, names) {
  const rows = await t.sql(
    `INSERT INTO categories (user_id, name)
     SELECT u.id, given.name FROM users AS u, unnest($2::text[]) WITH ORDINALITY AS given (name, place)
      WHERE u.username = $1 ORDER BY given.place RETURNING id, name`,
    [username, names],
  );
  return new Map(rows.map(({ id, name }) => [name, id]));
}

/**
 * Records with the ids of the answer in the given order. A row has `amount` and `start`, the first
 * day of its period, and what differs from a counted spend in UAH: `end`, `day`, `currency`,
 * `direction`, `category`, `saving`, `paid`, `note`, `counted` and `back`.
 */
export async function addRecords(t, username, rows) {
  const given = rows.map((row, place) => ({ ...DEFAULTS, ...row, place }));
  const added = await t.sql(
    `INSERT INTO records (user_id, occurred_on, period_start, period_end, amount_minor, currency, direction,
                          category_id, saving_id, paid_on, label, counted, came_back)
     SELECT u.id, r.day, r.start, coalesce(r."end", (r.start + interval '1 month')::date - 1), r.amount,
            r.currency, r.direction, c.id, s.id, r.paid, r.note, r.counted, r.back
       FROM users AS u
      CROSS JOIN jsonb_to_recordset($2::jsonb)
            AS r (place int, day date, start date, "end" date, amount bigint, currency text, direction text,
                  category text, saving text, paid date, note text, counted boolean, back boolean)
       LEFT JOIN categories AS c ON c.user_id = u.id AND c.name = r.category
       LEFT JOIN categories AS s ON s.user_id = u.id AND s.name = r.saving
      WHERE u.username = $1 ORDER BY r.place RETURNING id`,
    [username, JSON.stringify(given)],
  );
  return added.map(({ id }) => id);
}
