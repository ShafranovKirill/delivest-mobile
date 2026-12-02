import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { checkPublishedVersion, parseSignerSha256, validateProfile } from './android.mjs';

const valid = {
  schemaVersion: 1,
  appId: 'sample',
  environment: 'test',
  apiUrl: 'https://api.sample.example',
  displayName: 'Sample',
  android: {
    applicationId: 'ru.delivest.sample.test',
    versionCode: 1,
    versionName: '1.0.0',
    linkHost: 'sample.example',
    pushProjectId: 'sample-push',
    signingKeyRef: 'DELIVEST_SAMPLE_KEYSTORE',
    keyAlias: 'delivest'
  },
  theme: {
    background: '#FFFFFF', primary: '#B51F38', text: '#211C1D',
    logo: 'branding/sample/logo.png', icon: 'branding/sample/icon.png'
  }
};
const pngHeader = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489', 'hex');

test('parses signer SHA-256 from build-tools 36 and 37', () => {
  const digest = '8ae5cc6887fd7e07c9287a58c10c314d60e8fa2cee47e4de71cb9e867f166717';
  assert.equal(parseSignerSha256(`Signer #1 certificate SHA-256 digest: ${digest}\n`), digest);
  assert.equal(parseSignerSha256(`Verifies\nV2 Signer: certificate SHA-256 digest: ${digest}\n`), digest);
  assert.throws(() => parseSignerSha256('V2 Signer: certificate SHA-256 digest: abcd\n'), /valid signer SHA-256/);
});

function fixture(change = () => {}) {
  const projectRoot = mkdtempSync(join(tmpdir(), 'delivest-profile-test-'));
  mkdirSync(join(projectRoot, 'profiles'));
  mkdirSync(join(projectRoot, 'branding', 'sample'), { recursive: true });
  writeFileSync(join(projectRoot, 'branding', 'sample', 'logo.png'), pngHeader);
  writeFileSync(join(projectRoot, 'branding', 'sample', 'icon.png'), pngHeader);
  const profile = structuredClone(valid);
  change(profile, projectRoot);
  writeFileSync(join(projectRoot, 'profiles', 'sample.json'), JSON.stringify(profile));
  return { projectRoot, cleanup: () => rmSync(projectRoot, { recursive: true, force: true }) };
}

function check(change, message, options = {}) {
  const { projectRoot, cleanup } = fixture(change);
  try {
    assert.throws(() => validateProfile('sample', { projectRoot, checkSigning: false, ...options }), message);
  } finally { cleanup(); }
}

test('accepts a complete profile', () => {
  const { projectRoot, cleanup } = fixture();
  try { assert.equal(validateProfile('sample', { projectRoot, checkSigning: false }).profile.appId, 'sample'); }
  finally { cleanup(); }
});

test('rejects invalid profile name before reading a path', () => {
  const { projectRoot, cleanup } = fixture();
  try { assert.throws(() => validateProfile('../other', { projectRoot, checkSigning: false }), /profile name/); }
  finally { cleanup(); }
});

test('rejects unsupported schema before later fields', () => check(p => { p.schemaVersion = 2; p.apiUrl = 'http://bad.example'; }, /schemaVersion/));
test('requires an HTTPS origin', () => check(p => { p.apiUrl = 'https://api.sample.example/path'; }, /apiUrl/));
test('requires test package suffix', () => check(p => { p.android.applicationId = 'ru.delivest.sample'; }, /\.test/));
test('forbids test suffix for production', () => check(p => { p.environment = 'production'; }, /\.test/));
test('requires a public Android registration for production', () => {
  check(p => { p.environment = 'production'; p.android.applicationId = 'ru.delivest.sample'; }, /registryAppId/);
});
test('names android.applicationId for environment mismatch', () => check(p => { p.android.applicationId = 'ru.delivest.sample'; }, /android\.applicationId/));
test('rejects versionCode above Android maximum', () => check(p => { p.android.versionCode = 2100000001; }, /android\.versionCode/));
test('rejects leading or trailing hyphens in DNS labels', () => {
  check(p => { p.android.linkHost = 'foo-.example'; }, /android\.linkHost/);
  check(p => { p.android.linkHost = 'foo.-bar.example'; }, /android\.linkHost/);
});
test('rejects an asset traversal', () => check(p => { p.theme.logo = '../outside.png'; }, /relative path/));
test('rejects text with a PNG extension', () => check((p, root) => { writeFileSync(join(root, p.theme.logo), 'not a PNG'); }, /theme\.logo.*PNG signature/));
test('rejects an asset symlink escape', () => {
  const { projectRoot, cleanup } = fixture(p => { p.theme.logo = 'branding/sample/escape.png'; });
  const outside = mkdtempSync(join(tmpdir(), 'delivest-outside-'));
  try {
    writeFileSync(join(outside, 'image.png'), pngHeader);
    symlinkSync(join(outside, 'image.png'), join(projectRoot, 'branding', 'sample', 'escape.png'));
    assert.throws(() => validateProfile('sample', { projectRoot, checkSigning: false }), /inside the project/);
  } finally { cleanup(); rmSync(outside, { recursive: true, force: true }); }
});
test('requires a valid key reference', () => check(p => { p.android.signingKeyRef = 'OTHER_KEYSTORE'; }, /signingKeyRef/));
test('requires key environment variables for signed validation', () => {
  const { projectRoot, cleanup } = fixture();
  try { assert.throws(() => validateProfile('sample', { projectRoot, env: {} }), /DELIVEST_SAMPLE_KEYSTORE/); }
  finally { cleanup(); }
});

