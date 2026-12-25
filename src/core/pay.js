// Pay (next wallet release): what the Pay button may pay, and the only payment codes and links the wallet reads.
// Pure: no chrome.*, no network. The popup uses it for the Pay screens, the scanner and "Request an amount"; the background
// checks every call of OysBioPay with payTxOf before it builds the transaction, so no screen can make it call anything else.
//
// What a scanned code or a pasted link may be, and nothing else:
//   - a plain 0x address (a mixed-case one must carry a valid EIP-55 checksum);
//   - an OysBio Name such as arnold07 (5 to 10 of a-z and 0-9, plain ASCII), resolved later the way Send resolves it;
//   - EIP-681 coin payment:    ethereum:<address>[@<chainId>][?value=<wei>]
//   - EIP-681 token transfer:  ethereum:<token>[@<chainId>]/transfer?address=<to>&uint256=<smallest units>
//   - the oysbio.com payment:  ethereum:<OysBioPay>@<chainId>/pay?bytes32=<ref>&bytes32=<product>&value=<wei>
//     (value may be left out of a top-up link: the wallet asks for the amount; the contract must be the one pinned below)
// Any other function, scheme, chain or number is refused with a plain message. A link never makes a blind contract call.
import { encodeFunctionData, getAddress, keccak256, stringToHex } from 'viem';

// ---------------------------------------------------------------- pinned addresses (one place, no other source)

/** OysBioPay, the oysbio.com payment contract, per chain id (null: not deployed there, "Coming soon"). Mainnet: block 840,479,
 *  tx 0x26cda298527d785b4ecdbdf4eb0fee9af38ec34184add8567288f7b05fa60c41; Testnet: block 945,952, tx 0x48755fa9…3d23. Both verified
 *  (exact) on the explorer; owner 0x34F8b465F2008aDF9E691336F681D872de18aA95 (25 December 2026). */
export const PAY_CONTRACTS = Object.freeze({ 69797: '0x33127A76F6F5f213E0366599fFF35E394e618af7', 69798: '0xb18e35B6748aDcE7c29843793c1c05AFB0615F01' });
/** The pinned OysBioPay address of a chain, checksummed, or null. */
export function payContractOf(chainId) {
  const a = Object.prototype.hasOwnProperty.call(PAY_CONTRACTS, String(chainId)) ? PAY_CONTRACTS[chainId] : null;
  return typeof a === 'string' && /^0x[0-9a-fA-F]{40}$/.test(a) ? getAddress(a) : null;
}

export const PAY_ABI = [
  { type: 'function', name: 'pay', stateMutability: 'payable', inputs: [{ name: 'ref', type: 'bytes32' }, { name: 'product', type: 'bytes32' }], outputs: [] },
];
export const PAID_EVENT = {
  type: 'event', name: 'Paid',
  inputs: [{ name: 'payer', type: 'address', indexed: true }, { name: 'ref', type: 'bytes32', indexed: true }, { name: 'product', type: 'bytes32', indexed: true }, { name: 'amount', type: 'uint256', indexed: false }],
};

export const SITE = 'oysbio.com';
/** The plans of oysbio.com. Prices in the coin of the network (OYS on Mainnet), for one month. */
export const PLANS = Object.freeze({
  standard: Object.freeze({ key: 'standard', label: 'Standard', product: 'oysbio.com/standard', price: '25', months: 1 }),
  premium: Object.freeze({ key: 'premium', label: 'Premium', product: 'oysbio.com/premium', price: '50', months: 1 }),
  topup: Object.freeze({ key: 'topup', label: 'Top-up', product: 'oysbio.com/topup', price: null, months: 0 }),
});
export const PLAN_KEYS = ['standard', 'premium', 'topup'];

/** OysBio Mail attachment storage: a plain transfer from the mailbox account to the OysBio fee vault, on Mainnet only. */
export const MAIL_STORAGE = Object.freeze({
  chainId: 69797,
  network: 'mainnet',
  to: '0x842f1b0b10b44e374d8a80dd9fac17542908794c',
  price: '1000',
  mb: 500,
  days: 365,
  confirmations: 3,
  site: 'https://email.oys.bio',
});

const WEI = 10n ** 18n;
/** The most a coin payment from a link or a Pay form may be: 1,000,000,000 coins. */
export const MAX_COIN_WEI = 10n ** 27n;
/** The most a token transfer from a link may be, in the token's smallest units. */
export const MAX_TOKEN_UNITS = 10n ** 36n;
const MAX_UINT256 = (1n << 256n) - 1n;
/** Longer than this is not a payment code. */
export const MAX_TEXT = 512;

