import { describe, expect, it } from 'vitest';
import { englishLeftIn, expectNoEnglish } from './no-english';

function rootOf(html: string): HTMLElement {
  const root = document.createElement('div');
  root.innerHTML = html;
  return root;
}

describe('englishLeftIn', () => {
  it('finds nothing in Ukrainian text with numbers and currency codes', () => {
    expect(englishLeftIn(rootOf('<p>Додати 12.30 UAH</p>'))).toEqual([]);
  });

  it('names an English word left in the text', () => {
    expect(englishLeftIn(rootOf('<button>Зберегти Save</button>'))).toEqual(['Save']);
  });

  it('reads the aria-label, title and placeholder attributes', () => {
    const root = rootOf(
      '<button aria-label="Close">×</button><input title="Name" placeholder="Пошук">',
    );

    expect(englishLeftIn(root)).toEqual(['Close', 'Name']);
  });

  it('leaves out the allowed names and single letters', () => {
    const root = rootOf('<p>Money Flow ZZ-Car x 5 USD</p>');

    expect(englishLeftIn(root, ['ZZ-Car'])).toEqual([]);
  });

  it('skips the content of a lang="en" element and of scripts and styles', () => {
    const root = rootOf('<button lang="en">English</button><style>.a { color: red }</style>');

    expect(englishLeftIn(root)).toEqual([]);
  });
});

describe('expectNoEnglish', () => {
  it('fails listing every English word', () => {
    expect(() => expectNoEnglish(rootOf('<p>Save and Close</p>'))).toThrow(/Save, and, Close/);
  });
});
