# First-use BTC + ETH basket

The live Devnet basket for `Best performer in Q4 2026` (BTC 1 mUSDC, ETH 2 mUSDC) failed because four first-use associated token accounts plus two swaps exhausted the 1,400,000 CU transaction limit. The transaction was 934 bytes, below the byte limit. Both single-leg simulations passed. Reversing legs or reducing amounts did not resolve the compute failure.

The app now detects a confirmed compute-budget failure and, when the wallet has missing accounts, offers a separate account-preparation preview. It only creates the current wallet's standard associated token accounts and spends no mUSDC. The wallet must confirm this transaction explicitly. The original draft survives confirmation; the user then previews the basket again. Actual orders remain in one atomic transaction and are never silently split. A compute failure with accounts already prepared remains blocked.

## Verification

- 66 automated tests pass, including account-only wire validation, failed setup rejection, pending guards, draft-independent execution, and no automatic trade after setup.
- Public Devnet account-preparation simulation: 4 accounts, 578 bytes, 73,468 CU; rent 3,017,900 lamports plus 5,000 lamports network fee. No broadcast.
- Isolated fork of the live Devnet program after local account setup: BTC + ETH in one transaction, 830 bytes, 1,366,409 CU, simulation passed. No public-chain state change.
- Reports: `verification/basket-setup-live.json`, `verification/basket-prepared-fork.json`, and full before/after program logs in `verification/basket-setup-fork.json`.
- Read-only diagnostic: `node scripts/diagnose-basket.mjs`. Public setup integration check: `node scripts/test-basket-setup.mjs`. Local prepared-account check: `PARALLEL_SETUP_RPC=http://127.0.0.1:8897 node scripts/test-basket-setup.mjs` against an isolated fork with those accounts locally initialized.

The successful basket has about 33,600 CU of remaining headroom. Market state can change its compute consumption; every new preview and pre-sign simulation remains mandatory. This does not establish that every basket fits. The subsequent public Devnet basket fill and real-device iOS Phantom callback still require verification. Account preparation has now been signed in desktop Phantom and confirmed on public Devnet (see below).


## Desktop Phantom verification

Phantom was in testnet mode with **Solana Testnet** selected, while the app targets **Solana Devnet**. The former request could not be simulated and was cancelled. Selecting Devnet resolved the network mismatch. We also observed Phantom adding a priority-fee instruction; the builder now explicitly includes a zero compute-unit price for Devnet, so reviewed messages and fees remain fixed. Signed message equality checks remain enforced. Nonzero fee injection is covered by a rejection test. [Phantom priority fee documentation](https://docs.phantom.com/developer-powertools/solana-priority-fees).

Account preparation confirmed at slot 530784457, fee 5,000 lamports, total wallet decrease 3,022,900 lamports. It created four zero-balance outcome token accounts and performed no swap. Transaction: https://explorer.solana.com/tx/3XsYVLtkWDkVK3wWo7gtNk1bLbqCQDSH1GJaoJsbgVLRMzxMaeNi6wV8NC3HhXxvAsPMnHyriWndyw3WEi7tCbg7?cluster=devnet . RPC evidence: `verification/account-setup-confirmed.json`.

The UI retained BTC=1 and ETH=2 after confirmation. The real public Devnet basket then passed simulation, with zero missing accounts, 842 bytes, and 1,366,650 CU at slot 530784895. Evidence: `verification/basket-prepared-live.json`. The basket was only previewed, not signed or broadcast. Historical fork reports above were generated before the extra zero-price instruction and retain their original sizes/CU.
