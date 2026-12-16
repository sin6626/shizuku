import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';

const SRC = path.resolve(__dirname, '..');
const sources = (readdirSync(SRC, { recursive: true }) as string[])
  .filter((file) => /\.tsx?$/.test(file) && !file.includes('__tests__'))
  .map((file) => ({ file, text: readFileSync(path.join(SRC, file), 'utf8') }));

describe('icons', () => {
  it('come only from the Kubai line set', () => {
    const offenders = sources
      .filter(({ text }) => /from ['"](lucide-react|kubai-icons-react(?!\/line['"]))/.test(text))
      .map(({ file }) => file);
    expect(offenders).toEqual([]);
  });

  it('are drawn only through Icon, so each one gets the same box, stroke and hover', () => {
    const offenders = sources.flatMap(({ file, text }) => {
      const imported = /import\s*\{([^}]*)\}\s*from\s*'kubai-icons-react\/line'/.exec(text)?.[1] ?? '';
      return imported
        .split(',')
        .map((name) => name.trim())
        .filter((name) => name && !name.startsWith('type ') && new RegExp(`<${name}\\b`).test(text))
        .map((name) => `${file}: <${name}>`);
    });
    expect(offenders).toEqual([]);
  });
});
