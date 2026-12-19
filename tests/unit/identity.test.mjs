import { test } from 'vitest';
import assert from 'node:assert/strict';
import { isValidIdentity } from '../../src/server/auth/identity.mjs';
import { personalAdminIdentity } from '../../src/server/auth/mfa.mjs';
import { passwordError } from '../../src/server/auth/password.mjs';

test('password length uses code points for the minimum and UTF-8 bytes for the maximum', () => {
  assert.ok(passwordError(null));
  assert.ok(passwordError('🔑'.repeat(11)));
  assert.equal(passwordError('🔑'.repeat(18)), null);
  assert.ok(passwordError('🔑'.repeat(19)));
});

test('requires a name and a single @ with a dotted domain', () => {
  const address = 'maya+class@school.edu.lk';
  assert.equal(isValidIdentity('Maya', address), true);
  for (const name of [null, '  ', 'a'.repeat(101)]) {
    assert.equal(isValidIdentity(name, address), false);
  }
  for (const email of [null, '@a.b', 'a.b', 'a@b.c@', 'a@b', 'a@.b', 'a@b.', 'a@b .c', 'a@' + '.'.repeat(251) + ' ']) {
    assert.equal(isValidIdentity('Maya', email), false);
  }
});

test('registration trims email only after checking the original length', () => {
  const options = { trimEmail: true };
  assert.equal(isValidIdentity('Maya', ' a@b.c '), false);
  assert.equal(isValidIdentity('Maya', ' a@b.c ', options), true);
  const address = 'a'.repeat(250) + '@b.c';
  assert.equal(isValidIdentity('Maya', address, options), true);
  assert.equal(isValidIdentity('Maya', address + ' ', options), false);
});

test('administrator email must be personal and free of surrounding whitespace', () => {
  assert.equal(personalAdminIdentity('Maya', 'maya@example.org'), true);
  assert.equal(personalAdminIdentity('Maya', 'Admin+maya@example.org'), false);
  assert.equal(personalAdminIdentity('Maya', ' maya@example.org'), false);
});