// ---------------------------------------------------------------- oysbio.com: code, ref, product

export const CODE_RE = /^[a-z0-9-]{4,64}$/;
/** The top-up code as oysbio.com hashes it (lower case), or null. Only plain ASCII is lower-cased: a look-alike letter stays wrong. */
export function cleanCode(text) {
  const t = String(text ?? '').trim();
  if (/[^\x21-\x7e]/.test(t)) return null;
  const c = t.toLowerCase();
  return CODE_RE.test(c) ? c : null;
}
/** ref = keccak256(utf8("oysbio.com|" + code)), the same as OysBioPay.refOf(code). */
export function refOf(code) {
  const c = cleanCode(code);
  if (!c) throw new Error('Enter the top-up code oysbio.com shows you: 4 to 64 letters, numbers or dashes.');
  return keccak256(stringToHex(`${SITE}|${c}`));
}
/** product = the label as bytes32, ASCII, right-padded with zero bytes. */
export function productOf(label) {
  const s = String(label ?? '');
  if (!/^[\x21-\x7e]{1,32}$/.test(s)) throw new Error('Unknown product.');
  return stringToHex(s, { size: 32 });
}
const PRODUCTS = new Map(PLAN_KEYS.map((k) => [productOf(PLANS[k].product), PLANS[k]]));
/** The plan whose bytes32 product this is, or null. */
export function planOfProduct(product) {
  return PRODUCTS.get(String(product || '').toLowerCase()) || null;
}

// ---------------------------------------------------------------- amounts

/** A coin amount typed in a Pay form ("25", "0.5") as wei, or an Error message. */
export function coinAmount(text, symbol = 'OYS') {
  const t = String(text ?? '').trim();
  if (!/^\d{1,10}(\.\d{1,18})?$/.test(t)) return { error: `Enter the amount in ${symbol} as a number, for example 10 or 2.5 (at most 18 decimals).` };
  const [i, f = ''] = t.split('.');
  const wei = BigInt(i) * WEI + BigInt(f.padEnd(18, '0'));
  if (wei <= 0n) return { error: 'Enter an amount above zero.' };
  if (wei > MAX_COIN_WEI) return { error: 'That amount is larger than a payment can be.' };
  return { wei };
}
/** wei as a plain decimal string of coins ("25", "0.5"), with no rounding. */
export function weiText(wei) {
  const w = BigInt(wei);
  const i = w / WEI, f = (w % WEI).toString().padStart(18, '0').replace(/0+$/, '');
  return f ? `${i}.${f}` : `${i}`;
}

// an EIP-681 number: digits, an optional fraction and an optional exponent ("2.014e18"); no sign, no hex, no fraction of
// the smallest unit. The length is bounded before any BigInt is made, so "1e99999" costs nothing.
function linkNumber(raw, what) {
  if (/^[-+]/.test(raw)) throw new Error(`A payment link cannot carry a sign in the ${what}${raw.startsWith('-') ? ' (a negative amount)' : ''}. Nothing was read.`);
  const m = /^(\d{1,80})(?:\.(\d{1,80}))?(?:[eE](\d{1,3}))?$/.exec(raw);
  if (!m) throw new Error(`The ${what} in this link is not a plain number. Nothing was read.`);
  const [, i, f = '', e = '0'] = m;
  const exp = Number(e);
  if (f.length > exp) throw new Error(`The ${what} in this link has a fraction of the smallest unit (more decimals than the coin has). Nothing was read.`);
  const digits = (i + f).replace(/^0+/, '');
  if (digits.length + exp - f.length > 78) throw new Error(`The ${what} in this link is too large to be a payment. Nothing was read.`);
  const n = BigInt(i + f || '0') * 10n ** BigInt(exp - f.length);
  if (n > MAX_UINT256) throw new Error(`The ${what} in this link is too large to be a payment. Nothing was read.`);
  return n;
}

// a 0x address from a code: a mixed-case one must carry a valid EIP-55 checksum (a typo or an edited code fails here)
function linkAddress(raw, what) {
  if (!/^0x[0-9a-fA-F]{40}$/.test(raw)) throw new Error(`The ${what} in this link is not a full 0x address. Nothing was read.`);
  const body = raw.slice(2);
  if (body !== body.toLowerCase() && body !== body.toUpperCase() && getAddress(raw) !== raw) throw new Error(`The ${what} in this link fails its checksum: a character was changed. Nothing was read.`);
  if (/^0x0{40}$/.test(raw)) throw new Error(`The ${what} in this link is the zero address. Nothing was read.`);
  return getAddress(raw);
}

