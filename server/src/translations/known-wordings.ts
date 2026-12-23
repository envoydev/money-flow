import type pg from 'pg';
import { saveTexts, untranslatedTexts } from './repository.ts';
import { fitsLimits, type TextTranslation } from './rows.ts';

/** How many new texts got a Ukrainian text, and how many still have none. */
export interface KnownWordings {
  readonly translated: number;
  readonly untranslated: number;
}

const NUMBER = /\d+/g;
const PLACE = '#';

const numbersOf = (text: string): readonly string[] => text.match(NUMBER) ?? [];
const wordingOf = (text: string): string => text.replaceAll(NUMBER, PLACE);

/** Whether each number stands in the same order in both texts, so that none can move or change. */
function keepsNumbers({ original, uk }: TextTranslation): boolean {
  return (
    !original.includes(PLACE) &&
    !uk.includes(PLACE) &&
    numbersOf(original).join(PLACE) === numbersOf(uk).join(PLACE)
  );
}

/** The Ukrainian wording of each known one; two that differ leave the wording out. */
function ukWordings(texts: readonly TextTranslation[]): ReadonlyMap<string, string> {
  const found = new Map<string, Set<string>>();
  for (const { original, uk } of texts.filter(keepsNumbers)) {
    const wording = wordingOf(original);
    found.set(wording, (found.get(wording) ?? new Set()).add(wordingOf(uk)));
  }
  return new Map(
    [...found].flatMap(([wording, [uk, other]]) =>
      uk === undefined || other !== undefined ? [] : [[wording, uk] as const],
    ),
  );
}

function translateOne(
  original: string,
  wordings: ReadonlyMap<string, string>,
): TextTranslation | undefined {
  const wording = original.includes(PLACE) ? undefined : wordings.get(wordingOf(original));
  if (wording === undefined) return undefined;
  const numbers = numbersOf(original).values();
  const text = {
    original,
    uk: wording.replaceAll(PLACE, () => numbers.next().value ?? ''),
  };
  return fitsLimits(text) ? text : undefined;
}

/** Gives each new text whose words are translated already its Ukrainian text, with its own numbers. */
export async function translateKnownWordings(
  client: pg.ClientBase,
  userId: number,
): Promise<KnownWordings> {
  const originals = await untranslatedTexts(client, userId);
  if (originals.length === 0) return { translated: 0, untranslated: 0 };
  const { rows } = await client.query<TextTranslation>(
    'SELECT original, uk FROM text_translations WHERE user_id = $1',
    [userId],
  );
  const wordings = ukWordings(rows);
  const texts = originals.flatMap((original) => translateOne(original, wordings) ?? []);
  await saveTexts(client, userId, texts);
  return { translated: texts.length, untranslated: originals.length - texts.length };
}
