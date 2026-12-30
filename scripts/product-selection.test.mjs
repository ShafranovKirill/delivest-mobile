import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {runInNewContext} from 'node:vm';
import ts from 'typescript';
import {initialSelection} from '../src/storefront.ts';

const source = readFileSync(new URL('../src/menu/productSelection.ts', import.meta.url), 'utf8');
const {outputText} = ts.transpileModule(source, {
  compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022},
});
const exports = {};
runInNewContext(outputText, {exports, require: () => ({initialSelection})});
const product = {id: 'pizza', modifier_groups: [{id: 'size', min: 1, max: 1, modifiers: [
  {id: 'large', is_default: true}, {id: 'small'},
]}]};

test('product selection restores the edited variant and opens choices for required groups', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(exports.selectionForProduct(product, {modifiers: [{id: 'small', quantity: 1}]}))),
    {size: {small: 1}});
  const firstOpen = JSON.parse(JSON.stringify(exports.selectionForProduct(product)));
  const reopened = JSON.parse(JSON.stringify(exports.selectionForProduct(product, {modifiers: [{id: 'small', quantity: 1}]})));
  assert.deepEqual(firstOpen, {size: {large: 1}});
  assert.deepEqual(reopened, {size: {small: 1}});
  assert.equal(exports.requiresProductSelection(product), true);
  assert.equal(exports.editableCartProduct([product], {productId: 'pizza', modifiers: []}), product);
  assert.equal(exports.editableCartProduct([{...product, stopped: true}], {productId: 'pizza', modifiers: []}), undefined);
});
