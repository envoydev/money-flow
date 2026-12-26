import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

export const FILE_TIME = new Date('2026-06-01T10:00:00Z');

/** One file for each type that the build of the web app makes, and some that must never be sent. */
export const FILES = {
  'index.html': '<!doctype html><title>Money Flow</title>',
  'main-ABC123.js': 'console.log(1);',
  'styles-ABC123.css': 'p{color:red}',
  'favicon.ico': 'invented icon',
  '3rdpartylicenses.txt': 'invented licences',
  'media/icons-ABC123.woff2': 'invented font',
  'media/line-ABC123.svg': '<svg xmlns="http://www.w3.org/2000/svg"/>',
  'media/shot-ABC123.png': 'invented image',
  'data-ABC123.json': '{"a":1}',
  'empty-ABC123.js': '',
  'a b-ABC123.js': 'console.log(2);',
};

export function makeStaticFolder() {
  const parent = mkdtempSync(join(tmpdir(), 'mf-static-'));
  const path = join(parent, 'browser');
  const files = {
    ...FILES,
    '.hidden': 'hidden',
    '.well-known/x.txt': 'x',
    '../outside.txt': 'out',
  };
  for (const [name, text] of Object.entries(files)) {
    const file = join(path, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    utimesSync(file, FILE_TIME, FILE_TIME);
  }
  return { path, remove: () => rmSync(parent, { recursive: true, force: true }) };
}
