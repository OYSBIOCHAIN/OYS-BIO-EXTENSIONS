// Pay (next wallet release): src/core/pay.js reads payment codes and links, checks them against the OysBioPay contract pinned
// per network, and builds the only contract call the Pay button makes (OysBioPay.pay). The shipped module has no address
// pinned yet ("Coming soon"); the tests below also load copies of it with two test addresses pinned, and a background bundled
// with those pins, so the paths that will be live once an address is pinned are covered now.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { decodeFunctionData, getAddress, keccak256, parseTransaction, stringToHex, toEventSelector, toFunctionSelector } from 'viem';
import { encodeQR } from 'qr';
import { decodeQR } from '../src/qr-decode.js';
import * as P from '../src/core/pay.js';
import { load, ui, L, chain, RPC, server } from './fake-chrome.mjs';

after(() => { server.close(); setTimeout(() => process.exit(), 50).unref(); });
const HERE = path.dirname(fileURLToPath(import.meta.url));
const read = (...p) => fs.readFileSync(path.join(HERE, '..', ...p), 'utf8');

// ---- copies of pay.js with test addresses pinned (and one with nothing pinned), imported from a temporary folder ----
const PIN_MAIN = getAddress('0x5fbdb2315678afecb367f032d93f642f64180aa3');
const PIN_TEST = getAddress('0xe7f1725e7734ce288f8367e1bb143e90bb3f0512');
const PINS_RE = /export const PAY_CONTRACTS = Object\.freeze\(\{[^}]*\}\);/;
const pinnedSource = (main, testnet) => {
  const s = read('src', 'core', 'pay.js');
  assert.match(s, PINS_RE, 'PAY_CONTRACTS stays one frozen literal in one place');
  return s.replace(PINS_RE, `export const PAY_CONTRACTS = Object.freeze({ 69797: ${main ? `'${main}'` : 'null'}, 69798: ${testnet ? `'${testnet}'` : 'null'} });`);
};
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'oys-wallet-pay-'));
async function copyOf(name, main, testnet) {
  const file = path.join(TMP, name);
  fs.writeFileSync(file, pinnedSource(main, testnet).replace(/from 'viem'/g, `from '${import.meta.resolve('viem')}'`));
  return import(pathToFileURL(file).href);
}
const Pin = await copyOf('pay-pinned.mjs', PIN_MAIN, PIN_TEST);
const Open = await copyOf('pay-none.mjs', null, null);

const WEI = 10n ** 18n;
const NETS = [{ id: 69797, key: 'mainnet', name: 'OysBio Mainnet' }, { id: 69798, key: 'testnet', name: 'OysBio Testnet' }];
const STD = P.productOf('oysbio.com/standard'), PREM = P.productOf('oysbio.com/premium'), TOPUP = P.productOf('oysbio.com/topup');
const REF = P.refOf('k7m2-9xqa');
const A = getAddress('0x70997970c51812dc3a010c7d01b50e0d17dc79c8'); // a mixed-case (checksummed) address
const B = getAddress('0x00000000000000000000000000000000000000b2');
const T = getAddress('0x00000000000000000000000000000000000000c3'); // a token
const payLink = (c, chain, ref, product, value) => `ethereum:${c}${chain ? `@${chain}` : ''}/pay?bytes32=${ref}&bytes32=${product}${value != null ? `&value=${value}` : ''}`;

// ---- the shipped module ----

