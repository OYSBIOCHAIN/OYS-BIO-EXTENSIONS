// "All networks" on the wallet's home page (0.10.7): the balances of every network in one list. Pure functions, no
// network: the background reads each network's portfolio (core/assets.js) and the popup combines them here.
import { toAmount, priceKeyOf, valueOf, summarize } from './portfolio-core.js';

const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
const positive = (v) => { try { return BigInt(v) > 0n; } catch { return false; } };

// the price key of a coin (token null) or token on a network, as on the single-network home page; Testnet has none
export function priceKeyFor(market, n, token) {
  if (!n || n.testnet) return null;
  if (n.oysbio) return !token || (n.dex && same(token, n.dex.woys)) ? 'oys' : null;
  return priceKeyOf(market, n.key, token || null);
}

// parts: [{ net, pf: { balance, tokens }, vault? } | { net, failed: true }] in network order.
// Returns the rows with a balance above zero, sorted by value in the currency, then by amount, then by name; the total
// of the priced rows with its 24-hour move; and how many networks did not answer.
export function combineAll(parts, { market = { chains: [] }, prices = null, fiat = 'usd' } = {}) {
  const rows = [];
  let failed = 0;
  for (const p of parts || []) {
    if (!p || !p.net) continue;
    if (p.failed || !p.pf) { failed++; continue; }
    const n = p.net;
    const add = (asset, symbol, name, balance, decimals, logo) => {
      if (!positive(balance)) return;
      const amount = toAmount(balance, decimals);
      const price = priceKeyFor(market, n, asset || null);
      const v = prices ? valueOf(amount, price, prices, fiat) : null;
      rows.push({ net: n.key, asset: asset || '', symbol, name, balance: String(balance), decimals, logo: logo || null, amount, price, value: v ? v.value : null, change24h: v ? v.change24h : null });
    };
    // the quantum vault of the account on this network (0.10.8): added to the coin line of the SAME network only; a vault
    // that could not be read is not counted and the line says so
    const v = p.vault && (p.vault.chainId === undefined || Number(p.vault.chainId) === Number(n.id)) ? p.vault : null;
    const inVault = v && v.state === 'ok' && positive(v.balance) ? BigInt(v.balance) : 0n;
    // a balance that is not a number is skipped by add(), as before; the vault is then not shown alone either
    add('', n.symbol, n.name, inVault && positive(p.pf.balance) ? String(BigInt(p.pf.balance) + inVault) : inVault && /^0+$/.test(String(p.pf.balance)) ? String(inVault) : p.pf.balance, 18, null);
    const coin = rows[rows.length - 1];
    if (coin && coin.net === n.key && !coin.asset) { if (inVault) coin.vault = String(inVault); if (v && v.state === 'unavailable') coin.vaultUnavailable = true; }
    for (const t of p.pf.tokens || []) add(t.address, t.symbol, t.name, t.balance, t.decimals, t.logo);
  }
  rows.sort((a, b) => ((b.value ?? -1) - (a.value ?? -1)) || (b.amount - a.amount) || String(a.symbol).localeCompare(String(b.symbol)) || a.net.localeCompare(b.net));
  const sum = prices ? summarize(rows.map((r) => ({ amount: r.amount, price: r.price })), prices, fiat) : null;
  return { rows, failed, total: sum ? sum.total : null, change24h: sum ? sum.change24h : null, priced: rows.some((r) => r.value != null) };
}

// the networks the all view reads: every network but test networks, unless they are shown
export const allViewNetworks = (networks, withTest) => (networks || []).filter((n) => withTest || !n.testnet);

// The asset choices of Send: the coin, then the tokens read for this network. A token picked before they are read (a
// token row of the all view opens Send on its network) stays chosen with the label it had there, so that the form,
// read again once the balances arrive, still names that token and not the coin.
export function sendAssetChoices({ symbol, coinBalance = null, tokens = null, selected = '', known = [] }) {
  const same = (a, b) => String(a || '').toLowerCase() === String(b || '').toLowerCase();
  const out = [{ value: '', label: symbol, balance: coinBalance, decimals: 18, selected: !selected }];
  for (const t of tokens || []) out.push({ value: t.address, label: t.symbol, balance: t.balance, decimals: t.decimals, selected: same(selected, t.address) });
  if (selected && !out.some((o) => o.selected)) {
    const k = (known || []).find((t) => same(t.address, selected));
    out.push({ value: selected, label: k ? k.symbol : `${String(selected).slice(0, 6)}…${String(selected).slice(-4)}`, balance: k ? k.balance : null, decimals: k ? k.decimals : 18, selected: true });
  }
  return out;
}