// ---------------------------------------------------------------- reading a code or a link

const NOT_ASCII = 'This code has spaces or characters from other alphabets, which a payment link or a wallet name never has. It may imitate a real one. Nothing was read.';
/**
 * Reads what a QR code or a pasted text holds. Returns one of
 *   { kind: 'address', to }
 *   { kind: 'name', name }
 *   { kind: 'coin', to, chainId|null, value: bigint|null }
 *   { kind: 'token', token, chainId|null, to, units: bigint }
 *   { kind: 'pay', contract, chainId, ref, product, plan: 'standard'|'premium'|'topup'|null, value: bigint|null (a top-up link may leave it out) }
 * or throws an Error whose message says, in plain words, why nothing was read.
 */
export function readPayment(input) {
  if (typeof input !== 'string') throw new Error('Nothing to read. Scan a code or paste a payment link.');
  const text = input.trim();
  if (!text) throw new Error('Nothing to read. Scan a code or paste a payment link.');
  if (text.length > MAX_TEXT) throw new Error('This code is too long to be a payment. Nothing was read.');
  if (/[^\x21-\x7e]/.test(text)) throw new Error(NOT_ASCII);
  if (/^0x[0-9a-fA-F]{40}$/.test(text)) return { kind: 'address', to: linkAddress(text, 'address') };
  if (/^[A-Za-z0-9]{1,40}$/.test(text)) {
    const name = text.toLowerCase();
    if (/^(?=.{5,10}$)(?!0x)[a-z0-9]+$/.test(name)) return { kind: 'name', name };
    throw new Error('This is not an address, a wallet name (5 to 10 letters and numbers, like arnold07) or a payment link. Nothing was read.');
  }
  const m = /^ethereum:(?:pay-)?(.*)$/i.exec(text);
  if (!m) {
    if (/^[a-z][a-z0-9+.-]{0,30}:/i.test(text)) throw new Error('This code is a link of another kind, not a payment the wallet reads. Links in codes are never opened. Nothing was read.');
    throw new Error('This is not an address, a wallet name or a payment link the wallet reads. Nothing was read.');
  }
  const rest = m[1];
  if (/[^0-9A-Za-z@/?&=.+\-_]/.test(rest)) throw new Error('This payment link has characters a link the wallet reads never has (encoded or hidden parts). Nothing was read.');
  const p = /^([^@/?]*)(?:@([^/?]*))?(?:\/([^?]*))?(?:\?(.*))?$/.exec(rest);
  if (!p) throw new Error('This payment link is not complete. Nothing was read.');
  const [, target, chainRaw, fnRaw, query] = p;
  if (!/^0x[0-9a-fA-F]{40}$/.test(target)) throw new Error('This payment link does not start with a full 0x address (names in links are not read). Nothing was read.');
  const addr = linkAddress(target, 'address');
  let chainId = null;
  if (chainRaw !== undefined) {
    if (!/^[1-9]\d{0,11}$/.test(chainRaw)) throw new Error('The network number in this link is not a plain number. Nothing was read.');
    chainId = Number(chainRaw);
  }
  const fn = fnRaw === undefined ? '' : fnRaw;
  if (fnRaw !== undefined && !/^[A-Za-z_][A-Za-z0-9_]{0,31}$/.test(fn)) throw new Error('This payment link names a function the wallet does not read. Nothing was read.');
  // the parameters: each key once (the two bytes32 of pay excepted), no empty or unknown ones
  const params = [];
  if (query !== undefined && query !== '') {
    for (const part of query.split('&')) {
      const eq = part.indexOf('=');
      if (eq <= 0 || eq === part.length - 1) throw new Error('A part of this payment link is missing its value. Nothing was read.');
      params.push([part.slice(0, eq), part.slice(eq + 1)]);
    }
  }
  if (params.length > 6) throw new Error('This payment link has more parts than a payment needs. Nothing was read.');
  const one = (allowed, many = []) => {
    const got = {};
    for (const [k, v] of params) {
      if (['gas', 'gasLimit', 'gasPrice'].includes(k)) { linkNumber(v, k); continue; } // allowed by EIP-681; the wallet works out the fee itself
      if (!allowed.includes(k)) throw new Error(`This payment link carries "${k}", which a payment of this kind does not have. Nothing was read.`);
      if (many.includes(k)) (got[k] = got[k] || []).push(v);
      else if (k in got) throw new Error(`This payment link says "${k}" twice. Nothing was read.`);
      else got[k] = v;
    }
    return got;
  };
  if (fn === '') {
    const g = one(['value']);
    let value = null;
    if (g.value !== undefined) {
      value = linkNumber(g.value, 'amount');
      if (value === 0n) throw new Error('This payment link asks for 0. Nothing to pay.');
      if (value > MAX_COIN_WEI) throw new Error('The amount in this link is larger than a payment can be. Nothing was read.');
    }
    return { kind: 'coin', to: addr, chainId, value };
  }
  if (fn === 'transfer') {
    const g = one(['address', 'uint256', 'value']);
    if (g.value !== undefined && linkNumber(g.value, 'coin amount') !== 0n) throw new Error('This token link also sends coins to the token contract. Nothing was read.');
    if (g.address === undefined || g.uint256 === undefined) throw new Error('This token link is missing the receiver or the amount. Nothing was read.');
    const to = linkAddress(g.address, 'receiver');
    const units = linkNumber(g.uint256, 'amount');
    if (units === 0n) throw new Error('This token link asks for 0. Nothing to pay.');
    if (units > MAX_TOKEN_UNITS) throw new Error('The amount in this token link is larger than a payment can be. Nothing was read.');
    return { kind: 'token', token: addr, chainId, to, units };
  }
  if (fn === 'pay') {
    const g = one(['bytes32', 'value'], ['bytes32']);
    const b = g.bytes32 || [];
    if (b.length !== 2) throw new Error('This oysbio.com link is missing its reference or product. Nothing was read.');
    if (chainId == null) throw new Error('This oysbio.com link does not say its network (@ and the network number). Nothing was read.');
    if (!b.every((x) => /^0x[0-9a-fA-F]{64}$/.test(x))) throw new Error('The reference or product in this oysbio.com link is not 32 bytes. Nothing was read.');
    const [ref, product] = b.map((x) => x.toLowerCase());
    if (/^0x0{64}$/.test(ref)) throw new Error('This oysbio.com link has an empty reference. Nothing was read.');
    // a top-up link may leave the amount out: the wallet then asks for it (above zero, at most MAX_COIN_WEI). A plan link must
    // carry its price; checkPayment compares both with the plan, after it has checked the contract against the pinned one.
    let value = null;
    if (g.value !== undefined) {
      value = linkNumber(g.value, 'amount');
      if (value === 0n) throw new Error('This oysbio.com link asks for 0. Nothing to pay.');
      if (value > MAX_COIN_WEI) throw new Error('The amount in this link is larger than a payment can be. Nothing was read.');
    }
    const plan = planOfProduct(product);
    return { kind: 'pay', contract: addr, chainId, ref, product, plan: plan ? plan.key : null, value };
  }
  throw new Error(`This link asks the wallet to call "${fn}" on a contract. From a code the wallet only pays; it never makes other contract calls. Nothing was read.`);
}