test('the shipped module pins the deployed OysBioPay of each network and the pins cannot be changed at run time', () => {
  assert.ok(Object.isFrozen(P.PAY_CONTRACTS));
  assert.deepEqual(Object.keys(P.PAY_CONTRACTS).sort(), ['69797', '69798']);
  for (const id of [69797, 69798]) {
    const a = P.PAY_CONTRACTS[id];
    assert.ok(a === null || /^0x[0-9a-fA-F]{40}$/.test(a), 'null or one full address');
  }
  assert.equal(P.payContractOf(69797), '0x33127A76F6F5f213E0366599fFF35E394e618af7', 'Mainnet OysBioPay (block 840,479)');
  assert.equal(P.payContractOf(69798), '0xb18e35B6748aDcE7c29843793c1c05AFB0615F01', 'Testnet OysBioPay (block 945,952)');
  assert.equal(P.payContractOf(1), null, 'a network the wallet does not know has no pin');
  assert.equal(P.payContractOf('__proto__'), null);
  assert.equal(Pin.payContractOf(69797), PIN_MAIN);
  assert.equal(Pin.payContractOf('69798'), PIN_TEST);
  assert.equal(Open.payContractOf(69797), null);
  assert.equal(P.MAIL_STORAGE.to, '0x842f1b0b10b44e374d8a80dd9fac17542908794c', 'the Mainnet OysBio fee vault');
  assert.deepEqual([P.MAIL_STORAGE.chainId, P.MAIL_STORAGE.price, P.MAIL_STORAGE.mb, P.MAIL_STORAGE.days], [69797, '1000', 500, 365]);
  assert.deepEqual([P.PLANS.standard.price, P.PLANS.premium.price, P.PLANS.topup.price], ['25', '50', null]);
});

test('ref, product, selector and event match OysBioPay', () => {
  assert.equal(P.refOf('abcd'), '0xca3d4c616c7dc2f304946cdeb7b123fdbc44a0688db8607934fb84593c9afcae');
  assert.equal(P.refOf('k7m2-9xqa'), '0xeab08f945a21e4b9ba158c30d3357f180af86f04bd436166c0a3bb005c252691');
  assert.equal(P.refOf('OYS-2026-Standard'), '0x5da50141357b953c4931abaeb399c26826997d809fc936fa788f7663a0447c29', 'plain ASCII is lower-cased');
  assert.equal(P.refOf('a'.repeat(64)), '0x4eb469b760fae1d03c338cf4400e8896eff0669365a6118d67f2275a594d3212');
  assert.equal(P.refOf(' abcd '), keccak256(stringToHex('oysbio.com|abcd')));
  for (const bad of ['abc', 'a'.repeat(65), 'ab_cd', 'ab cd', 'ab\u212Acd' /* Kelvin sign */, 'аbcd' /* Cyrillic a */, 'ａbcd' /* fullwidth */, '', null]) {
    assert.equal(P.cleanCode(bad), null, String(bad));
    assert.throws(() => P.refOf(bad), /4 to 64 letters, numbers or dashes/);
  }
  assert.equal(STD, '0x' + Buffer.from('oysbio.com/standard').toString('hex').padEnd(64, '0'));
  assert.equal(P.planOfProduct(STD).key, 'standard');
  assert.equal(P.planOfProduct(PREM.toUpperCase().replace('0X', '0x')).key, 'premium');
  assert.equal(P.planOfProduct(TOPUP).key, 'topup');
  assert.equal(P.planOfProduct(P.productOf('oysbio.com/gold')), null);
  assert.throws(() => P.productOf('a'.repeat(33)), /Unknown product/);
  assert.equal(toFunctionSelector('function pay(bytes32 ref, bytes32 product)'), '0x91f8a6db');
  assert.equal(toFunctionSelector(P.PAY_ABI[0]), '0x91f8a6db');
  assert.equal(toEventSelector(P.PAID_EVENT), '0x3f10d8670cdb222fa12d2c70f9504a76f8ae375f2f3940b9c8da1e0908b4313d');
});

test('coin amounts of the Pay forms: above zero, at most 1,000,000,000, at most 18 decimals', () => {
  assert.deepEqual(P.coinAmount('25'), { wei: 25n * WEI });
  assert.deepEqual(P.coinAmount(' 0.5 '), { wei: WEI / 2n });
  assert.deepEqual(P.coinAmount('1000000000'), { wei: P.MAX_COIN_WEI });
  assert.match(P.coinAmount('1000000000.000000000000000001').error, /larger than a payment/);
  assert.match(P.coinAmount('1000000001').error, /larger than a payment/);
  for (const z of ['0', '0.0', '0.000000000000000000']) assert.match(P.coinAmount(z).error, /above zero/);
  for (const bad of ['', '-1', '1e3', '0x10', '1,5', '.5', '1.', '1.0000000000000000001', '12345678901']) assert.match(P.coinAmount(bad).error, /as a number/, bad);
  assert.equal(P.weiText(25n * WEI), '25');
  assert.equal(P.weiText(25n * WEI + WEI / 4n), '25.25');
  assert.equal(P.weiText(1n), '0.000000000000000001');
});

