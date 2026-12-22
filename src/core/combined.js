// One wallet (0.10.8, owner 22 Dec 2026): the account and its quantum vault shown and spent as one OYS balance on the
// same network. Pure functions, no network: the background reads the balances and sends; these decide what to show
// and where each part comes from. A balance of one network is never added to, or paid from, another.
//
// vault: { state: 'none' | 'ok' | 'unavailable' | 'blocked', chainId, balance, fee, why }
//   none         no vault on this network (not created, a key-only account, a network without the vault)
//   ok           read; it can sign (balance in wei)
//   unavailable  could not be read now: never counted, never planned from
//   blocked      read, but cannot sign now (a transfer waiting, a key whose record is gone): counted, not spent

const big = (v) => {
  try {
    return v == null || v === '' ? null : BigInt(v);
  } catch {
    return null;
  }
};

/** The combined OYS figure of the home card. total is null while the account balance is unknown. */
export function combinedOys({ chainId, account, vault }) {
  const a = big(account);
  const v = vault || { state: 'none' };
  if (v.state !== 'none' && v.chainId !== undefined && Number(v.chainId) !== Number(chainId)) throw new Error('The vault balance is of another network.');
  const counted = (v.state === 'ok' || v.state === 'blocked') && big(v.balance) != null;
  const vb = counted ? big(v.balance) : null;
  return {
    total: a == null ? null : String(a + (vb || 0n)),
    account: a == null ? null : String(a),
    vault: vb == null ? null : String(vb),
    hasVault: v.state !== 'none',
    // the vault exists but its balance is not in the total
    unavailable: v.state === 'unavailable' || (v.state !== 'none' && !counted),
  };
}

const fmt = (wei) => {
  const s = BigInt(wei).toString().padStart(19, '0');
  const whole = s.slice(0, -18).replace(/^0+(?=\d)/, '');
  const frac = s.slice(-18).replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : whole;
};

/**
 * Where a payment of `amount` OYS comes from. mode: 'auto' (the account first, keeping its fees, then the vault for the
 * rest), 'account' or 'vault' (the advanced choice). account: { balance, fee } in wei, fee = the most the account
 * transfer can cost. vault: as above, fee = the most the vault transfer can cost (paid by the account).
 * Returns { fromAccount, fromVault, fee } in wei, or { error } with a short reason. Nothing moves INTO the vault.
 */
export function planSend({ chainId, amount, mode = 'auto', account, vault, symbol = 'OYS' }) {
  const want = big(amount);
  if (want == null || want <= 0n) return { error: 'Enter an amount above zero.' };
  const v = vault || { state: 'none' };
  if (v.state !== 'none' && v.chainId !== undefined && Number(v.chainId) !== Number(chainId)) return { error: 'The vault is on another network. Nothing was sent.' };
  const ab = big(account && account.balance) ?? 0n;
  const af = big(account && account.fee) ?? 0n;
  const vb = v.state === 'ok' ? big(v.balance) ?? 0n : 0n;
  const vf = big(v.fee) ?? 0n;
  const vaultNote = v.state === 'unavailable' ? 'The quantum vault balance cannot be read now.' : v.state === 'blocked' ? (v.why || 'The quantum vault cannot sign now.') : v.state === 'none' ? 'There is no quantum vault on this network.' : '';
  const fromAccountOnly = () => (want + af <= ab ? { fromAccount: want, fromVault: 0n, fee: af } : null);
  const fromVaultOnly = () => (v.state === 'ok' && want <= vb && vf <= ab ? { fromAccount: 0n, fromVault: want, fee: vf } : null);
  const out = (p) => ({ fromAccount: String(p.fromAccount), fromVault: String(p.fromVault), fee: String(p.fee) });
  if (mode === 'account') {
    const p = fromAccountOnly();
    return p ? out(p) : { error: `Not enough ${symbol} in the account for the amount plus the fee.` };
  }
  if (mode === 'vault') {
    if (v.state !== 'ok') return { error: `${vaultNote} Nothing was sent.` };
    if (want > vb) return { error: `The quantum vault holds ${fmt(vb)} ${symbol}.` };
    if (vf > ab) return { error: `The account pays the vault's fee and has not enough ${symbol} for it.` };
    return out(fromVaultOnly());
  }
  if (mode !== 'auto') return { error: 'Choose where the payment comes from.' };
  const one = fromAccountOnly();
  if (one) return out(one);
  if (v.state !== 'ok') {
    const most = ab > af ? ab - af : 0n;
    return { error: `${vaultNote ? vaultNote + ' ' : ''}The account alone can send at most ${fmt(most)} ${symbol}.`.trim() };
  }
  // the account keeps what both fees can cost; the vault gives the rest
  const spare = ab > af + vf ? ab - af - vf : 0n;
  if (spare === 0n) {
    const p = fromVaultOnly();
    return p ? out(p) : { error: `Not enough ${symbol}: the account needs ${fmt(vf)} ${symbol} for the vault's fee.` };
  }
  const fromAccount = spare < want ? spare : want;
  const fromVault = want - fromAccount;
  if (fromVault > vb) return { error: `Not enough ${symbol}: at most ${fmt(spare + vb)} ${symbol} with the fees.` };
  return out({ fromAccount, fromVault, fee: af + vf });
}