/** What a link of the oysbio.com form says when it points at any contract other than the pinned one. */
export const NOT_PINNED = 'Warning: this link looks like an oysbio.com payment, but it calls a contract that is not the oysbio.com contract pinned in the wallet. It may imitate oysbio.com. The wallet makes no contract calls from codes: nothing was read and nothing will be sent.';

/**
 * Checks a read payment against the wallet: networks are the wallet's networks ({ id, key, name }), current the id of the
 * network in use. Returns { network } (the network the payment is for) or throws a plain Error.
 */
export function checkPayment(p, networks, current) {
  const list = Array.isArray(networks) ? networks : [];
  const id = p.chainId == null ? Number(current) : p.chainId;
  const network = list.find((n) => Number(n.id) === id);
  if (!network) throw new Error(p.chainId == null ? 'The network in use is not known. Nothing was read.' : `This link is for network ${id}, which this wallet does not have. Nothing was read.`);
  const pinned = payContractOf(id);
  if (p.kind === 'pay') {
    // no pinned contract on this network: oysbio.com payments are not offered there at all
    if (!pinned) throw new Error(`oysbio.com payments are not open on ${network.name} yet. Nothing was read.`);
    // the oysbio.com form at another address: never shown as an oysbio.com payment, never called (a code makes no contract call)
    if (p.contract.toLowerCase() !== pinned.toLowerCase()) throw new Error(NOT_PINNED);
    const plan = Object.prototype.hasOwnProperty.call(PLANS, String(p.plan)) ? PLANS[p.plan] : null;
    if (!plan) throw new Error('This oysbio.com link is for a product the wallet does not know. Nothing was read.');
    if (plan.price && p.value == null) throw new Error(`This oysbio.com link is missing the price of the ${plan.label} plan. Nothing was read.`);
    if (plan.price && p.value !== BigInt(plan.price) * WEI) throw new Error(`The ${plan.label} plan costs ${plan.price}, but this link asks for ${weiText(p.value)}. Nothing was read.`);
    return { network };
  }
  if (p.kind === 'name') return { network };
  const hits = [p.to, p.kind === 'token' ? p.token : null].filter(Boolean).map((x) => String(x).toLowerCase());
  if (pinned && hits.includes(pinned.toLowerCase())) {
    throw new Error('Payments to oysbio.com go through its own top-up link or the oysbio.com choice under Pay. Nothing was read.');
  }
  return { network };
}