// ---- reading a code or a link ----

test('a code may be an address, an OysBio Name or one of three payment links, nothing else', () => {
  assert.deepEqual(P.readPayment(PIN_MAIN.toLowerCase()), { kind: 'address', to: PIN_MAIN });
  assert.deepEqual(P.readPayment(` ${A} `), { kind: 'address', to: A });
  const flipped = A.slice(0, 2) + A.slice(2).replace(/[a-f]/, (c) => c.toUpperCase());
  assert.throws(() => P.readPayment(flipped), /fails its checksum/);
  assert.throws(() => P.readPayment('0x' + '0'.repeat(40)), /zero address/);
  assert.deepEqual(P.readPayment('Arnold07'), { kind: 'name', name: 'arnold07' });
  for (const bad of ['abcd', 'abcdefghijk', '0xabc12']) assert.throws(() => P.readPayment(bad), /not an address, a wallet name/, bad);
  for (const bad of ['arn old07', 'аrnold07', 'ａrnold07', `ethereum:${A}?value=1\u200b`]) assert.throws(() => P.readPayment(bad), /other alphabets/, bad);
  for (const bad of ['https://oysbio.com/pay', 'bitcoin:bc1qxyz', 'javascript:alert(1)']) assert.throws(() => P.readPayment(bad), /another kind/, bad);
  assert.throws(() => P.readPayment('hello world!'), /other alphabets|not an address/);
  assert.throws(() => P.readPayment(''), /Nothing to read/);
  assert.throws(() => P.readPayment(42), /Nothing to read/);
  assert.throws(() => P.readPayment(`ethereum:${A}?value=` + '1'.repeat(600)), /too long/);
});

test('EIP-681 coin links: exact numbers only, never 0, never above the limit', () => {
  assert.deepEqual(P.readPayment(`ethereum:${A}`), { kind: 'coin', to: A, chainId: null, value: null });
  assert.deepEqual(P.readPayment(`ethereum:pay-${A}@69797`), { kind: 'coin', to: A, chainId: 69797, value: null });
  assert.deepEqual(P.readPayment(`ethereum:${A}@69798?value=2.5e18`), { kind: 'coin', to: A, chainId: 69798, value: 25n * WEI / 10n });
  assert.equal(P.readPayment(`ethereum:${A}?value=1000&gas=21000`).value, 1000n, 'gas is allowed and ignored');
  const no = [
    ['value=0', /asks for 0/], ['value=-1', /negative/], ['value=+1', /sign/], ['value=1.5', /fraction of the smallest unit/],
    ['value=1e28', /larger than a payment/], ['value=1e999', /too large/], ['value=1e99999', /not a plain number/], ['value=0x10', /not a plain number/],
    ['value=1&value=2', /twice/], ['value=1&foo=2', /carries "foo"/], ['value=', /missing its value/], ['value=1%30', /encoded or hidden/],
  ];
  for (const [q, re] of no) assert.throws(() => P.readPayment(`ethereum:${A}@69797?${q}`), re, q);
  for (const c of ['0', '01', 'abc', '1234567890123']) assert.throws(() => P.readPayment(`ethereum:${A}@${c}`), /network number/, c);
  assert.throws(() => P.readPayment('ethereum:arnold07?value=1'), /full 0x address/, 'names in links are not read');
  assert.throws(() => P.readPayment(`ethereum:${A}@69797/approve?address=${B}&uint256=1`), /call "approve".*never makes other contract calls/);
  assert.throws(() => P.readPayment(`ethereum:${A}@69797/setApprovalForAll?address=${B}&bool=true`), /never makes other contract calls/);
});

