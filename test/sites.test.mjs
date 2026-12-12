// OYS-262: site permissions per account (src/core/sites.js).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { siteAccounts, isLegacy, isAllowed, allow, bindLegacy, forgetAccount, sitesFor } from '../src/core/sites.js';

const A = '0x1111111111111111111111111111111111111111';
const B = '0x2222222222222222222222222222222222222222';
const SITE = 'https://app.example';
const OTHER = 'https://other.example';

test('a site connected with account A does not see account B', () => {
  let sites = {};
  assert.equal(isAllowed(sites, SITE, A), false);
  sites = allow(sites, SITE, A);
  assert.equal(isAllowed(sites, SITE, A), true);
  assert.equal(isAllowed(sites, SITE, A.toUpperCase().replace('0X', '0x')), true, 'case does not matter');
  assert.equal(isAllowed(sites, SITE, B), false, 'B was never approved for this site');
  assert.equal(isAllowed(sites, OTHER, A), false, 'another site is not connected');
  assert.equal(isAllowed(sites, SITE, null), false, 'no account while locked');
  sites = allow(sites, SITE, B);
  assert.deepEqual(siteAccounts(sites, SITE), [A, B]);
  assert.deepEqual(siteAccounts(allow(sites, SITE, A), SITE), [B, A], 'approving again moves it last, no duplicate');
});

test('a permission stored by wallet 0.7.4 (one for every account) is bound to the account in use', () => {
  const old = { [SITE]: true, [OTHER]: { accounts: [B] } };
  assert.equal(isLegacy(old, SITE), true);
  assert.equal(isAllowed(old, SITE, A), false, 'not allowed until bound');
  const bound = bindLegacy(old, SITE, A);
  assert.notEqual(bound, old, 'a copy');
  assert.deepEqual(bound[SITE], { accounts: [A] });
  assert.equal(isAllowed(bound, SITE, B), false, 'the other accounts stay hidden');
  assert.equal(bindLegacy(bound, SITE, B), bound, 'nothing to bind twice');
  assert.equal(bindLegacy(old, SITE, null), old, 'nothing bound without an account');
});

test('the popup lists the sites of the selected account; removing an account removes it from every site', () => {
  let sites = allow(allow(allow({}, SITE, A), OTHER, B), SITE, B);
  sites = { ...sites, 'https://legacy.example': true };
  assert.deepEqual(sitesFor(sites, A).sort(), [SITE, 'https://legacy.example'].sort());
  assert.deepEqual(sitesFor(sites, B).sort(), [OTHER, SITE, 'https://legacy.example'].sort());
  const left = forgetAccount(sites, B);
  assert.equal(left[OTHER], undefined, 'a site left without accounts goes');
  assert.deepEqual(siteAccounts(left, SITE), [A]);
  assert.equal(left['https://legacy.example'], true);
});

test('a site keeps at most 64 accounts', () => {
  let sites = {};
  for (let i = 0; i < 70; i++) sites = allow(sites, SITE, '0x' + i.toString(16).padStart(40, '0'));
  assert.equal(siteAccounts(sites, SITE).length, 64);
  assert.equal(isAllowed(sites, SITE, '0x' + (69).toString(16).padStart(40, '0')), true);
});