// ---------------------------------------------------------------- the transaction (background) and the request (Receive)

/**
 * The OysBioPay call for a reviewed oysbio.com payment, or throws. Only the address pinned for this chain, only a known product,
 * a 32-byte non-zero ref, the plan's own price for Standard and Premium. Returns { to, value, data }.
 */
export function payTxOf(chainId, { to, amount, ref, product }) {
  const pinned = payContractOf(chainId);
  if (!pinned) throw new Error('oysbio.com payments are not open on this network yet. Nothing was sent.');
  if (String(to || '').toLowerCase() !== pinned.toLowerCase()) throw new Error('That is not the oysbio.com payment contract pinned in the wallet. Nothing was sent.');
  if (!/^0x[0-9a-fA-F]{64}$/.test(String(ref || '')) || /^0x0{64}$/.test(ref)) throw new Error('The oysbio.com reference is missing. Nothing was sent.');
  const plan = planOfProduct(product);
  if (!plan) throw new Error('Unknown oysbio.com product. Nothing was sent.');
  // never pay() with 0 (OysBioPay reverts ZeroAmount) or above MAX_COIN_WEI: refused here, before anything is signed
  const a = coinAmount(amount);
  if (a.error) throw new Error(a.error);
  if (plan.price && a.wei !== BigInt(plan.price) * WEI) throw new Error(`The ${plan.label} plan costs ${plan.price}. Nothing was sent.`);
  const data = encodeFunctionData({ abi: PAY_ABI, functionName: 'pay', args: [String(ref).toLowerCase(), String(product).toLowerCase()] });
  return { to: pinned, value: a.wei, data };
}

/** The EIP-681 link of "Request an amount": ethereum:<to>@<chainId>?value=<wei> (wei as a plain integer). */
export function requestLink(to, chainId, wei) {
  const a = getAddress(to);
  if (!Number.isSafeInteger(Number(chainId)) || Number(chainId) <= 0) throw new Error('Unknown network.');
  const w = BigInt(wei);
  if (w <= 0n || w > MAX_COIN_WEI) throw new Error('Enter an amount above zero.');
  return `ethereum:${a}@${Number(chainId)}?value=${w.toString()}`;
}

/** The EIP-681 link of a token request: ethereum:<token>@<chainId>/transfer?address=<to>&uint256=<smallest units>. */
export function requestTokenLink(token, chainId, to, units) {
  const t = getAddress(token), a = getAddress(to);
  if (!Number.isSafeInteger(Number(chainId)) || Number(chainId) <= 0) throw new Error('Unknown network.');
  const u = BigInt(units);
  if (u <= 0n || u > MAX_TOKEN_UNITS) throw new Error('Enter an amount above zero.');
  return `ethereum:${t}@${Number(chainId)}/transfer?address=${a}&uint256=${u.toString()}`;
}

/**
 * An amount typed on Receive → Request an amount, in units of `decimals` (18 for the coin). Returns { units } or { error }:
 * plain digits with at most `decimals` decimals, above zero, at most 1,000,000,000 whole units.
 */
export function requestAmount(text, decimals = 18, symbol = 'OYS') {
  const d = Math.min(36, Math.max(0, Number(decimals) | 0));
  const t = String(text ?? '').trim();
  if (!t) return { error: `Enter the amount of ${symbol} to request.` };
  if (!/^\d{1,10}(\.\d+)?$/.test(t)) return { error: `Enter the amount as a number, for example 10 or 2.5. Nothing else is read.` };
  const [i, f = ''] = t.split('.');
  if (f.length > d) return { error: d ? `${symbol} has ${d} decimals: enter at most ${d} digits after the point.` : `${symbol} has no decimals: enter a whole number.` };
  const units = BigInt(i) * 10n ** BigInt(d) + BigInt(f.padEnd(d, '0') || '0');
  if (units <= 0n) return { error: 'Enter an amount above zero.' };
  if (units > 10n ** 9n * 10n ** BigInt(d) || units > MAX_TOKEN_UNITS) return { error: 'That is more than a payment request can ask for (at most 1,000,000,000).' };
  return { units };
}
