# PREDICT pm-AMM sources

MIT-licensed upstream: https://github.com/sparkfun-labs/pm-amm

- `pm-math.js`: dependency-free math chunk from npm `@pm-amm/sdk@0.2.0`, source-map trailer removed; no signing SDK included.
- `pm-layouts.json`: Market and GroupMarket field schemas and discriminators extracted from that SDK's IDL. The deployed Market allocation is 443 bytes, including 14 trailing padding bytes; decoder accepts only a zero-filled tail.
- `pm-swap.json`: the SDK 0.2.0 swap instruction discriminator, account order and flags. Transaction construction uses this schema and the official PDA seeds / DAO address, implemented with Solana Kit. YES and NO buy / sell directions are exposed.
- `pm-helpers.ts`: https://predict-pm-amm.dev/helpers/pm-amm-helpers.ts, fetched 2026-12-07 Hong Kong time. Only the math import path is changed to `./pm-math.js`. Type-only imports are removed by the bundler. App uses `marketState` and `quoteSwap` only.
- `PM-AMM-LICENSE.txt`: upstream MIT notice.

We use Solana Kit's address validation and validated Devnet JSON-RPC. We do not vendor or invoke upstream private-key, faucet, burner-wallet or signing examples. Model quotes use floating-point math, include protocol fees and accrued reserves, and require transaction simulation before requesting a Phantom signature. They are not guaranteed executable quotes.

- `pm-settlement.json`: official SDK 0.2.0 `claim_winnings` and permissionless `resolve_group_leg` discriminators/account ordering. Claim instruction's amount argument is ignored by this program version: both user token balances are burned, winning side pays 1:1, and emptied token accounts can close. App reviews this explicitly and signs only through Phantom. Supports YES/NO buys and sells; no authority-only resolve instruction is exposed.
