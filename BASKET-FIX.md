# First-use BTC + ETH basket

The live Devnet basket for `Best performer in Q4 2026` (BTC 1 mUSDC, ETH 2 mUSDC) failed because four first-use associated token accounts plus two swaps exhausted the 1,400,000 CU transaction limit. The transaction was 934 bytes, below the byte limit. Both single-leg simulations passed. Reversing legs or reducing amounts did not resolve the compute failure.

The app now detects a confirmed compute-budget failure and, when the wallet has missing accounts, offers a separate account-preparation preview. It only creates the current wallet's standard associated token accounts and spends no mUSDC. The wallet must confirm this transaction explicitly. The original draft survives confirmation; the user then previews the basket again. Actual orders remain in one atomic transaction and are never silently split. A compute failure with accounts already prepared remains blocked.

## Verification

- 65 automated tests pass, including account-only wire validation, failed setup rejection, pending guards, draft-independent execution, and no automatic trade after setup.
- Public Devnet account-preparation simulation: 4 accounts, 566 bytes, 73,318 CU; rent 3,017,900 lamports plus 5,000 lamports network fee. No broadcast.
- Isolated fork of the live Devnet program after local account setup: BTC + ETH in one transaction, 830 bytes, 1,366,409 CU, simulation passed. No public-chain state change.
- Reports: `verification/basket-setup-live.json`, `verification/basket-prepared-fork.json`, and full before/after program logs in `verification/basket-setup-fork.json`.
- Read-only diagnostic: `node scripts/diagnose-basket.mjs`. Public setup integration check: `node scripts/test-basket-setup.mjs`. Local prepared-account check: `PARALLEL_SETUP_RPC=http://127.0.0.1:8897 node scripts/test-basket-setup.mjs` against an isolated fork with those accounts locally initialized.

The successful basket has about 33,600 CU of remaining headroom. Market state can change its compute consumption; every new preview and pre-sign simulation remains mandatory. This does not establish that every basket fits. Real-wallet account preparation, the subsequent public Devnet basket fill, and the Phantom callback still require user verification. No wallet signature or public transaction was produced during this fix.