test('EIP-681 token links: a receiver and an amount, no coins to the token', () => {
  assert.deepEqual(P.readPayment(`ethereum:${T}@69797/transfer?address=${B}&uint256=1500000`), { kind: 'token', token: T, chainId: 69797, to: B, units: 1500000n });
  assert.equal(P.readPayment(`ethereum:${T}/transfer?address=${B}&uint256=2.5e6&value=0`).units, 2500000n);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=${B}&uint256=1&value=5`), /also sends coins/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=${B}`), /missing the receiver or the amount/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?uint256=1`), /missing the receiver or the amount/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=${B}&uint256=0`), /asks for 0/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=${B}&uint256=1e37`), /larger than a payment/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=0x${'0'.repeat(40)}&uint256=1`), /receiver in this link is the zero address/);
  assert.throws(() => P.readPayment(`ethereum:${T}/transfer?address=${B}&uint256=1&to=${A}`), /carries "to"/);
});

test('oysbio.com links: a network, a reference and a product; a top-up link may leave the amount out', () => {
  const r = P.readPayment(payLink(PIN_MAIN, 69797, REF, STD, '25e18'));
  assert.deepEqual(r, { kind: 'pay', contract: PIN_MAIN, chainId: 69797, ref: REF, product: STD, plan: 'standard', value: 25n * WEI });
  assert.deepEqual(P.readPayment(payLink(PIN_MAIN, 69797, REF, TOPUP)), { kind: 'pay', contract: PIN_MAIN, chainId: 69797, ref: REF, product: TOPUP, plan: 'topup', value: null });
  assert.equal(P.readPayment(payLink(PIN_MAIN, 69797, REF, STD)).value, null, 'checkPayment refuses a plan link without its price');
  assert.equal(P.readPayment(payLink(PIN_MAIN, 69797, REF, P.productOf('oysbio.com/gold'), '1')).plan, null);
  assert.throws(() => P.readPayment(payLink(PIN_MAIN, null, REF, STD, '25e18')), /does not say its network/);
  assert.throws(() => P.readPayment(`ethereum:${PIN_MAIN}@69797/pay?bytes32=${REF}&value=1`), /missing its reference or product/);
  assert.throws(() => P.readPayment(`ethereum:${PIN_MAIN}@69797/pay?bytes32=${REF}&bytes32=${STD}&bytes32=${STD}&value=1`), /missing its reference or product/);
  assert.throws(() => P.readPayment(payLink(PIN_MAIN, 69797, '0x' + '0'.repeat(64), TOPUP, '1')), /empty reference/);
  assert.throws(() => P.readPayment(payLink(PIN_MAIN, 69797, REF.slice(0, 64), TOPUP, '1')), /not 32 bytes/);
  assert.throws(() => P.readPayment(payLink(PIN_MAIN, 69797, REF, TOPUP, '0')), /asks for 0/);
  assert.throws(() => P.readPayment(payLink(PIN_MAIN, 69797, REF, TOPUP, '1e28')), /larger than a payment/);
});

// ---- (a) only the pinned contract, and nothing while nothing is pinned ----

test('while nothing is pinned, oysbio.com payments are not offered at all', () => {
  for (const [c, id, name] of [[PIN_MAIN, 69797, 'OysBio Mainnet'], [PIN_TEST, 69798, 'OysBio Testnet'], [B, 69797, 'OysBio Mainnet']]) {
    assert.throws(() => Open.checkPayment(Open.readPayment(payLink(c, id, REF, STD, '25e18')), NETS, id), new RegExp(`not open on ${name} yet`));
  }
  if (!P.payContractOf(69797)) assert.throws(() => P.checkPayment(P.readPayment(payLink(PIN_MAIN, 69797, REF, TOPUP)), NETS, 69797), /not open on OysBio Mainnet yet/);
  assert.throws(() => Open.payTxOf(69797, { to: PIN_MAIN, amount: '25', ref: REF, product: STD }), /not open on this network yet/);
  assert.throws(() => Open.checkPayment(Open.readPayment(`ethereum:${A}@1`), NETS, 69797), /network 1, which this wallet does not have/);
  assert.equal(Open.checkPayment(Open.readPayment(`ethereum:${A}?value=1`), NETS, 69798).network.key, 'testnet', 'a link without a network is for the one in use');
  assert.equal(Open.checkPayment(Open.readPayment('arnold07'), NETS, 69797).network.key, 'mainnet');
});

