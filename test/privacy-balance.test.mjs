// OYS-101 (wallet 0.10.10): the key request of the privacy pools (typed data PrivateBalance) is signed only for
// https://app.oys.bio, only with the exact fields for the pinned entrypoint, and only as the wallet's own object.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAddress, stringToHex, hashTypedData } from 'viem';
import { privateTyped, historyTextRequest, balanceTyped, PRIVATE_ORIGIN } from '../src/core/private-guard.js';
import { PINS } from '../src/core/pins.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ENTRY = PINS[69798].privacy.entrypoint;
// the request exactly as the page builds it (explorer/web/src/lib/privacy-core.js keyRequest)
const pageRequest = (chainId = 69798, entrypoint = ENTRY, message = {}) => ({
  domain: { name: 'OysBio Private Transactions', version: '1', chainId: Number(chainId) },
  types: { PrivateBalance: [{ name: 'action', type: 'string' }, { name: 'entrypoint', type: 'address' }, { name: 'warning', type: 'string' }] },
  primaryType: 'PrivateBalance',
  message: {
    action: 'Unlock my private balance',
    entrypoint: getAddress(entrypoint),
    warning: 'Sign this only on the official OysBio explorer. Whoever holds this signature can spend your private balance.',
    ...message,
  },
});
const hashOf = (t) => { const { EIP712Domain, ...types } = t.types; return hashTypedData({ domain: t.domain, types, primaryType: t.primaryType, message: t.message }); };

test('OYS-101: the app gets the exact key request signed, as the wallet\'s own object for any account', () => {
  const v = privateTyped(pageRequest(), PRIVATE_ORIGIN);
  assert.equal(v.refuse, undefined);
  assert.equal(v.kind, 'balance');
  assert.equal(v.anyone, true);
  assert.equal(hashOf(v.typed), hashOf(pageRequest()));
  assert.deepEqual(v.typed, balanceTyped(69798));
  // with the EIP712Domain the page may add itself: the same hash, so the same request
  const withDomain = pageRequest();
  withDomain.types = { EIP712Domain: [{ name: 'name', type: 'string' }, { name: 'version', type: 'string' }, { name: 'chainId', type: 'uint256' }], ...withDomain.types };
  assert.equal(privateTyped(withDomain, PRIVATE_ORIGIN).kind, 'balance');
});

test('OYS-101: every other site is refused, whatever it sends', () => {
  for (const origin of ['https://explorer-testnet.oys.bio', 'https://explorer.oys.bio', 'https://app.oys.bio.evil.example', 'http://app.oys.bio', 'https://evil.example', '']) {
    const v = privateTyped(pageRequest(), origin);
    assert.match(v.refuse, /^Only https:\/\/app\.oys\.bio may ask/, origin);
  }
  // the same sentence under another type or domain is refused too
  const other = { domain: { name: 'Something', version: '1', chainId: 69798 }, types: { Hello: [{ name: 'text', type: 'string' }] }, primaryType: 'Hello', message: { text: 'Unlock  my PRIVATE balance' } };
  assert.match(privateTyped(other, 'https://evil.example').refuse, /^Only /);
});

test('OYS-101: variants from the app are refused: other entrypoint, network, sentence, version or a contract in the domain', () => {
  const variants = [
    pageRequest(69798, '0x' + '11'.repeat(20)),
    pageRequest(69797),
    pageRequest(11155111),
    pageRequest(69798, ENTRY, { action: 'Unlock my private balance now' }),
    pageRequest(69798, ENTRY, { warning: 'Sign this anywhere.' }),
    { ...pageRequest(), domain: { ...pageRequest().domain, version: '2' } },
    { ...pageRequest(), domain: { ...pageRequest().domain, verifyingContract: getAddress(ENTRY) } },
    { ...pageRequest(), types: { PrivateBalance: [{ name: 'action', type: 'string' }, { name: 'entrypoint', type: 'address' }, { name: 'warning', type: 'string' }, { name: 'extra', type: 'uint256' }] }, message: { ...pageRequest().message, extra: 1 } },
    { ...pageRequest(), primaryType: 'PrivateBalanceX', types: { PrivateBalanceX: pageRequest().types.PrivateBalance } },
  ];
  for (const t of variants) {
    const v = privateTyped(t, PRIVATE_ORIGIN);
    assert.ok(v && v.refuse, JSON.stringify(t.message));
    assert.match(v.refuse, /Nothing was signed\.$/);
  }
});

test('OYS-101: the sentence as a text to sign is refused for every site, the app included', () => {
  const text = stringToHex('Unlock my private balance\nSign this only on the official OysBio explorer. Whoever holds this signature can spend your private balance.');
  assert.match(historyTextRequest(text, 'https://evil.example').refuse, /^Only https:\/\/app\.oys\.bio may ask/);
  assert.match(historyTextRequest(text, PRIVATE_ORIGIN).refuse, /^This is not the request/);
  assert.equal(historyTextRequest(stringToHex('Hello world'), 'https://evil.example'), null);
});

test('OYS-101: the wallet knows the request word for word as the page builds it (full project)', (t) => {
  const page = path.join(here, '..', '..', 'explorer', 'web', 'src', 'lib', 'privacy-core.js');
  if (!fs.existsSync(page)) return t.skip('the explorer is not next to the wallet (public clone)');
  const src = fs.readFileSync(page, 'utf8');
  const own = balanceTyped(69798);
  assert.ok(src.includes(`name: '${own.domain.name}', version: '${own.domain.version}'`));
  assert.ok(src.includes(`action: '${own.message.action}'`));
  assert.ok(src.includes(`warning: '${own.message.warning}'`));
  assert.ok(src.includes("PrivateBalance: [{ name: 'action', type: 'string' }, { name: 'entrypoint', type: 'address' }, { name: 'warning', type: 'string' }]"));
});

test('OYS-101: the background lets any account sign the request and asks with the account the page names', () => {
  const bg = fs.readFileSync(path.join(here, '..', 'src', 'background.js'), 'utf8');
  assert.match(bg, /if \(v && !v\.anyone && v\.from !== address\.toLowerCase\(\)\) throw/);
  assert.match(bg, /who: v && !v\.anyone \? v\.from : signer/);
});
