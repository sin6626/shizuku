import { describe, expect, it } from 'vitest';

// @ts-expect-error ESM script without .d.ts declarations
import { checkFileContent, countLines, MAX_FILE_LINES } from '../../../../scripts/check-file-lines.mjs';

describe('scripts/check-file-lines.mjs static guard', () => {
  it('enforces the 1000-line per-file limit', () => {
    const exactLimit = Array.from({ length: MAX_FILE_LINES }, (_, i) => `const x${i} = ${i};`).join('\n');
    expect(countLines(exactLimit)).toBe(MAX_FILE_LINES);
    expect(checkFileContent('apps/server/src/ok.ts', exactLimit)).toEqual([]);

    const overLimit = `${exactLimit}\nconst overflow = true;\n`;
    expect(countLines(overLimit)).toBe(MAX_FILE_LINES + 1);
    const violations = checkFileContent('apps/server/src/too-long.ts', overLimit);
    expect(violations.some((v: { rule: string }) => v.rule === 'max-file-lines')).toBe(true);
  });

  it('blocks npm and npx invocations while allowing pnpm', () => {
    const badPkg = JSON.stringify({
      name: 'demo',
      scripts: { build: ['n', 'pm run build'].join('') },
    });
    expect(
      checkFileContent('apps/web/package.json', badPkg).some(
        (v: { rule: string }) => v.rule === 'forbid-npm',
      ),
    ).toBe(true);

    const goodPkg = JSON.stringify({
      name: 'demo',
      scripts: { build: 'pnpm run build' },
    });
    expect(checkFileContent('apps/web/package.json', goodPkg)).toEqual([]);

    const badWorkflow = `steps:\n  - run: ${'n' + 'px'} vitest run\n`;
    expect(
      checkFileContent('.github/workflows/test.yml', badWorkflow).some(
        (v: { rule: string }) => v.rule === 'forbid-npm',
      ),
    ).toBe(true);

    const badDockerfile = `FROM node:24-slim\nRUN ${'n' + 'pm'} ci\n`;
    expect(
      checkFileContent('Dockerfile', badDockerfile).some(
        (v: { rule: string }) => v.rule === 'forbid-npm',
      ),
    ).toBe(true);

    const commentedScript = `// Never use ${'n' + 'pm'} install here\nconst cmd = 'pnpm install';\n`;
    expect(checkFileContent('apps/server/src/doc.ts', commentedScript)).toEqual([]);
  });

  it('blocks local absolute paths, leaked tokens, chrome profiles, personal vps aliases, and custom terms', () => {
    const localPath = `const p = "/${'Users'}/alice/project";`;
    expect(
      checkFileContent('apps/server/src/path.ts', localPath).some((v: { rule: string }) =>
        v.rule.startsWith('privacy:'),
      ),
    ).toBe(true);

    const leakedToken = `const tok = "${'ghp'}_1234567890abcdefghijklmno";`;
    expect(
      checkFileContent('apps/server/src/token.ts', leakedToken).some(
        (v: { rule: string }) => v.rule === 'privacy:leaked-secret-token',
      ),
    ).toBe(true);

    const personalAlias = 'ssh alice-vps';
    expect(
      checkFileContent('docs/deploy.md', personalAlias).some(
        (v: { rule: string }) => v.rule === 'privacy:personal-vps-alias',
      ),
    ).toBe(true);

    expect(checkFileContent('docs/deploy.md', 'Runs smoothly on a 2c2g-vps host.')).toEqual([]);

    const customLeak = checkFileContent('docs/note.md', 'host=secret-internal-box', {
      extraForbiddenTerms: ['secret-internal-box'],
    });
    expect(customLeak.some((v: { rule: string }) => v.rule === 'privacy:custom-forbidden-term')).toBe(
      true,
    );
  });
});
