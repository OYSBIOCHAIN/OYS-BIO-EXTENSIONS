# Security policy

## Reporting a vulnerability

Please report security issues in OysBio Wallet privately, in one of these ways:

- Email: [security@oys.bio](mailto:security@oys.bio)
- GitHub's private vulnerability reporting for this repository (**Security** tab, **Report a vulnerability**)

Do not open a public issue, pull request or discussion about it.

Please include the wallet version, the browser and its version, the network (Mainnet 69797 or Testnet 69798), steps to
reproduce, and what an attacker gains. Test only with Testnet accounts and your own funds.

You will receive an answer by email, or in the report itself on GitHub.

There is no bug bounty programme at this time.

## Supported versions

Only the latest version in the [Chrome Web Store](https://chromewebstore.google.com/detail/oysbio-wallet/ehlhmoebnkcbjifpooeaalihnacjoodc)
receives fixes; the browser installs it by itself. A wallet loaded with "Load unpacked" from an old ZIP does not update
itself: move to the store version as described in the [README](README.md#install).

## Security reviews

Every change goes through an internal security review and the tests in this repository. The wallet has been audited
internally; an external audit will be commissioned once funding is available.