test('an oysbio.com link to any other contract gets the warning and is never called', () => {
  for (const [c, id] of [[B, 69797], [A, 69798], [PIN_TEST, 69797] /* the other network's pin */, [PIN_MAIN, 69798]]) {
    const p = Pin.readPayment(payLink(c, id, REF, STD, '25e18'));
    assert.throws(() => Pin.checkPayment(p, NETS, id), (e) => e.message === Pin.NOT_PINNED, `${c}@${id}`);
  }
  assert.match(Pin.NOT_PINNED, /^Warning: /);
  assert.match(Pin.NOT_PINNED, /not the oysbio\.com contract pinned in the wallet/);
  assert.match(Pin.NOT_PINNED, /nothing will be sent/);
  // the same form at the pinned address, checked against the plans
  assert.equal(Pin.checkPayment(Pin.readPayment(payLink(PIN_MAIN, 69797, REF, STD, '25e18')), NETS, 69798).network.key, 'mainnet', 'the link says its network');
  assert.equal(Pin.checkPayment(Pin.readPayment(payLink(PIN_TEST.toLowerCase(), 69798, REF, PREM, '50e18')), NETS, 69797).network.key, 'testnet');
  assert.throws(() => Pin.checkPayment(Pin.readPayment(payLink(PIN_MAIN, 69797, REF, P.productOf('oysbio.com/gold'), '1')), NETS, 69797), /product the wallet does not know/);
  assert.throws(() => Pin.checkPayment(Pin.readPayment(payLink(PIN_MAIN, 69797, REF, STD)), NETS, 69797), /missing the price of the Standard plan/);
  assert.throws(() => Pin.checkPayment(Pin.readPayment(payLink(PIN_MAIN, 69797, REF, STD, '24e18')), NETS, 69797), /Standard plan costs 25, but this link asks for 24/);
  assert.throws(() => Pin.checkPayment(Pin.readPayment(payLink(PIN_MAIN, 69797, REF, PREM, '25e18')), NETS, 69797), /Premium plan costs 50/);
  // plain coins or tokens to the pinned contract are not a payment the wallet makes from a code
  for (const link of [`ethereum:${PIN_MAIN}@69797?value=1`, PIN_MAIN, `ethereum:${T}@69797/transfer?address=${PIN_MAIN}&uint256=1`, `ethereum:${PIN_MAIN}@69797/transfer?address=${B}&uint256=1`]) {
    assert.throws(() => Pin.checkPayment(Pin.readPayment(link), NETS, 69797), /own top-up link/, link);
  }
  assert.equal(Pin.checkPayment(Pin.readPayment(`ethereum:${PIN_MAIN}@69798?value=1`), NETS, 69797).network.key, 'testnet', 'the Mainnet pin is a plain address on Testnet');
});

// ---- (b) a top-up without an amount: the wallet asks; never 0, never above the limit ----

test('a top-up link without an amount is read, and the payment needs an amount above zero within the limit', () => {
  const p = Pin.readPayment(payLink(PIN_MAIN, 69797, REF, TOPUP));
  assert.equal(p.value, null);
  assert.equal(Pin.checkPayment(p, NETS, 69797).network.key, 'mainnet');
  for (const [amount, re] of [['0', /above zero/], ['0.000', /above zero/], ['', /as a number/], ['-5', /as a number/], ['1000000001', /larger than a payment/], ['1000000000.000000000000000001', /larger than a payment/]]) {
    assert.throws(() => Pin.payTxOf(69797, { to: p.contract, amount, ref: p.ref, product: p.product }), re, `amount ${JSON.stringify(amount)}`);
  }
  const tx = Pin.payTxOf(69797, { to: p.contract, amount: '12.5', ref: p.ref, product: p.product });
  assert.equal(tx.value, 125n * WEI / 10n);
  assert.deepEqual(Pin.payTxOf(69797, { to: p.contract, amount: '1000000000', ref: p.ref, product: p.product }).value, P.MAX_COIN_WEI);
});

