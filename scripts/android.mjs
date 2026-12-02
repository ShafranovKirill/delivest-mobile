#!/usr/bin/env node

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync, copyFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const uuidPattern = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const profileNamePattern = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const envNamePattern = /^DELIVEST_[A-Z0-9_]+_KEYSTORE$/;

function requireField(condition, message) {
  if (!condition) throw new Error(message);
}

function string(value, label) {
  requireField(typeof value === 'string' && value.trim() === value && value.length > 0, `${label} must be a nonempty string`);
  return value;
}

function object(value, label) {
  requireField(value !== null && typeof value === 'object' && !Array.isArray(value), `${label} must be an object`);
  return value;
}

function assetPath(value, label, projectRoot) {
  string(value, label);
  requireField(!isAbsolute(value) && !value.split(/[\\/]/).includes('..') && !value.includes('\\'), `${label} must be a relative path inside the project`);
  requireField(value.toLowerCase().endsWith('.png'), `${label} must be a PNG`);
  const resolved = resolve(projectRoot, value);
  requireField(existsSync(resolved), `${label} does not exist: ${value}`);
  const actual = realpathSync(resolved);
  requireField(actual.startsWith(`${realpathSync(projectRoot)}${sep}`) && statSync(actual).isFile(), `${label} must be a file inside the project`);
  const header = readFileSync(actual).subarray(0, 33);
  const signature = Buffer.from('89504e470d0a1a0a', 'hex');
  const allowedDepths = { 0: [1, 2, 4, 8, 16], 2: [8, 16], 3: [1, 2, 4, 8], 4: [8, 16], 6: [8, 16] };
  requireField(
    header.length === 33 && header.subarray(0, 8).equals(signature) &&
    header.readUInt32BE(8) === 13 && header.toString('ascii', 12, 16) === 'IHDR' &&
    header.readUInt32BE(16) > 0 && header.readUInt32BE(20) > 0 &&
    allowedDepths[header[25]]?.includes(header[24]) &&
    header[26] === 0 && header[27] === 0 && [0, 1].includes(header[28]),
    `${label} must contain a valid PNG signature and IHDR`
  );
}

function httpsOrigin(value, label) {
  string(value, label);
  let url;
  try { url = new URL(value); } catch { throw new Error(`${label} must be an HTTPS origin`); }
  requireField(url.protocol === 'https:' && url.username === '' && url.password === '' && url.search === '' && url.hash === '' && url.pathname === '/' && value === url.origin, `${label} must be an HTTPS origin`);
}

