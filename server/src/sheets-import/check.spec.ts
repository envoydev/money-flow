import { rm } from 'node:fs/promises';
import { afterEach, describe, expect, it } from 'vitest';
import {
  aRecord,
  anExtraction,
  writeExtraction,
  type FixtureExtraction,
} from '../../test/extraction.ts';
import { compareImport, type Imported, type ImportedRecord } from './check.ts';
import { readExtraction, type Extraction } from './extraction.ts';

const EXPONENTS = new Map([
  ['UAH', 2],
  ['USD', 2],
]);
const dirs: string[] = [];

afterEach(async () => {
  await Promise.all(dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

async function extractionOf(fixture: FixtureExtraction = anExtraction()): Promise<Extraction> {
  const dir = await writeExtraction(fixture);
  dirs.push(dir);
  return readExtraction(dir);
}

const MINOR: Record<string, number> = {
  '12.5': 1250,
  '-3': -300,
  '1000': 100000,
  '0.05': 5,
  '7.5': 750,
};

function importedFrom(extraction: Extraction): Imported {
  return {
    records: extraction.records.map((r) => ({
      extractId: r.id,
      occurredOn: r.date,
      periodStart: r.periodStart,
      periodEnd: r.periodEnd,
      amountMinor: MINOR[r.amount]!,
      currency: r.currency,
      direction: r.direction,
      label: r.label,
      category: r.category,
      categoryKind: r.category === null ? null : 'custom',
      tags: [...new Set(r.tags)],
      counted: !r.tags.includes('not_counted'),
    })),
    balances: extraction.balances.map((b) => ({
      extractId: b.id,
      periodStart: b.periodStart,
      periodEnd: b.periodEnd,
      amountMinor: MINOR[b.amount]!,
      currency: b.currency,
      kind: b.kind,
      label: b.label,
    })),
    flags: extraction.flags.map((f) => ({ extractId: f.recordId, flag: f.flag })),
    tagsWithNoRecord: [],
  };
}

function withRecord(imported: Imported, index: number, change: Partial<ImportedRecord>): Imported {
  return {
    ...imported,
    records: imported.records.map((r, i) => (i === index ? { ...r, ...change } : r)),
  };
}

describe('compareImport', () => {
  it('finds no difference when the database holds exactly the extraction', async () => {
    const extraction = await extractionOf();

    const report = compareImport(extraction, importedFrom(extraction), EXPONENTS);

    expect(report.differences).toEqual([]);
    expect(report.records).toEqual({ expected: 3, found: 3, matching: 3 });
    expect(report.balances).toEqual({ expected: 1, found: 1, matching: 1 });
    expect(report.flags).toEqual({ expected: 2, found: 2, matching: 2 });
    expect(report.categoryTotals.differing).toEqual([]);
    expect(report.tagTotals.differing).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it.each([
    ['amount', { amountMinor: 1251 }],
    ['currency', { currency: 'USD' }],
    ['date', { occurredOn: '2026-03-21' }],
    ['period', { periodEnd: '2026-04-16' }],
    ['direction', { direction: 'income' }],
    ['label', { label: 'ZZ-other' }],
    ['category', { category: 'ZZ-salary' }],
    ['tags', { tags: [] }],
  ] as const)('counts a wrong %s once, under its own field', async (field, change) => {
    const extraction = await extractionOf();

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, change),
      EXPONENTS,
    );

    expect(report.differences).toEqual([{ kind: 'record', extractId: 'aaaaaaaaaaaaaaa1', field }]);
    expect(report.records.matching).toBe(2);
    expect(report.passed).toBe(false);
  });

  it('reads tags as a set, so their order does not matter', async () => {
    const extraction = await extractionOf();
    const imported = withRecord(importedFrom(extraction), 2, { tags: ['ZZ-work', 'ZZ-daily'] });

    expect(compareImport(extraction, imported, EXPONENTS).differences).toEqual([]);
  });

  it('reads categories and tags in any case, as the database stores one spelling', async () => {
    const extraction = await extractionOf();
    const imported = withRecord(importedFrom(extraction), 2, {
      category: 'zz-SALARY',
      tags: ['zz-work', 'ZZ-DAILY'],
    });

    const report = compareImport(extraction, imported, EXPONENTS);

    expect(report.differences).toEqual([]);
    expect(report.categoryTotals.differing).toEqual([]);
    expect(report.tagTotals.differing).toEqual([]);
  });

  it('matches two spellings in the sheets against the one spelling the database keeps', async () => {
    const fixture = anExtraction();
    fixture.records[0] = { ...fixture.records[0]!, category: 'ZZ-Pot', tags: ['ZZ-Inv'] };
    fixture.records[2] = { ...fixture.records[2]!, category: 'zz-pot', tags: ['zz-inv'] };
    const extraction = await extractionOf(fixture);
    const stored = importedFrom(extraction);
    const imported = withRecord(stored, 2, { category: 'ZZ-Pot', tags: ['ZZ-Inv'] });

    const report = compareImport(extraction, imported, EXPONENTS);

    expect(report.differences).toEqual([]);
    expect(report.categoryTotals.differing).toEqual([]);
    expect(report.tagTotals.differing).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it('names a record missing from the database and one only in it', async () => {
    const extraction = await extractionOf();
    const imported = importedFrom(extraction);
    const extra = { ...imported.records[0]!, extractId: 'ffffffffffffffff' };

    const report = compareImport(
      extraction,
      { ...imported, records: [...imported.records.slice(1), extra] },
      EXPONENTS,
    );

    expect(report.differences).toEqual([
      { kind: 'record', extractId: 'aaaaaaaaaaaaaaa1', field: 'missing in database' },
      { kind: 'record', extractId: 'ffffffffffffffff', field: 'only in database' },
    ]);
  });

  it('names a wrong balance and a missing flag', async () => {
    const extraction = await extractionOf();
    const imported = importedFrom(extraction);

    const report = compareImport(
      extraction,
      {
        ...imported,
        balances: [{ ...imported.balances[0]!, kind: 'ZZ-debt' }],
        flags: imported.flags.slice(1),
      },
      EXPONENTS,
    );

    expect(report.differences).toEqual([
      { kind: 'balance', extractId: 'bbbbbbbbbbbbbbb1', field: 'kind' },
      { kind: 'flag', extractId: 'aaaaaaaaaaaaaaa2', field: 'missing in database' },
    ]);
  });

  it('lists the category and tag totals that one wrong amount moves', async () => {
    const extraction = await extractionOf();

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, { amountMinor: 1251 }),
      EXPONENTS,
    );

    expect(report.categoryTotals.differing).toEqual([
      {
        name: 'ZZ-food',
        direction: 'spend',
        currency: 'UAH',
        expected: { count: 2, sumMinor: 950 },
        found: { count: 2, sumMinor: 951 },
      },
    ]);
    expect(report.tagTotals.differing.map((t) => t.name)).toEqual(['ZZ-daily']);
  });

  it('lists a daily or mandatory record with no label, and a many-item row kept whole', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ category: 'daily', tags: ['daily'] });
    fixture.records[1] = aRecord({
      id: 'aaaaaaaaaaaaaaa2',
      category: 'mandatory',
      tags: ['mandatory', 'ZZ-sport'],
      source: { file: 'ZZ-2026/ZZ-march.xlsx', sheet: 'ZZ-sheet', range: 'B3:D3' },
    });
    fixture.unknowns[0] = {
      ...fixture.unknowns[0]!,
      seen: 'a many-item row whose items do not add up to its amount',
    };
    const extraction = await extractionOf(fixture);

    const report = compareImport(extraction, importedFrom(extraction), EXPONENTS);

    expect(report.missingLabels.map((r) => r.id)).toEqual(['aaaaaaaaaaaaaaa1']);
    expect(report.keptWhole.map((r) => r.id)).toEqual(['aaaaaaaaaaaaaaa2']);
    expect(report.passed).toBe(true);
  });
});