test('payTxOf builds only OysBioPay.pay at the pinned address, with the plan price', () => {
  const tx = Pin.payTxOf(69797, { to: PIN_MAIN.toLowerCase(), amount: '25', ref: REF, product: STD });
  assert.equal(tx.to, PIN_MAIN);
  assert.equal(tx.value, 25n * WEI);
  assert.equal(tx.data.slice(0, 10), '0x91f8a6db');
  const d = decodeFunctionData({ abi: P.PAY_ABI, data: tx.data });
  assert.equal(d.functionName, 'pay');
  assert.deepEqual(d.args, [REF, STD]);
  assert.equal(Pin.payTxOf(69798, { to: PIN_TEST, amount: '50', ref: REF.toUpperCase().replace('0X', '0x'), product: PREM }).data, tx.data.slice(0, 74) + PREM.slice(2), 'ref lower-cased');
  const no = [
    [69797, { to: B, amount: '25', ref: REF, product: STD }, /not the oysbio\.com payment contract/],
    [69798, { to: PIN_MAIN, amount: '25', ref: REF, product: STD }, /not the oysbio\.com payment contract/],
    [1, { to: PIN_MAIN, amount: '25', ref: REF, product: STD }, /not open on this network/],
    [69797, { to: PIN_MAIN, amount: '24', ref: REF, product: STD }, /Standard plan costs 25/],
    [69797, { to: PIN_MAIN, amount: '25', ref: '0x' + '0'.repeat(64), product: STD }, /reference is missing/],
    [69797, { to: PIN_MAIN, amount: '25', ref: REF.slice(0, 40), product: STD }, /reference is missing/],
    [69797, { to: PIN_MAIN, amount: '25', ref: REF, product: P.productOf('oysbio.com/gold') }, /Unknown oysbio\.com product/],
    [69797, { to: PIN_MAIN, amount: '25', ref: REF }, /Unknown oysbio\.com product/],
  ];
  for (const [id, args, re] of no) assert.throws(() => Pin.payTxOf(id, args), re, JSON.stringify(args));
});

// ---- Receive → Request an amount ----

test('payment requests round-trip through the reader; amounts are checked against the decimals', () => {
  const me = '0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc';
  const link = P.requestLink(me, 69797, 25n * WEI);
  assert.equal(link, `ethereum:${getAddress(me)}@69797?value=25000000000000000000`);
  assert.deepEqual(P.readPayment(link), { kind: 'coin', to: getAddress(me), chainId: 69797, value: 25n * WEI });
  assert.throws(() => P.requestLink(me, 69797, 0n), /above zero/);
  assert.throws(() => P.requestLink(me, 69797, P.MAX_COIN_WEI + 1n), /above zero/);
  assert.throws(() => P.requestLink(me, 0, 1n), /Unknown network/);
  const tl = P.requestTokenLink(T, 69798, me, 1500000n);
  assert.deepEqual(P.readPayment(tl), { kind: 'token', token: T, chainId: 69798, to: getAddress(me), units: 1500000n });
  assert.throws(() => P.requestTokenLink(T, 69798, me, 0n), /above zero/);
  assert.deepEqual(P.requestAmount('2.5'), { units: 25n * WEI / 10n });
  assert.deepEqual(P.requestAmount(' 2.5 ', 6, 'USDC'), { units: 2500000n });
  assert.deepEqual(P.requestAmount('1000000000'), { units: 10n ** 27n });
  assert.match(P.requestAmount('1.1234567', 6, 'USDC').error, /USDC has 6 decimals/);
  assert.match(P.requestAmount('1.5', 0, 'TKN').error, /no decimals/);
  for (const z of ['0', '0.000']) assert.match(P.requestAmount(z).error, /above zero/);
  assert.match(P.requestAmount('').error, /amount of OYS to request/);
  for (const bad of ['abc', '1e5', '-1', '0x10', '1,5']) assert.match(P.requestAmount(bad).error, /as a number/, bad);
  assert.match(P.requestAmount('1000000001').error, /more than a payment request/);
});

// ---- the scanner's decoder (qr by Paul Miller, bundled as dist/qr-decode.js) ----

