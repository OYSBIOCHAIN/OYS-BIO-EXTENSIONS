// One wallet (0.10.8): the account and its quantum vault shown and spent as one OYS balance on the same network
// (src/core/combined.js), the all-networks line, and the popup/background rules around them.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { combinedOys, planSend, maxSend } from '../src/core/combined.js';
import { combineAll } from '../src/core/all-networks.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => fs.readFileSync(path.join(HERE, '..', 'src', ...p), 'utf8');
const E = (n) => (10n ** 18n * BigInt(n)).toString();
const MAIN = 69797, TEST = 69798;
const FEE = (10n ** 15n).toString(); // 0.001 OYS
const ok = (chainId, n) => ({ state: 'ok', chainId, balance: E(n), fee: FEE });

test('combined: total = account + vault on the same network; the split keeps both parts', () => {
  const r = combinedOys({ chainId: MAIN, account: E(3), vault: { state: 'ok', chainId: MAIN, balance: E(2) } });
  assert.deepEqual(r, { total: E(5), account: E(3), vault: E(2), hasVault: true, unavailable: false });
  const none = combinedOys({ chainId: MAIN, account: E(3), vault: { state: 'none', chainId: MAIN } });
  assert.equal(none.total, E(3));
  assert.equal(none.hasVault, false);
});

test('combined: a vault that cannot be read is never in the total, and says so', () => {
  const r = combinedOys({ chainId: MAIN, account: E(3), vault: { state: 'unavailable', chainId: MAIN } });
  assert.equal(r.total, E(3), 'the account balance only, never a partial sum');
  assert.equal(r.vault, null);
  assert.equal(r.unavailable, true);
  assert.equal(combinedOys({ chainId: MAIN, account: null, vault: { state: 'ok', chainId: MAIN, balance: E(2) } }).total, null, 'no account balance, no total');
});

test('combined: Testnet and Mainnet are never mixed', () => {
  assert.throws(() => combinedOys({ chainId: MAIN, account: E(3), vault: { state: 'ok', chainId: TEST, balance: E(2) } }), /another network/);
  const p = planSend({ chainId: MAIN, amount: E(1), account: { balance: E(3), fee: FEE }, vault: ok(TEST, 5) });
  assert.match(p.error, /another network/);
  // the all view: a vault of another chain is not added to the coin line
  const net = { key: 'oysbio', name: 'OysBio Chain', symbol: 'OYS', oysbio: true, id: MAIN };
  const tnet = { key: 'testnet', name: 'OysBio Testnet', symbol: 'tOYS', oysbio: true, testnet: true, id: TEST };
  const r = combineAll([
    { net, pf: { balance: E(3), tokens: [] }, vault: { state: 'ok', chainId: TEST, balance: E(7) } },
    { net: tnet, pf: { balance: E(1), tokens: [] }, vault: { state: 'ok', chainId: TEST, balance: E(2) } },
  ], {});
  const line = (k) => r.rows.find((x) => x.net === k && !x.asset);
  assert.equal(line('oysbio').balance, E(3), 'the testnet vault is not added to Mainnet');
  assert.equal(line('oysbio').vault, undefined);
  assert.equal(line('testnet').balance, E(3), 'the testnet vault is added to its own line');
  assert.equal(line('testnet').vault, E(2));
});

test('combined: all networks marks a vault that could not be read', () => {
  const net = { key: 'oysbio', name: 'OysBio Chain', symbol: 'OYS', oysbio: true, id: MAIN };
  const r = combineAll([{ net, pf: { balance: E(3), tokens: [] }, vault: { state: 'unavailable', chainId: MAIN } }], {});
  assert.equal(r.rows[0].balance, E(3));
  assert.equal(r.rows[0].vaultUnavailable, true);
});

