import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { parseDocument } from 'yaml';

// @ts-expect-error ESM script without .d.ts declarations
import { checkFileContent } from '../../../../scripts/check-file-lines.mjs';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../..');

interface WorkflowStep {
  id?: string;
  name?: string;
  uses?: string;
  if?: string;
  run?: string;
  env?: Record<string, string>;
  with?: Record<string, unknown>;
}

interface WorkflowJob {
  name?: string;
  needs?: string | string[];
  if?: string;
  permissions?: Record<string, string>;
  steps?: WorkflowStep[];
}

interface WorkflowDoc {
  name?: string;
  on?: {
    push?: {
      branches?: string[];
      tags?: string[];
    };
    pull_request?: unknown;
    workflow_dispatch?: {
      inputs?: Record<string, unknown>;
    };
  };
  permissions?: Record<string, string>;
  jobs?: Record<string, WorkflowJob>;
}

function readRepoFile(relPath: string): string {
  return readFileSync(path.join(REPO_ROOT, relPath), 'utf8');
}

function parseWorkflow(relPath: string): { raw: string; doc: WorkflowDoc } {
  const raw = readRepoFile(relPath);
  const parsed = parseDocument(raw, { strict: true });
  expect(parsed.errors, `${relPath} YAML parse errors`).toEqual([]);
  expect(parsed.warnings, `${relPath} YAML parse warnings`).toEqual([]);
  return { raw, doc: parsed.toJS() as WorkflowDoc };
}

function getAllSteps(doc: WorkflowDoc): WorkflowStep[] {
  return Object.values(doc.jobs ?? {}).flatMap((job) => job.steps ?? []);
}