test('the bundled decoder reads an EIP-681 payment request back from pixels', () => {
  const text = P.requestLink('0x9965507d1a55bcc2695c58ba16fb37d819b0a4dc', 69797, 25n * WEI);
  const bits = encodeQR(text, 'raw');
  const scale = 4, quiet = 4, n = bits.length, size = (n + quiet * 2) * scale;
  const data = new Uint8Array(size * size * 4).fill(255);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    if (!bits[y][x]) continue;
    for (let dy = 0; dy < scale; dy++) for (let dx = 0; dx < scale; dx++) {
      const i = (((y + quiet) * scale + dy) * size + (x + quiet) * scale + dx) * 4;
      data[i] = data[i + 1] = data[i + 2] = 0;
    }
  }
  const got = decodeQR({ width: size, height: size, data });
  assert.equal(got, text);
  assert.equal(P.readPayment(got).value, 25n * WEI);
  const pkg = JSON.parse(read('node_modules', 'qr', 'package.json'));
  assert.equal(pkg.version, '0.7.2');
  assert.equal(pkg.license, '(MIT OR Apache-2.0)');
  assert.deepEqual(Object.keys(pkg.dependencies || {}), [], 'no dependencies of its own');
});

// ---- the popup, the background, the build and the manifest ----

test('the popup offers Pay, scans in a tab, names the fee vault and never offers unpinned oysbio.com payments', () => {
  const s = read('src', 'popup.js');
  assert.match(s, /data-view="pay"/);
  assert.match(s, /popup\.html\?view=payScan/);
  assert.match(s, /const inTab = \[[^\]]*'payScan'[^\]]*\]\.includes\(tabView\)/);
  assert.match(s, /new URL\('\.\/qr-decode\.js', import\.meta\.url\)/, 'the decoder is a file of the extension, never a remote script');
  assert.ok(s.includes('the OysBio fee vault'));
  assert.ok(!s.includes('OysBio Mail account'));
  assert.ok(s.includes('arnold07') && !s.includes('arnold07'.replace('l', '')));
  assert.ok(s.includes('Coming soon'));
  assert.match(s, /if \(p\.value == null\) return \['payOys'/, 'a top-up link without an amount goes to the amount form');
  assert.match(s, /readPayment\(text\);\s*const \{ network \} = checkPayment\(p, st\.networks, st\.network\.id\)/, 'every code is checked before anything is shown');
  assert.match(s, /payContractOf\(st\.network\.id\)/);
  assert.ok((s.match(/coinAmount\(/g) || []).length >= 2, 'the Pay forms check the amount');
  assert.match(s, /req-clear/);
  assert.match(s, /requestTokenLink\(/);
  assert.ok(!/\bIDR\b/i.test(s.slice(s.indexOf('const QR_DECODER'), s.indexOf('const screens = {'))));
  const b = read('src', 'background.js');
  assert.match(b, /import \{ payTxOf \} from '\.\/core\/pay\.js';/);
  assert.match(b, /return payTxOf\(n\.id, \{ to, amount, ref: pay\.ref, product: pay\.product \}\);/);
  assert.match(read('build.mjs'), /entryPoints: \[path\.join\(SRC, 'qr-decode\.js'\)\]/);
  assert.match(read('src', 'qr-decode.js'), /^export \{ decodeQR \} from 'qr\/decode\.js';$/m);
  const m = JSON.parse(read('src', 'manifest.json'));
  const perms = [...(m.permissions || []), ...(m.optional_permissions || []), ...(m.host_permissions || [])].join(' ');
  assert.doesNotMatch(perms, /camera|videoCapture|<all_urls>|desktopCapture/);
  const pay = read('src', 'core', 'pay.js');
  assert.doesNotMatch(pay, /\bIDR\b|guarantee/i);
  assert.doesNotMatch(pay, /chrome\.[a-z]|fetch\(/, 'pure: no chrome.*, no network');
});

// audit T-3 (25 Dec 2026): a scanned oysbio.com link carries only the hash of a top-up code, so the review cannot show whose balance
// it fills. A code shown by somebody else (a page, a message) pays that person's balance; the review must say so whenever the payer
// did not type the code.
test('the review of an oysbio.com link without a typed code warns that the reference decides whose balance is paid', () => {
  const s = read('src', 'popup.js');
  const review = s.slice(s.indexOf('function payReview()'), s.indexOf('const paidWatch'));
  assert.ok(review.length > 100, 'payReview found');
  assert.match(review, /\$\{!mail && !p\.code \? html`<div class="note warn" data-test="pay-ref-note">The reference decides which oysbio\.com balance gets this payment/);
  assert.match(review, /Pay only a code that oysbio\.com showed you while signed in to your own account\./);
});

// ---- the background with test pins: the transaction that is signed ----

const pinPlugin = { name: 'pin-pay', setup(b) { b.onLoad({ filter: /[\\/]core[\\/]pay\.js$/ }, (a) => ({ contents: pinnedSource(PIN_MAIN, PIN_TEST), loader: 'js', resolveDir: path.dirname(a.path) })); } };
await load('background.js', 'bg-pay.mjs', [pinPlugin]);
await ui('create', { password: 'a-long-password-1' });
await L.set({ rpcOverrides: { mainnet: RPC, testnet: RPC } });
await ui('setNetwork', { key: 'mainnet' });
const me = (await ui('state')).accounts[0].address;

test('the background signs OysBioPay.pay at the pinned address and refuses every other call', async () => {
  const pay = { kind: 'oysbio', ref: REF, product: STD };
  const q = await ui('quote', { to: PIN_MAIN, amount: '25', pay, network: 'mainnet' });
  assert.equal(q.error, undefined, q.error);
  const before = chain.sent.length;
  const r = await ui('send', { from: me, to: PIN_MAIN, amount: '25', pay, network: 'mainnet' });
  assert.equal(r.error, undefined, r.error);
  assert.match(r.hash, /^0x[0-9a-f]{64}$/);
  assert.equal(chain.sent.length, before + 1);
  const tx = parseTransaction(chain.sent.at(-1));
  assert.equal(getAddress(tx.to), PIN_MAIN);
  assert.equal(tx.value, 25n * WEI);
  assert.equal(tx.chainId, 69797);
  assert.deepEqual(decodeFunctionData({ abi: P.PAY_ABI, data: tx.data }).args, [REF, STD]);

  const refused = [
    [{ to: PIN_MAIN, amount: '0', pay: { kind: 'oysbio', ref: REF, product: TOPUP } }, /above zero/],
    [{ to: PIN_MAIN, amount: '', pay: { kind: 'oysbio', ref: REF, product: TOPUP } }, /as a number/],
    [{ to: PIN_MAIN, amount: '1000000001', pay: { kind: 'oysbio', ref: REF, product: TOPUP } }, /larger than a payment/],
    [{ to: B, amount: '25', pay }, /not the oysbio\.com payment contract/],
    [{ to: PIN_TEST, amount: '25', pay }, /not the oysbio\.com payment contract/],
    [{ to: PIN_MAIN, amount: '24', pay }, /Standard plan costs 25/],
    [{ to: PIN_MAIN, amount: '25', pay: { kind: 'oysbio', ref: REF, product: P.productOf('oysbio.com/gold') } }, /Unknown oysbio\.com product/],
    [{ to: PIN_MAIN, amount: '25', pay, token: T }, /coin of the network/],
    [{ to: PIN_MAIN, amount: '25', pay: null }, /coin of the network/],
  ];
  for (const [args, re] of refused) {
    const e = await ui('send', { from: me, network: 'mainnet', ...args });
    assert.match(String(e.error), re, JSON.stringify(args));
  }
  assert.equal(chain.sent.length, before + 1, 'nothing else was signed');
  // a top-up with an amount typed in the wallet
  const t = await ui('send', { from: me, to: PIN_MAIN, amount: '7.25', pay: { kind: 'oysbio', ref: REF, product: TOPUP }, network: 'mainnet' });
  assert.equal(t.error, undefined, t.error);
  const tt = parseTransaction(chain.sent.at(-1));
  assert.equal(tt.value, 725n * WEI / 100n);
  assert.deepEqual(decodeFunctionData({ abi: P.PAY_ABI, data: tt.data }).args, [REF, TOPUP]);
});