describe('the counted mark', () => {
  it('names a record that counts though its sheet leaves it out', async () => {
    const fixture = anExtraction();
    fixture.records[0] = aRecord({ tags: ['not_counted'] });
    const extraction = await extractionOf(fixture);

    const right = compareImport(extraction, importedFrom(extraction), EXPONENTS);
    const wrong = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, { counted: true }),
      EXPONENTS,
    );

    expect(right.differences).toEqual([]);
    expect(wrong.differences.map((d) => d.field)).toEqual(['counted']);
  });
});

describe('a bill you marked as paid', () => {
  it('is no difference to a sheet that still plans it, and is one to a sheet that says spent', async () => {
    const extraction = await extractionOf();
    const planned = {
      ...extraction,
      records: extraction.records.map((r, i) =>
        i === 0 ? { ...r, direction: 'planned' as const } : r,
      ),
    };
    const paid = withRecord(importedFrom(planned), 0, { direction: 'spend', paidByYou: true });

    const report = compareImport(planned, paid, EXPONENTS);

    expect(report.differences).toEqual([]);
    expect(report.paidByYou).toBe(1);
    expect(compareImport(extraction, paid, EXPONENTS).differences.map((d) => d.field)).toEqual([
      'direction',
    ]);
  });
});

describe('the kind of the category', () => {
  const marked = (category: string, tags: string[]) =>
    extractionOf({ ...anExtraction(), records: [aRecord({ category, tags })], unknowns: [] });

  it.each([
    ['savings:ZZ-bank', 'savings', 'pot'],
    ['pot:ZZ-cafe', 'pot', 'custom'],
  ] as const)(
    'fails when a record in %s, which the sheet marks as %s, is in a category of the kind %s',
    async (category, mark, categoryKind) => {
      const extraction = await marked(category, [mark, 'ZZ-label']);
      const imported = importedFrom(extraction);

      const report = compareImport(
        extraction,
        withRecord(imported, 0, { categoryKind }),
        EXPONENTS,
      );

      expect(report.passed).toBe(false);
      expect(report.differences).toEqual([
        { kind: 'record', extractId: 'aaaaaaaaaaaaaaa1', field: 'category kind' },
      ]);
      const right = compareImport(
        extraction,
        withRecord(imported, 0, { categoryKind: mark }),
        EXPONENTS,
      );
      expect(right.differences).toEqual([]);
    },
  );

  it('accepts the category the user chose', async () => {
    const extraction = await marked('savings:ZZ-bank', ['savings']);

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, {
        category: 'ZZ-mine',
        categoryKind: 'custom',
        classifiedByYou: true,
      }),
      EXPONENTS,
    );

    expect(report.differences).toEqual([]);
  });

  it.each(['Savings', 'savings'])('accepts a daily record with the label %s', async (label) => {
    const extraction = await marked('daily', [label]);

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, { categoryKind: 'sheet' }),
      EXPONENTS,
    );

    expect(report.differences).toEqual([]);
  });
});

describe('a record you classified', () => {
  it('is no category or label difference and is counted', async () => {
    const extraction = await extractionOf();

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, {
        category: 'ZZ-mine',
        tags: ['ZZ-label'],
        counted: false,
        classifiedByYou: true,
      }),
      EXPONENTS,
    );

    expect(report.differences).toEqual([]);
    expect(report.categoryTotals.differing).toEqual([]);
    expect(report.tagTotals.differing).toEqual([]);
    expect(report.classifiedByYou).toBe(1);
    expect(report.passed).toBe(true);
  });

  it('still names a wrong amount on a classified record', async () => {
    const extraction = await extractionOf();

    const report = compareImport(
      extraction,
      withRecord(importedFrom(extraction), 0, { amountMinor: 1251, classifiedByYou: true }),
      EXPONENTS,
    );

    expect(report.differences.map((d) => d.field)).toEqual(['amount']);
  });
});
