// Site permissions per account (OYS-262). A site is connected for the accounts the user approved it for, one by one:
// it sees an account only after a connect request made while that account was selected. Choosing another account
// in the wallet tells every site that something changed, but a site that was not connected for the new account then
// sees no account at all (eth_accounts answers []), so connected sites cannot link the user's addresses to each other.
//
// Stored as { [origin]: { accounts: ['0x…' lower case] } }. Wallets before 0.7.5 stored `true` (one permission for
// every account); such an entry is bound to the account in use the first time the site asks again.

const MAX_ACCOUNTS_PER_SITE = 64;
const lc = (a) => String(a || '').toLowerCase();

export function siteAccounts(sites, origin) {
  const e = sites && sites[origin];
  return e && typeof e === 'object' && Array.isArray(e.accounts) ? e.accounts.map(lc) : [];
}

export function isLegacy(sites, origin) {
  return !!sites && sites[origin] === true;
}

export function isAllowed(sites, origin, address) {
  if (!address) return false;
  return siteAccounts(sites, origin).includes(lc(address));
}

// a copy of `sites` with `address` added to the site's accounts (a legacy entry becomes this one account)
export function allow(sites, origin, address) {
  const list = siteAccounts(sites, origin).filter((a) => a !== lc(address));
  list.push(lc(address));
  return { ...sites, [origin]: { accounts: list.slice(-MAX_ACCOUNTS_PER_SITE) } };
}

// a copy with the legacy entry of `origin` bound to `address`, or the same object when there is nothing to bind
export function bindLegacy(sites, origin, address) {
  if (!isLegacy(sites, origin) || !address) return sites;
  return { ...sites, [origin]: { accounts: [lc(address)] } };
}

// a copy with the account removed from every site (an account removed from the wallet); sites left with none go
export function forgetAccount(sites, address) {
  const out = {};
  for (const [origin, e] of Object.entries(sites || {})) {
    if (e === true) {
      out[origin] = e;
      continue;
    }
    const list = siteAccounts(sites, origin).filter((a) => a !== lc(address));
    if (list.length) out[origin] = { accounts: list };
  }
  return out;
}

// the sites connected for `address` (legacy entries included: they are bound on their next request)
export function sitesFor(sites, address) {
  return Object.keys(sites || {}).filter((o) => isLegacy(sites, o) || isAllowed(sites, o, address));
}
