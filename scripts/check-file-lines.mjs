#!/usr/bin/env node
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export const MAX_FILE_LINES = 1000;

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  '.vite',
  'coverage',
  '.gradle',
  'assets',
  '.artideck',
  '.ryugi',
  '.idea',
]);

const IGNORED_FILES = new Set(['pnpm-lock.yaml', 'gradle-wrapper.jar', '.DS_Store', 'Thumbs.db']);

const LOC_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.kt',
  '.kts',
  '.java',
  '.css',
  '.scss',
  '.html',
  '.sh',
  '.bat',
  '.yml',
  '.yaml',
  '.sql',
  '.xml',
  '.toml',
  '.gradle',
  '.pro',
  '.properties',
  '.json',
]);

const NPM_CHECK_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.sh',
  '.yml',
  '.yaml',
  '.json',
]);

const PRIVACY_TEXT_EXTENSIONS = new Set([
  ...LOC_EXTENSIONS,
  '.md',
  '.txt',
  '.env',
  '.example',
]);

const ALLOWED_GENERIC_VPS_ALIASES = new Set([
  '2c2g-vps',
  'my-vps',
  'your-vps',
  'example-vps',
  'demo-vps',
  'test-vps',
  'prod-vps',
  'staging-vps',
  'light-vps',
  'linux-vps',
  'ubuntu-vps',
  'debian-vps',
]);

