// The engine owns its folder: every namespace resolves under qwasm2/, and none can
// climb out of it. Runs against the built SDK (make build-sdk), the module a host
// actually imports — which also proves it loads with no import map or bundler.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import Qwasm2SDK, { storagePath } from '../dist/qwasm2/qwasm2.sdk.js';

const cases = [
  [undefined, 'default', 'qwasm2/default', false],
  ['', 'default', 'qwasm2/default', false],
  [{ id: 'sonic-1' }, 'default', 'qwasm2/default', false],
  ['sonic-1', 'sonic-1', 'qwasm2/sonic-1', false],
  ['sonic-2/profile-a', 'sonic-2/profile-a', 'qwasm2/sonic-2/profile-a', false],
  [' a b /c? ', 'a_b/c_', 'qwasm2/a_b/c_', false],
  ['../x', 'x', 'qwasm2/x', false],
  ['./../../etc', 'etc', 'qwasm2/etc', false],
  ['..', 'default', 'qwasm2/default', false],
  ['/abs/path', 'abs/path', 'qwasm2/abs/path', false],
  // the old convention: the prefix is stripped once, so the files stay where they were
  ['qwasm2/Sonic1', 'Sonic1', 'qwasm2/Sonic1', true],
  // a game literally named like the engine is not mistaken for the prefix
  ['qwasm2', 'qwasm2', 'qwasm2/qwasm2', false],
];

for (const [input, namespace, path, prefixed] of cases) {
  test(`storagePath('qwasm2', ${JSON.stringify(input)}) → ${path}`, () => {
    assert.deepEqual(storagePath('qwasm2', input), { namespace, path, prefixed });
  });
}

test('the engine id is the folder', () => {
  assert.equal(Qwasm2SDK.id, 'qwasm2');
  assert.ok(storagePath(Qwasm2SDK.id, 'x').path.startsWith(`${Qwasm2SDK.id}/`));
});