function run(program, args, { cwd, env = process.env, secrets = [] } = {}) {
  const result = spawnSync(program, args, { cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  const redact = (text) => secrets.reduce((out, secret) => secret ? out.split(secret).join('[REDACTED]') : out, text || '');
  if (result.error || result.status !== 0) {
    const output = redact(`${result.stdout || ''}\n${result.stderr || ''}`).trim();
    throw new Error(`${basename(program)} failed${result.status === null ? '' : ` (exit ${result.status})`}${result.error ? `: ${result.error.message}` : ''}${output ? `\n${output.slice(-8000)}` : ''}`);
  }
  return redact(result.stdout);
}

function signingEnvironment(profile, env) {
  const keyRef = profile.android.signingKeyRef;
  const stem = keyRef.slice(0, -'_KEYSTORE'.length);
  const storePasswordRef = `${stem}_STORE_PASSWORD`;
  const keyPasswordRef = `${stem}_KEY_PASSWORD`;
  const keyPath = env[keyRef];
  requireField(typeof keyPath === 'string' && isAbsolute(keyPath) && existsSync(keyPath) && statSync(keyPath).isFile(), `${keyRef} must name an existing absolute keystore file`);
  requireField(typeof env[storePasswordRef] === 'string' && env[storePasswordRef].length > 0, `${storePasswordRef} is required`);
  requireField(typeof env[keyPasswordRef] === 'string' && env[keyPasswordRef].length > 0, `${keyPasswordRef} is required`);
  return { keyRef, storePasswordRef, keyPasswordRef, secrets: [keyPath, env[storePasswordRef], env[keyPasswordRef]] };
}

function verifySigningKey(profile, env, signing) {
  const scratch = mkdtempSync(join(tmpdir(), 'delivest-keycheck-'));
  const keytool = env.JAVA_HOME && existsSync(join(env.JAVA_HOME, 'bin', 'keytool')) ? join(env.JAVA_HOME, 'bin', 'keytool') : 'keytool';
  try {
    try {
      run(keytool, [
        '-certreq', '-alias', profile.android.keyAlias,
        '-keystore', env[signing.keyRef],
        '-storepass:env', signing.storePasswordRef,
        '-keypass:env', signing.keyPasswordRef,
        '-file', join(scratch, 'verified.csr')
      ], { env, secrets: signing.secrets });
    } catch (error) {
      const detail = error.message.toLowerCase();
      if (detail.includes('not found') || detail.includes('does not exist') || detail.includes('not a private key') || detail.includes('has no key')) {
        throw new Error('android.keyAlias must identify a private key in the keystore');
      }
      if (detail.includes('keystore password') || detail.includes('tampered with')) {
        throw new Error(`${signing.storePasswordRef} cannot unlock android.signingKeyRef`);
      }
      if (detail.includes('cannot recover key') || detail.includes('key password') || detail.includes('unrecoverablekeyexception')) {
        throw new Error(`${signing.keyPasswordRef} cannot unlock android.keyAlias`);
      }
      throw new Error(`android.signingKeyRef, android.keyAlias or signing passwords failed keytool validation`);
    }
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

export function validateProfile(name, { projectRoot = root, env = process.env, checkSigning = true } = {}) {
  requireField(profileNamePattern.test(name), 'profile name must contain only lowercase letters, digits and hyphens');
  const path = resolve(projectRoot, 'profiles', `${name}.json`);
  requireField(existsSync(path), `profile does not exist: ${name}`);
  requireField(realpathSync(path).startsWith(`${realpathSync(projectRoot)}${sep}`), 'profile must be inside the project');
  const profile = object(JSON.parse(readFileSync(path, 'utf8')), 'profile');
  requireField(profile.schemaVersion === 1, 'schemaVersion must be 1');
  string(profile.appId, 'appId');
  if (profile.registryAppId !== undefined) {
    requireField(uuidPattern.test(profile.registryAppId), 'registryAppId must be a UUID');
  }
  requireField(profile.environment === 'test' || profile.environment === 'production', 'environment must be test or production');
  httpsOrigin(profile.apiUrl, 'apiUrl');
  string(profile.displayName, 'displayName');
  const android = object(profile.android, 'android');
  requireField(typeof android.applicationId === 'string' && /^(?:[a-z][a-z0-9_]*\.)+[a-z][a-z0-9_]*$/.test(android.applicationId), 'android.applicationId is invalid');
  requireField(profile.environment === 'test' ? android.applicationId.endsWith('.test') : !android.applicationId.endsWith('.test'), 'android.applicationId must end in .test for test and must not for production');
  requireField(profile.environment === 'test' || profile.registryAppId, 'registryAppId is required for production');
  requireField(Number.isSafeInteger(android.versionCode) && android.versionCode > 0 && android.versionCode <= 2100000000, 'android.versionCode must be an integer from 1 to 2100000000');
  string(android.versionName, 'android.versionName');
  requireField(/^[0-9]+(?:\.[0-9]+)*(?:[-+][A-Za-z0-9.-]+)?$/.test(android.versionName), 'android.versionName is invalid');
  string(android.linkHost, 'android.linkHost');
  requireField(/^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(android.linkHost), 'android.linkHost must be a bare DNS host with valid labels');
  string(android.pushProjectId, 'android.pushProjectId');
  requireField(envNamePattern.test(android.signingKeyRef), 'android.signingKeyRef must be a DELIVEST_*_KEYSTORE environment variable');
  string(android.keyAlias, 'android.keyAlias');
  const theme = object(profile.theme, 'theme');
  for (const key of ['background', 'primary', 'text']) requireField(typeof theme[key] === 'string' && /^#[0-9A-Fa-f]{6}$/.test(theme[key]), `theme.${key} must be a six-digit hex color`);
  assetPath(theme.logo, 'theme.logo', projectRoot);
  assetPath(theme.icon, 'theme.icon', projectRoot);
  if (checkSigning) {
    const signing = signingEnvironment(profile, env);
    verifySigningKey(profile, env, signing);
  }
  return { profile, path };
}

function buildTool(name, env) {
  const sdk = env.ANDROID_HOME || env.ANDROID_SDK_ROOT;
  if (sdk && existsSync(join(sdk, 'build-tools'))) {
    const versions = readdirSync(join(sdk, 'build-tools')).sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    for (const version of versions) {
      const candidate = join(sdk, 'build-tools', version, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return name;
}

export function parseSignerSha256(output) {
  const match = output.match(/^\s*(?:Signer #\d+|V\d+ Signer):? certificate SHA-256 digest:\s*([0-9a-f:]+)\s*$/im);
  const digest = match?.[1].replaceAll(':', '').toLowerCase();
  requireField(digest && /^[0-9a-f]{64}$/.test(digest), 'apksigner did not report a valid signer SHA-256 digest');
  return digest;
}

export function checkPublishedVersion(versionCode, published) {
  requireField(typeof published === 'string' && /^(0|[1-9]\d{0,9})$/.test(published) && Number(published) <= 2100000000,
    'DELIVEST_PUBLISHED_VERSION_CODE must contain the current published versionCode of this package, or 0 for its first release');
  requireField(versionCode > Number(published), 'android.versionCode must exceed the published versionCode of this package');
  return Number(published);
}

function apkMetadata(apkPath, profile, env, secrets, provenance) {
  const apksigner = buildTool('apksigner', env);
  const output = run(apksigner, ['verify', '--verbose', '--print-certs', apkPath], { env, secrets });
  const signerCertificateSha256 = parseSignerSha256(output);
  const badging = run(buildTool('aapt', env), ['dump', 'badging', apkPath], { env, secrets });
  const packageInfo = badging.match(/^package: name='([^']+)' versionCode='([^']+)' versionName='([^']+)'/m);
  requireField(packageInfo, 'aapt did not report APK package and version');
  requireField(packageInfo[1] === profile.android.applicationId && Number(packageInfo[2]) === profile.android.versionCode && packageInfo[3] === profile.android.versionName, 'APK package or version differs from the profile');
  return {
    schemaVersion: 2,
    ...provenance,
    appId: profile.appId,
    environment: profile.environment,
    applicationId: packageInfo[1],
    versionCode: Number(packageInfo[2]),
    versionName: packageInfo[3],
    signerCertificateSha256,
    apkSha256: createHash('sha256').update(readFileSync(apkPath)).digest('hex'),
    createdAt: new Date().toISOString()
  };
}

export function build(name, type, { projectRoot = root, env = process.env } = {}) {
  requireField(type === 'debug' || type === 'release', 'build type must be debug or release');
  const { profile, path } = validateProfile(name, { projectRoot, env });
  const localUrl = env.DELIVEST_LOCAL_API_URL;
  const localAppId = env.DELIVEST_LOCAL_REGISTRY_APP_ID;
  if (localUrl || localAppId) {
    requireField(type === 'debug' && profile.environment === 'test', 'local diagnostics require a test debug build');
    requireField(/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}$/.test(localUrl ?? '') && Number(localUrl.split(':').at(-1)) <= 65535, 'DELIVEST_LOCAL_API_URL must be an IPv4 loopback origin');
    requireField(uuidPattern.test(localAppId ?? ''), 'DELIVEST_LOCAL_REGISTRY_APP_ID must be a UUID');
  }
  if (type === 'release') requireField(profile.registryAppId, 'registryAppId is required for release');
  const publishedVersionCode = type === 'release'
    ? checkPublishedVersion(profile.android.versionCode, env.DELIVEST_PUBLISHED_VERSION_CODE)
    : null;
  const gitSha = run('git', ['rev-parse', 'HEAD'], {cwd: projectRoot}).trim();
  const sourceDirty = Boolean(run('git', ['status', '--porcelain'], {cwd: projectRoot}).trim());
  const provenance = {
    gitSha, sourceDirty, buildType: type, publishedVersionCode,
    registryAppId: localAppId || profile.registryAppId || null,
    apiOrigin: localUrl || profile.apiUrl,
  };
  const signing = signingEnvironment(profile, env);
  const artifacts = join(projectRoot, 'artifacts');
  const lock = join(artifacts, '.build.lock');
  mkdirSync(artifacts, { recursive: true });
  try { mkdirSync(lock); } catch { throw new Error(`another Android build holds ${lock}; remove the lock only after confirming that build has stopped`); }
  try {
    const androidRoot = join(projectRoot, 'android');
    const gradlew = join(androidRoot, 'gradlew');
    requireField(existsSync(gradlew), `Gradle wrapper does not exist: ${gradlew}`);
    run(gradlew, [`:app:assemble${type === 'debug' ? 'Debug' : 'Release'}`], {
      cwd: androidRoot,
      env: { ...env, DELIVEST_PROFILE: path, DELIVEST_BUILD_TYPE: type },
      secrets: signing.secrets
    });
    const builtApk = join(androidRoot, 'app', 'build', 'outputs', 'apk', type, `app-${type}.apk`);
    requireField(existsSync(builtApk), `Gradle completed without producing ${builtApk}`);
    const profileArtifacts = join(artifacts, name);
    mkdirSync(profileArtifacts, { recursive: true });
    const staging = mkdtempSync(join(profileArtifacts, `.${type}-`));
    try {
      const stagingApk = join(staging, `${name}-${type}.apk`);
      copyFileSync(builtApk, stagingApk);
      const metadata = apkMetadata(stagingApk, profile, env, signing.secrets, provenance);
      writeFileSync(join(staging, 'metadata.json'), `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
      const destination = join(profileArtifacts, type);
      rmSync(destination, { recursive: true, force: true });
      renameSync(staging, destination);
      return { apk: join(destination, `${name}-${type}.apk`), metadata };
    } finally {
      rmSync(staging, { recursive: true, force: true });
    }
  } finally {
    rmSync(lock, { recursive: true, force: true });
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const [, , name, command, ...extra] = process.argv;
    requireField(name && command && extra.length === 0 && ['validate', 'debug', 'release'].includes(command), 'usage: node scripts/android.mjs <profile-name> <debug|release|validate>');
    if (command === 'validate') {
      const { path } = validateProfile(name);
      console.log(`Validated ${path}`);
    } else {
      const result = build(name, command);
      console.log(`Built ${result.apk}`);
      console.log(`APK SHA-256: ${result.metadata.apkSha256}`);
      console.log(`Signer SHA-256: ${result.metadata.signerCertificateSha256}`);
    }
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