const NPM_COMMAND_REGEX =
  /(?:^|[\s"'`;&|($])npm\s+(?:install|i|ci|run|exec|test|start|build|publish|add|remove|uninstall|update|init|create|pkg|audit|outdated|prune|cache|config|link|pack|version|whoami|login|logout|token)\b/;
const NPX_COMMAND_REGEX = /(?:^|[\s"'`;&|($])npx\s+(?:--?[A-Za-z0-9-]+|[@A-Za-z0-9._/-]+)/;

const PRIVACY_RULES = [
  {
    name: 'local-macos-path',
    regex: new RegExp(`(?<![A-Za-z0-9_-])/${'Users'}/[A-Za-z0-9._-]+`, 'i'),
  },
  {
    name: 'local-linux-home-path',
    regex: new RegExp(`(?<![A-Za-z0-9_-])/${'home'}/[A-Za-z0-9._-]+`, 'i'),
  },
  {
    name: 'local-windows-path',
    regex: new RegExp(`[A-Za-z]:\\\\${'Users'}\\\\[A-Za-z0-9._-]+`, 'i'),
  },
  {
    name: 'leaked-secret-token',
    regex: new RegExp(
      `\\b(${'ghp'}_[A-Za-z0-9]{20,}|${'github_pat'}_[A-Za-z0-9_]{20,}|${'AKIA'}[0-9A-Z]{16}|${'sk'}-[A-Za-z0-9]{20,})\\b`,
    ),
  },
  {
    name: 'private-key-block',
    regex: new RegExp(`-----BEGIN (?:RSA |EC |OPENSSH )?${'PRIVATE KEY'}-----`),
  },
  {
    name: 'chrome-profile-id',
    regex: /\bProfile\s+\d+\b/,
  },
  {
    name: 'personal-vps-alias',
    regex: /\b([a-z][a-z0-9]{2,}-vps)\b/gi,
    filterMatch(match) {
      return !ALLOWED_GENERIC_VPS_ALIASES.has(match.toLowerCase());
    },
  },
];

function normalizeRelPath(filePath) {
  return filePath.split(path.sep).join('/');
}

function getExtensionKey(relPath) {
  const base = path.basename(relPath);
  if (base === '.env.example') {
    return '.example';
  }
  if (
    base === 'Dockerfile' ||
    base.startsWith('Dockerfile.') ||
    base === 'Makefile' ||
    base === 'gradlew'
  ) {
    return '.sh';
  }
  return path.extname(base).toLowerCase();
}

export function countLines(content) {
  if (content.length === 0) {
    return 0;
  }
  const normalized = content.endsWith('\n') ? content.slice(0, -1) : content;
  if (normalized.length === 0) {
    return 1;
  }
  return normalized.split('\n').length;
}

function isCommentLine(trimmedLine, ext) {
  if (ext === '.sh' || ext === '.yml' || ext === '.yaml') {
    return trimmedLine.startsWith('#');
  }
  return (
    trimmedLine.startsWith('//') ||
    trimmedLine.startsWith('/*') ||
    trimmedLine.startsWith('*')
  );
}

function parseExtraForbiddenTerms(extraTermsInput) {
  if (Array.isArray(extraTermsInput)) {
    return extraTermsInput.map((term) => term.trim()).filter(Boolean);
  }
  if (typeof extraTermsInput === 'string' && extraTermsInput.trim().length > 0) {
    return extraTermsInput
      .split(',')
      .map((term) => term.trim())
      .filter(Boolean);
  }
  return [];
}

/**
 * Checks a single file's content for LOC limits, forbidden npm/npx usage, and privacy leaks.
 */
export function checkFileContent(relPath, content, options = {}) {
  const normalizedPath = normalizeRelPath(relPath);
  const ext = getExtensionKey(normalizedPath);
  const maxLines = options.maxLines ?? MAX_FILE_LINES;
  const extraForbiddenTerms = parseExtraForbiddenTerms(
    options.extraForbiddenTerms ?? process.env.SHIZUKU_FORBIDDEN_TERMS,
  );
  const violations = [];

  if (LOC_EXTENSIONS.has(ext)) {
    const lines = countLines(content);
    if (lines > maxLines) {
      violations.push({
        file: normalizedPath,
        rule: 'max-file-lines',
        message: `File has ${lines} lines (limit: ${maxLines})`,
      });
    }
  }

  const isGuardSelf = normalizedPath === 'scripts/check-file-lines.mjs';
  const isGuardTest = normalizedPath.endsWith('/check-loc.test.ts');

  if (!isGuardSelf && !isGuardTest && NPM_CHECK_EXTENSIONS.has(ext)) {
    if (path.basename(normalizedPath) === 'package.json') {
      try {
        const pkg = JSON.parse(content);
        if (pkg && typeof pkg.scripts === 'object' && pkg.scripts !== null) {
          for (const [scriptName, scriptCmd] of Object.entries(pkg.scripts)) {
            if (typeof scriptCmd === 'string' && /\b(?:npm|npx)\b/.test(scriptCmd)) {
              violations.push({
                file: normalizedPath,
                rule: 'forbid-npm',
                message: `package.json script "${scriptName}" uses forbidden npm/npx command; use pnpm instead`,
              });
            }
          }
        }
      } catch {
        violations.push({
          file: normalizedPath,
          rule: 'invalid-json',
          message: 'Unable to parse package.json',
        });
      }
    } else {
      const lines = content.split('\n');
      for (let i = 0; i < lines.length; i += 1) {
        const line = lines[i] ?? '';
        const trimmed = line.trim();
        if (!trimmed || isCommentLine(trimmed, ext)) {
          continue;
        }
        if (NPM_COMMAND_REGEX.test(line) || NPX_COMMAND_REGEX.test(line)) {
          violations.push({
            file: normalizedPath,
            line: i + 1,
            rule: 'forbid-npm',
            message: 'Forbidden npm/npx invocation detected; use pnpm instead',
          });
        }
      }
    }
  }

  if (!isGuardSelf && !isGuardTest && PRIVACY_TEXT_EXTENSIONS.has(ext)) {
    const lines = content.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i] ?? '';
      for (const rule of PRIVACY_RULES) {
        if (rule.regex.global) {
          rule.regex.lastIndex = 0;
          let match = rule.regex.exec(line);
          while (match !== null) {
            const matchedText = match[0];
            if (!rule.filterMatch || rule.filterMatch(matchedText)) {
              violations.push({
                file: normalizedPath,
                line: i + 1,
                rule: `privacy:${rule.name}`,
                message: `Potential sensitive string or personal host alias detected (${rule.name})`,
              });
              break;
            }
            match = rule.regex.exec(line);
          }
        } else if (rule.regex.test(line)) {
          violations.push({
            file: normalizedPath,
            line: i + 1,
            rule: `privacy:${rule.name}`,
            message: `Potential private path, credential, or local profile detected (${rule.name})`,
          });
        }
      }

      for (const term of extraForbiddenTerms) {
        if (line.toLowerCase().includes(term.toLowerCase())) {
          violations.push({
            file: normalizedPath,
            line: i + 1,
            rule: 'privacy:custom-forbidden-term',
            message: 'Forbidden term configured via SHIZUKU_FORBIDDEN_TERMS detected',
          });
        }
      }
    }
  }

  return violations;
}

async function collectFiles(rootDir, currentDir = rootDir, result = []) {
  const entries = await readdir(currentDir, { withFileTypes: true });
  for (const entry of entries) {
    if (entry.isDirectory()) {
      if (IGNORED_DIRS.has(entry.name)) {
        continue;
      }
      await collectFiles(rootDir, path.join(currentDir, entry.name), result);
    } else if (entry.isFile()) {
      if (IGNORED_FILES.has(entry.name)) {
        continue;
      }
      const absPath = path.join(currentDir, entry.name);
      result.push(path.relative(rootDir, absPath));
    }
  }
  return result;
}

export async function runRepoChecks(rootDir, options = {}) {
  const relPaths = await collectFiles(rootDir);
  const violations = [];
  let checkedCount = 0;

  for (const relPath of relPaths) {
    const ext = getExtensionKey(relPath);
    if (!LOC_EXTENSIONS.has(ext) && !PRIVACY_TEXT_EXTENSIONS.has(ext)) {
      continue;
    }
    const content = await readFile(path.join(rootDir, relPath), 'utf8');
    checkedCount += 1;
    violations.push(...checkFileContent(relPath, content, options));
  }

  return { checkedCount, violations };
}

async function main() {
  const scriptDir = path.dirname(fileURLToPath(import.meta.url));
  const rootDir = path.resolve(scriptDir, '..');
  const { checkedCount, violations } = await runRepoChecks(rootDir);

  if (violations.length > 0) {
    for (const v of violations) {
      const loc = v.line ? `${v.file}:${v.line}` : v.file;
      console.error(`[check:loc] FAIL (${v.rule}) ${loc} - ${v.message}`);
    }
    console.error(`[check:loc] Found ${violations.length} violation(s) across ${checkedCount} files.`);
    process.exit(1);
  }

  console.log(`[check:loc] OK - checked ${checkedCount} files (all <= ${MAX_FILE_LINES} lines, 0 npm/npx or privacy violations).`);
}

const isDirectExecution =
  process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectExecution) {
  main().catch((err) => {
    console.error('[check:loc] Unexpected error:', err);
    process.exit(1);
  });
}
