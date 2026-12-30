import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';

const source = readFileSync(new URL('../src/platform/mobileDevice.ts', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
});
const exports = {};
runInNewContext(outputText, {
  exports,
  require: () => ({NativeModules: {StageDiagnostics: {installationId: () => 'default'}}}),
});

test('native capabilities are selected through the platform adapter', async () => {
  const substitute = {installationId: async () => 'substitute'};
  assert.equal(exports.deviceFromNativeModules({StageDiagnostics: substitute}), substitute);
  assert.equal(await exports.deviceFromNativeModules({StageDiagnostics: substitute}).installationId(), 'substitute');
  assert.equal(exports.device.installationId(), 'default');
  await assert.rejects(exports.deviceFromNativeModules({}).read('session'), /bridge is unavailable/);
});