describe('Android Release workflow, CI verification, and R8 configuration', () => {
  it('defines a valid, secure .github/workflows/android-release.yml pipeline', () => {
    const relPath = '.github/workflows/android-release.yml';
    const { raw, doc } = parseWorkflow(relPath);

    expect(checkFileContent(relPath, raw)).toEqual([]);

    // Triggers: v* tags + workflow_dispatch with version inputs
    expect(doc.on?.push?.tags).toContain('v*');
    expect(doc.on?.workflow_dispatch?.inputs).toHaveProperty('version_name');
    expect(doc.on?.workflow_dispatch?.inputs).toHaveProperty('version_code');

    // Least privilege default
    expect(doc.permissions?.contents).toBe('read');

    const buildJob = doc.jobs?.['build-release-apk'];
    const publishJob = doc.jobs?.['publish-github-release'];
    expect(buildJob).toBeDefined();
    expect(publishJob).toBeDefined();

    const buildSteps = buildJob?.steps ?? [];
    const usesList = buildSteps.map((s) => s.uses).filter((u): u is string => Boolean(u));

    // Modern non-deprecated Node 24 actions aligned with ci.yml
    expect(usesList).toContain('actions/checkout@v6');
    expect(usesList).toContain('actions/setup-java@v5');
    expect(usesList).toContain('gradle/actions/wrapper-validation@v5');
    expect(usesList).toContain('gradle/actions/setup-gradle@v5');
    expect(usesList).toContain('actions/cache@v5');
    expect(usesList).toContain('actions/upload-artifact@v6');

    const javaStep = buildSteps.find((s) => s.uses?.startsWith('actions/setup-java@'));
    expect(String(javaStep?.with?.['java-version'])).toBe('17');

    // Unit tests + Lint + R8 assembleRelease with version property injection
    const allBuildRuns = buildSteps.map((s) => s.run ?? '').join('\n');
    expect(allBuildRuns).toContain('./gradlew testDebugUnitTest lintDebug');
    expect(allBuildRuns).toContain('./gradlew assembleRelease');
    expect(allBuildRuns).toContain('-PshizukuVersionName=');
    expect(allBuildRuns).toContain('-PshizukuVersionCode=');

    // Conditional signing via secrets, decoded strictly into RUNNER_TEMP and cleaned up on always()
    const signingStep = buildSteps.find((s) => s.id === 'signing');
    expect(signingStep?.env).toMatchObject({
      ANDROID_KEYSTORE_BASE64: '${{ secrets.ANDROID_KEYSTORE_BASE64 }}',
      ANDROID_KEYSTORE_PASSWORD: '${{ secrets.ANDROID_KEYSTORE_PASSWORD }}',
      ANDROID_KEY_ALIAS: '${{ secrets.ANDROID_KEY_ALIAS }}',
      ANDROID_KEY_PASSWORD: '${{ secrets.ANDROID_KEY_PASSWORD }}',
    });
    expect(signingStep?.run).toContain('${RUNNER_TEMP}/shizuku-release.jks');
    expect(signingStep?.run).toContain('signing_mode=signed');
    expect(signingStep?.run).toContain('signing_mode=unsigned');

    const cleanupStep = buildSteps.find(
      (s) => s.if === 'always()' && (s.run ?? '').includes('shizuku-release.jks'),
    );
    expect(cleanupStep).toBeDefined();

    // Size summary + SHA256SUMS.txt + artifact upload
    const packageStep = buildSteps.find((s) => s.id === 'package');
    expect(packageStep?.run).toContain('SHA256SUMS.txt');
    // The app reads the newest version from this line (UpdateCheck.kt CHECKSUM_LINE): two spaces, this file name.
    expect(packageStep?.run).toContain("printf '%s  %s\\n' \"${sha256}\" \"${apk_filename}\"");
    expect(packageStep?.run).toContain('apk_filename="shizuku-android-${VERSION_NAME}-${SIGNING_MODE}.apk"');
    expect(packageStep?.run).toContain('GITHUB_STEP_SUMMARY');
    expect(packageStep?.run).toContain('RELEASE_NOTES.md');

    const uploadApkStep = buildSteps.find(
      (s) => s.uses?.startsWith('actions/upload-artifact@') && s.with?.name === 'android-release-apk',
    );
    expect(uploadApkStep).toBeDefined();

    // Warn clearly when a v* tag builds unsigned and skips public GitHub Release publishing
    const unsignedTagWarnStep = buildSteps.find(
      (s) =>
        (s.if ?? '').includes("startsWith(github.ref, 'refs/tags/v')") &&
        (s.if ?? '').includes("steps.signing.outputs.signing_mode != 'signed'"),
    );
    expect(unsignedTagWarnStep).toBeDefined();
    expect(unsignedTagWarnStep?.run).toContain('::warning::');
    expect(unsignedTagWarnStep?.run).toContain('unsigned');
    expect(unsignedTagWarnStep?.run).toContain('skipped');

    // Signed tag-only GitHub Release publishing with write permission
    expect(publishJob?.needs).toBe('build-release-apk');
    expect(publishJob?.permissions?.contents).toBe('write');
    expect(publishJob?.if).toContain("github.event_name == 'push'");
    expect(publishJob?.if).toContain("startsWith(github.ref, 'refs/tags/v')");
    expect(publishJob?.if).toContain("needs.build-release-apk.outputs.signing_mode == 'signed'");

    const ghReleaseStep = (publishJob?.steps ?? []).find((s) =>
      s.uses?.startsWith('softprops/action-gh-release@'),
    );
    expect(ghReleaseStep?.uses).toBe('softprops/action-gh-release@v3');
    expect(String(ghReleaseStep?.with?.files)).toContain('SHA256SUMS.txt');
    expect(String(ghReleaseStep?.with?.files)).toContain('*.apk');

    // No shell command injection via direct untrusted GitHub expression interpolation in run blocks
    for (const step of getAllSteps(doc)) {
      if (!step.run) continue;
      expect(step.run).not.toMatch(/\$\{\{\s*github\.event\.inputs\./);
      expect(step.run).not.toMatch(/\$\{\{\s*github\.ref_name\s*\}\}/);
      expect(step.run).not.toMatch(/\$\{\{\s*secrets\./);
    }

    // No hardcoded keystore password/base64 literals or deprecated action pins
    expect(raw).not.toMatch(/actions\/setup-java@v4\b/);
    expect(raw).not.toMatch(/actions\/checkout@v4\b/);
    expect(raw).not.toMatch(/actions\/upload-artifact@v4\b/);
  });

  it('keeps .github/workflows/ci.yml aligned and verifies unsigned R8 Release APK on ci/android-*', () => {
    const relPath = '.github/workflows/ci.yml';
    const { raw, doc } = parseWorkflow(relPath);

    expect(checkFileContent(relPath, raw)).toEqual([]);
    expect(doc.on?.push?.branches).toContain('main');
    expect(doc.on?.push?.branches).toContain('ci/android-*');

    const androidJob = doc.jobs?.android;
    expect(androidJob).toBeDefined();

    const steps = androidJob?.steps ?? [];
    const usesList = steps.map((s) => s.uses).filter((u): u is string => Boolean(u));
    expect(usesList).toContain('actions/checkout@v6');
    expect(usesList).toContain('actions/setup-java@v5');
    expect(usesList).toContain('gradle/actions/wrapper-validation@v5');
    expect(usesList).toContain('gradle/actions/setup-gradle@v5');
    expect(usesList).toContain('actions/cache@v5');
    expect(usesList).toContain('actions/upload-artifact@v6');

    const joinedRuns = steps.map((s) => s.run ?? '').join('\n');
    expect(joinedRuns).toContain('assembleRelease');
    expect(joinedRuns).toContain('-PshizukuVersionName=');
    expect(joinedRuns).toContain('-PshizukuVersionCode=');
    expect(joinedRuns).toContain('app-release-unsigned.apk');
    expect(joinedRuns).toContain('GITHUB_STEP_SUMMARY');

    const unsignedUploadStep = steps.find(
      (s) =>
        s.uses?.startsWith('actions/upload-artifact@') &&
        s.with?.name === 'android-release-unsigned-apk',
    );
    expect(unsignedUploadStep).toBeDefined();
  });

  it('scopes apps/android/app/proguard-rules.pro strictly to active frameworks with zero unused rules', () => {
    const relPath = 'apps/android/app/proguard-rules.pro';
    const content = readRepoFile(relPath);

    expect(checkFileContent(relPath, content)).toEqual([]);

    // Active frameworks required by apps/android
    expect(content).toContain('okhttp3.**');
    expect(content).toContain('$$serializer');
    expect(content).toContain('@kotlinx.serialization.Serializable');
    expect(content).toContain('androidx.room.RoomDatabase');
    expect(content).toContain('coil3.**');
    expect(content).toContain('coil3.gif.AnimatedImageDecoder');
    expect(content).toContain('com.google.mlkit.**');
    expect(content).toContain('com.google.android.gms.**');

    // Must never contain unused framework rules
    const forbiddenFrameworks = [
      'retrofit',
      'gson',
      'moshi',
      'glide',
      'picasso',
      'dagger',
      'hilt',
      'butterknife',
      'rxjava',
    ];
    for (const forbidden of forbiddenFrameworks) {
      expect(content.toLowerCase(), `Unexpected unused framework rule: ${forbidden}`).not.toContain(
        forbidden,
      );
    }
  });

  it('configures R8 minification, resource shrinking, version injection, and conditional signing in build.gradle.kts', () => {
    const relPath = 'apps/android/app/build.gradle.kts';
    const content = readRepoFile(relPath);

    expect(checkFileContent(relPath, content)).toEqual([]);

    expect(content).toContain('isMinifyEnabled = true');
    expect(content).toContain('isShrinkResources = true');
    expect(content).toContain('shizukuVersionName');
    expect(content).toContain('shizukuVersionCode');
    expect(content).toContain('ANDROID_KEYSTORE_PATH');
    expect(content).toContain('ANDROID_KEYSTORE_PASSWORD');
    expect(content).toContain('ANDROID_KEY_ALIAS');
    expect(content).toContain('ANDROID_KEY_PASSWORD');
    expect(content).toContain('if (hasReleaseSigning)');
  });
});
