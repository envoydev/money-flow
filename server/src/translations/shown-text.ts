/** SQL for the text a person sees for a row of `table`: its Ukrainian text, or the stored one. */
export const shownText = (table: 'records' | 'balances'): string =>
  `coalesce((SELECT x.uk FROM text_translations AS x
              WHERE x.user_id = ${table}.user_id AND x.original = ${table}.label), ${table}.label)`;
