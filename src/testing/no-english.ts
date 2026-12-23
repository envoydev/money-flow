const ALWAYS_ALLOWED = ['Money Flow', 'UAH', 'USD', 'EUR'];
const READ_ATTRIBUTES = ['aria-label', 'title', 'placeholder'];
const SKIPPED = 'script, style, mat-icon, [lang="en"]';
const LATIN_WORD = /[A-Za-z]{2,}/g;

function escaped(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function isSkipped(element: Element | null): boolean {
  return element !== null && element.closest(SKIPPED) !== null;
}

/** Every run of two or more Latin letters a user would read or hear under `root`. */
export function englishLeftIn(root: HTMLElement, allowed: readonly string[] = []): string[] {
  const allowedPattern = new RegExp([...ALWAYS_ALLOWED, ...allowed].map(escaped).join('|'), 'g');
  const texts: string[] = [];
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!isSkipped(node.parentElement)) texts.push(node.textContent ?? '');
  }
  for (const element of [root, ...root.querySelectorAll('*')]) {
    if (isSkipped(element)) continue;
    for (const name of READ_ATTRIBUTES) {
      const value = element.getAttribute(name);
      if (value) texts.push(value);
    }
  }
  return texts.flatMap((text) => text.replace(allowedPattern, ' ').match(LATIN_WORD) ?? []);
}

/** Fails a spec when English is left in a Ukrainian view. */
export function expectNoEnglish(root: HTMLElement, allowed: readonly string[] = []): void {
  const left = englishLeftIn(root, allowed);
  if (left.length > 0) throw new Error(`English left in the view: ${left.join(', ')}`);
}