/**
 * The most the Max chip of Send OYS can fill in, so that planSend of that amount (same mode, same or lower fees) is
 * accepted. mode 'auto': the account and the vault together, minus the fees of both transactions (only the account's
 * fee when the vault adds nothing); 'account' / 'vault': that source only (the vault's fee is paid by the account).
 * account: { balance, fee }, vault: { state, chainId, balance, fee } in wei, as for planSend.
 * Returns { max, fromAccount, fromVault, fee } in wei (strings), or { error }.
 */
export function maxSend({ chainId, mode = 'auto', account, vault, symbol = 'OYS' }) {
  const v = vault || { state: 'none' };
  if (v.state !== 'none' && v.chainId !== undefined && Number(v.chainId) !== Number(chainId)) return { error: 'The vault is on another network.' };
  const ab = big(account && account.balance) ?? 0n;
  const af = big(account && account.fee) ?? 0n;
  const vb = v.state === 'ok' ? big(v.balance) ?? 0n : 0n;
  const vf = big(v.fee) ?? 0n;
  const out = (fromAccount, fromVault, fee) => ({ max: String(fromAccount + fromVault), fromAccount: String(fromAccount), fromVault: String(fromVault), fee: String(fee) });
  const accountOnly = ab > af ? ab - af : 0n;
  const vaultUsable = v.state === 'ok' && vb > 0n && vf <= ab;
  if (mode === 'account') return accountOnly > 0n ? out(accountOnly, 0n, af) : { error: `Not enough ${symbol} in the account to pay the network fee.` };
  if (mode === 'vault') {
    if (v.state !== 'ok') return { error: v.state === 'unavailable' ? 'The quantum vault balance cannot be read now.' : v.state === 'blocked' ? (v.why || 'The quantum vault cannot sign now.') : 'There is no quantum vault on this network.' };
    if (vb <= 0n) return { error: `The quantum vault holds no ${symbol}.` };
    if (vf > ab) return { error: `The account pays the vault's fee and has not enough ${symbol} for it.` };
    return out(0n, vb, vf);
  }
  if (mode !== 'auto') return { error: 'Choose where the payment comes from.' };
  // both parts: the account keeps the fees of both transactions, the vault gives all it holds
  const spare = ab > af + vf ? ab - af - vf : 0n;
  const both = vaultUsable ? spare + vb : 0n;
  if (both > accountOnly) return out(spare, vb, spare > 0n ? af + vf : vf);
  if (accountOnly > 0n) return out(accountOnly, 0n, af);
  return { error: `Not enough ${symbol} to pay the network fee.` };
}