test('plan: account only when the account covers the amount and its fee', () => {
  const p = planSend({ chainId: MAIN, amount: E(2), account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.deepEqual(p, { fromAccount: E(2), fromVault: '0', fee: FEE });
});

test('plan: split, the account first (keeping both fees), the vault for the rest', () => {
  const p = planSend({ chainId: MAIN, amount: E(5), account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  const spare = BigInt(E(3)) - 2n * BigInt(FEE);
  assert.equal(p.fromAccount, String(spare));
  assert.equal(BigInt(p.fromAccount) + BigInt(p.fromVault), BigInt(E(5)));
  assert.equal(p.fee, String(2n * BigInt(FEE)));
  // more than both hold
  assert.match(planSend({ chainId: MAIN, amount: E(9), account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error, /Not enough/);
});

test('plan: vault only (the advanced choice, or an account with only the fee)', () => {
  const p = planSend({ chainId: MAIN, amount: E(2), mode: 'vault', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.deepEqual(p, { fromAccount: '0', fromVault: E(2), fee: FEE });
  const tiny = planSend({ chainId: MAIN, amount: E(2), account: { balance: FEE, fee: FEE }, vault: ok(MAIN, 5) });
  assert.equal(tiny.fromAccount, '0');
  assert.equal(tiny.fromVault, E(2));
  assert.match(planSend({ chainId: MAIN, amount: E(6), mode: 'vault', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error, /holds 5 OYS/);
  assert.match(planSend({ chainId: MAIN, amount: E(1), mode: 'vault', account: { balance: '0', fee: FEE }, vault: ok(MAIN, 5) }).error, /pays the vault's fee/);
  assert.match(planSend({ chainId: MAIN, amount: E(4), mode: 'account', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error, /Not enough OYS in the account/);
});

test('plan: a vault that cannot be read: the account alone, or a refusal with a clear note', () => {
  const v = { state: 'unavailable', chainId: MAIN, fee: FEE };
  assert.deepEqual(planSend({ chainId: MAIN, amount: E(1), account: { balance: E(3), fee: FEE }, vault: v }), { fromAccount: E(1), fromVault: '0', fee: FEE });
  const no = planSend({ chainId: MAIN, amount: E(5), account: { balance: E(3), fee: FEE }, vault: v });
  assert.match(no.error, /cannot be read now/);
  assert.match(no.error, /at most 2\.999 OYS/);
  assert.match(planSend({ chainId: MAIN, amount: E(1), mode: 'vault', account: { balance: E(3), fee: FEE }, vault: v }).error, /cannot be read now.*Nothing was sent/);
  assert.match(planSend({ chainId: MAIN, amount: E(1), mode: 'vault', account: { balance: E(3), fee: FEE }, vault: { state: 'blocked', chainId: MAIN, balance: E(5), why: 'A transfer is waiting.' } }).error, /A transfer is waiting/);
});

test('one wallet: the vault part is sent first and stops the account part when it fails', () => {
  const bg = read('background.js');
  const body = bg.slice(bg.indexOf('async sendTotal('), bg.indexOf('async portfolio()'));
  const v = body.indexOf('uiActions.quantumSend(');
  const a = body.indexOf('sendFrom(account');
  assert.ok(v > 0 && a > v, 'the vault part before the account part');
  assert.match(body.slice(v, a), /if \(!vaultPart\.success\) return \{ vault: vaultPart, account: null, stopped: true \}/);
  assert.match(body, /fromAccount \+ fromVault !== parseEther/, 'the parts must add up to the reviewed amount');
  // the vault part goes through the vault's own review (journal, lookup, refusing): quantumQuote, then quantumSend
  const plan = bg.slice(bg.indexOf('async function totalPlan('), bg.indexOf('let ownVaults'));
  assert.match(plan, /uiActions\.quantumQuote\(/);
  assert.match(plan, /QUANTUM_NETWORKS\[n\.key\]/);
  assert.match(plan, /Only OYS is sent from the combined balance/);
  assert.doesNotMatch(plan + body, /quantumDeposit|deposit\(/i, 'nothing moves into the vault by itself');
});

test('one wallet: the popup shows the total with the OYS logo, the split on a tap, and sends through sendTotal', () => {
  const p = read('popup.js');
  assert.match(p, /data-act="tot-split"/);
  assert.match(p, /<img class="bal-coin" src="icons\/coin\.svg" alt="">/);
  assert.match(p, /vault balance unavailable/);
  assert.match(p, /Quantum vault \$\{esc\(units\(t\.vault/);
  assert.match(p, /call\('quoteTotal'/);
  assert.match(p, /call\('sendTotal'/);
  assert.match(p, /!same\(v\.to, withVault\(\)\.vaultAddress\)/, 'a payment into the vault stays a plain transfer from the account');
  assert.match(read('background.js'), /This is your quantum vault: add to it with a plain Send/);
  assert.match(p, /\['auto', 'Auto'\], \['account', 'Account'\], \['vault', 'Quantum vault'\]/);
  assert.match(p, /from Quantum vault/);
  assert.match(p, /amount: toAmount\(coinShown\(\), 18\)/, 'the money value follows the total');
  assert.ok(fs.existsSync(path.join(HERE, '..', 'src', 'icons', 'coin.svg')), 'the local OYS coin picture');
  assert.doesNotMatch(p.slice(p.indexOf('function splitHtml'), p.indexOf('let px = null')), /https?:\/\//, 'no remote picture');
});

// Max chip of Send OYS (0.10.8 finish): aware of the combined total, and always an amount planSend accepts
test('max: Auto = account + vault minus the fees of both transactions', () => {
  const r = maxSend({ chainId: MAIN, account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.equal(r.max, String(BigInt(E(8)) - 2n * BigInt(FEE)));
  assert.equal(r.fromVault, E(5));
  assert.equal(r.fee, String(2n * BigInt(FEE)));
  const p = planSend({ chainId: MAIN, amount: r.max, account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.ok(!p.error, p.error);
  assert.equal(BigInt(p.fromAccount) + BigInt(p.fromVault), BigInt(r.max));
  // one wei more is refused
  assert.match(planSend({ chainId: MAIN, amount: String(BigInt(r.max) + 1n), account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error, /Not enough/);
});

test('max: Account and Quantum vault give that source only', () => {
  const acc = maxSend({ chainId: MAIN, mode: 'account', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.deepEqual(acc, { max: String(BigInt(E(3)) - BigInt(FEE)), fromAccount: String(BigInt(E(3)) - BigInt(FEE)), fromVault: '0', fee: FEE });
  assert.ok(!planSend({ chainId: MAIN, amount: acc.max, mode: 'account', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error);
  const vlt = maxSend({ chainId: MAIN, mode: 'vault', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
  assert.deepEqual(vlt, { max: E(5), fromAccount: '0', fromVault: E(5), fee: FEE });
  assert.ok(!planSend({ chainId: MAIN, amount: vlt.max, mode: 'vault', account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) }).error);
  assert.match(maxSend({ chainId: MAIN, mode: 'vault', account: { balance: '0', fee: FEE }, vault: ok(MAIN, 5) }).error, /pays the vault's fee/);
  assert.match(maxSend({ chainId: MAIN, mode: 'vault', account: { balance: E(3), fee: FEE }, vault: { state: 'unavailable', chainId: MAIN } }).error, /cannot be read now/);
  assert.match(maxSend({ chainId: MAIN, mode: 'account', account: { balance: FEE, fee: FEE }, vault: ok(MAIN, 5) }).error, /network fee/);
});

test('max: Auto without a usable vault is the account alone; an account with only the fees gives the vault', () => {
  const none = maxSend({ chainId: MAIN, account: { balance: E(3), fee: FEE }, vault: { state: 'unavailable', chainId: MAIN, fee: FEE } });
  assert.equal(none.max, String(BigInt(E(3)) - BigInt(FEE)));
  assert.equal(none.fromVault, '0');
  // the account holds exactly the vault's fee: Max = the whole vault, and the plan takes it from the vault alone
  const tiny = maxSend({ chainId: MAIN, account: { balance: FEE, fee: FEE }, vault: ok(MAIN, 5) });
  assert.equal(tiny.max, E(5));
  const p = planSend({ chainId: MAIN, amount: tiny.max, account: { balance: FEE, fee: FEE }, vault: ok(MAIN, 5) });
  assert.deepEqual(p, { fromAccount: '0', fromVault: E(5), fee: FEE });
  // a vault smaller than its own fee does not lower Max below the account alone
  const small = maxSend({ chainId: MAIN, account: { balance: E(3), fee: FEE }, vault: { state: 'ok', chainId: MAIN, balance: '1', fee: FEE } });
  assert.equal(small.max, String(BigInt(E(3)) - BigInt(FEE)));
  assert.match(maxSend({ chainId: MAIN, account: { balance: '0', fee: FEE }, vault: ok(MAIN, 5) }).error, /network fee/);
  assert.match(maxSend({ chainId: MAIN, account: { balance: E(3), fee: FEE }, vault: ok(TEST, 5) }).error, /another network/);
});

test('max: with fees counted twice (as the background does), the review at the real fees still accepts Max', () => {
  for (const mode of ['auto', 'account', 'vault']) {
    const r = maxSend({ chainId: MAIN, mode, account: { balance: E(3), fee: String(2n * BigInt(FEE)) }, vault: { ...ok(MAIN, 5), fee: String(2n * BigInt(FEE)) } });
    const p = planSend({ chainId: MAIN, mode, amount: r.max, account: { balance: E(3), fee: FEE }, vault: ok(MAIN, 5) });
    assert.ok(!p.error, `${mode}: ${p.error}`);
  }
});

test('max: the popup asks the background for the combined Max with the chosen source', () => {
  const p = read('popup.js');
  assert.match(p, /call\('spendableTotal', \{ to: v\.to, mode: src \}\)/);
  const bg = read('background.js');
  const body = bg.slice(bg.indexOf('async spendableTotal('), bg.indexOf('async quote(args)'));
  assert.match(body, /maxSend\(/);
  assert.match(body, /quantumBalanceOf\(n, s, index/);
  // 0.10.15: plus the extra gas of a hybrid transaction when the account has hybrid signatures (0 otherwise)
  assert.match(body, /\(qGasShown\(Q_MIN_GAS_COIN\) \+ \(await pqExtraFor\(n, address\)\)\) \* price \* 2n/);
});

// Review QR7 remainder (0.10.8 finish): swap and bridge receivers are checked against the user's own quantum vaults
test('QR7: the receiver of a router swap is found in the call data, for every swap function', async () => {
  const { encodeFunctionData } = await import('viem');
  const { swapRecipient, SWAP_TO_ABI } = await import('../src/core/own-vault.js');
  const V = '0x93822D735943D978b968A932A305589E7Ef4Ca12';
  const path = ['0x0000000000000000000000000000000000000001', '0x0000000000000000000000000000000000000002'];
  for (const f of SWAP_TO_ABI) {
    const args = f.inputs.map((i) => (i.type === 'uint256' ? 1n : i.type === 'address[]' ? path : V));
    assert.equal(swapRecipient(encodeFunctionData({ abi: [f], functionName: f.name, args })).toLowerCase(), V.toLowerCase(), f.name);
  }
  assert.equal(swapRecipient('0xa9059cbb' + '00'.repeat(64)), null, 'a token transfer is not a swap');
  assert.equal(swapRecipient('0x'), null);
  assert.equal(swapRecipient(undefined), null);
});

test('QR7: site transactions, bridges and sends use the one cached own-vault list', () => {
  const bg = read('background.js');
  const inTx = bg.slice(bg.indexOf('async function ownVaultInTx('), bg.indexOf('async function ownVaultBridgeProblem('));
  assert.match(inTx, /swapRecipient\(tx\.data\)/);
  assert.match(inTx, /ownVaultElsewhere\(n, a\)/);
  const bridge = bg.slice(bg.indexOf('async function ownVaultBridgeProblem('), bg.indexOf('const quantumKey'));
  assert.match(bridge, /ownVaultElsewhere\(/, 'the bridge check reuses ownVaultElsewhere (ownVaultMap cache)');
  assert.match(bridge, /dest\.chainId/, 'compared by the chain id of the destination');
  const prep = bg.slice(bg.indexOf('async bridgePrepare(args)'), bg.indexOf('async bridgeConfirm('));
  const chk = prep.indexOf('ownVaultBridgeProblem(recipient');
  assert.ok(chk > 0 && chk < prep.indexOf('await bridgePrepare('), 'checked before any quote is asked for');
  // the wallet's own swap pays only the account itself
  assert.match(fs.readFileSync(path.join(HERE, '..', 'src', 'core', 'dex.js'), 'utf8'), /swapCall\(\{ from: q\.from, to: q\.to, exactOut: false, amountIn, minOut, path, recipient: me, deadline \}\)/);
});

// 0.10.11 (owner, 23 Dec): one place for the vault. The home screen shows one balance (the total) and no separate
// Quantum vault tab; the vault opens from Settings, so anyone with OYS in a vault can still withdraw.
test('home footer has no quantum vault entry; Settings still opens the vault', () => {
  const p = read('popup.js');
  const homeAt = p.indexOf('  home: () => {');
  const home = p.slice(homeAt, p.indexOf('  receive: () => {', homeAt));
  const foot = home.slice(home.indexOf('<nav class="foot">'), home.indexOf('</nav>', home.indexOf('<nav class="foot">')));
  assert.ok(foot.length > 0, 'the home footer is found');
  assert.match(foot, /data-view="accounts"/);
  assert.match(foot, /data-view="settings"/);
  assert.doesNotMatch(foot, /quantum/i, 'no vault tab in the home footer');
  assert.doesNotMatch(home, /data-view="quantum"/, 'no other way into the vault from the home screen');
  assert.match(p, /<button class="nav-row" data-act="go" data-view="quantum" type="button">[^\n]*<b>Quantum vault<\/b>/, 'the Settings row');
  assert.match(p, /\n  quantum: \(\) => \{/, 'the vault screen itself stays');
});