test('checks keystore alias and both passwords without writing to the project', { skip: spawnSync('keytool', ['-help']).error ? 'keytool unavailable' : false }, () => {
  const { projectRoot, cleanup } = fixture();
  const keystore = join(projectRoot, 'test.p12');
  const env = {
    ...process.env,
    DELIVEST_SAMPLE_KEYSTORE: keystore,
    DELIVEST_SAMPLE_STORE_PASSWORD: 'sample-store-pass-123',
    DELIVEST_SAMPLE_KEY_PASSWORD: 'sample-key-pass-456'
  };
  try {
    const generated = spawnSync('keytool', [
      '-genkeypair', '-alias', 'delivest', '-keyalg', 'RSA', '-keysize', '2048',
      '-dname', 'CN=Delivest Test', '-validity', '1',
      '-keystore', keystore, '-storetype', 'JKS',
      '-storepass:env', 'DELIVEST_SAMPLE_STORE_PASSWORD',
      '-keypass:env', 'DELIVEST_SAMPLE_KEY_PASSWORD'
    ], { env, encoding: 'utf8' });
    assert.equal(generated.status, 0, 'test keystore generation failed');
    assert.equal(validateProfile('sample', { projectRoot, env }).profile.appId, 'sample');
    assert.throws(() => validateProfile('sample', { projectRoot, env: { ...env, DELIVEST_SAMPLE_KEY_PASSWORD: 'wrong-password' } }), /DELIVEST_SAMPLE_KEY_PASSWORD/);
  } finally { cleanup(); }
});

test('rejects a trusted certificate entry without a private key', { skip: spawnSync('keytool', ['-help']).error ? 'keytool unavailable' : false }, () => {
  const { projectRoot, cleanup } = fixture();
  const source = join(projectRoot, 'source.p12');
  const certificate = join(projectRoot, 'certificate.pem');
  const trusted = join(projectRoot, 'trusted.p12');
  const env = {
    ...process.env,
    DELIVEST_SAMPLE_KEYSTORE: trusted,
    DELIVEST_SAMPLE_STORE_PASSWORD: 'sample-store-pass-123',
    DELIVEST_SAMPLE_KEY_PASSWORD: 'sample-key-pass-456'
  };
  const keytool = env.JAVA_HOME ? join(env.JAVA_HOME, 'bin', 'keytool') : 'keytool';
  const execute = args => {
    const result = spawnSync(keytool, args, { env, encoding: 'utf8' });
    assert.equal(result.status, 0, 'test certificate setup failed');
  };
  try {
    execute(['-genkeypair', '-alias', 'delivest', '-keyalg', 'RSA', '-keysize', '2048', '-dname', 'CN=Delivest Test', '-validity', '1', '-keystore', source, '-storetype', 'PKCS12', '-storepass:env', 'DELIVEST_SAMPLE_STORE_PASSWORD', '-keypass:env', 'DELIVEST_SAMPLE_KEY_PASSWORD']);
    execute(['-exportcert', '-rfc', '-alias', 'delivest', '-keystore', source, '-storepass:env', 'DELIVEST_SAMPLE_STORE_PASSWORD', '-file', certificate]);
    execute(['-importcert', '-noprompt', '-alias', 'delivest', '-file', certificate, '-keystore', trusted, '-storetype', 'PKCS12', '-storepass:env', 'DELIVEST_SAMPLE_STORE_PASSWORD']);
    assert.throws(() => validateProfile('sample', { projectRoot, env }), /android\.keyAlias.*private key/);
  } finally { cleanup(); }
});

test('release version must exceed the published code for the package', () => {
  assert.equal(checkPublishedVersion(1, '0'), 0);
  assert.equal(checkPublishedVersion(12, '11'), 11);
  assert.throws(() => checkPublishedVersion(11, '11'), /exceed/);
  assert.throws(() => checkPublishedVersion(12, undefined), /published versionCode/);
  assert.throws(() => checkPublishedVersion(12, '1.1'), /published versionCode/);
});
