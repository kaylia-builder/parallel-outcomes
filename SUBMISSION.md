# Parallel Outcomes · 平行

A Solana Devnet trading tool for multi-outcome prediction markets. It combines existing YES/NO holdings with a proposed basket and compares settlement values under every outcome before asking the trader to sign.

Public demo: https://parallel-outcomes.jwu326720.workers.dev

Source branch: https://github.com/kaylia-builder/parallel-outcomes/tree/codex/ios-app

## Product

Five separate views: markets, event trading, portfolio, activity, and wallet. Users can search open/expired/resolved events, buy or sell YES/NO, prepare an atomic outcome basket, review slippage/fees/simulation, and authorize execution in Phantom. Portfolio keeps expired markets visible and supports claiming according to published group resolution, including cancelled groups.

The scenario comparison incorporates existing holdings and the proposed trade's cashflow. It does not invent historical cost basis or label projected settlement values as realized profit. Activity shows local submissions, chain status, and available actual token deltas.

## Validation and limitations

66 automated tests pass. Isolated local forks of the real Devnet program simulate two-leg buys/sells, atomic rejection on second-leg slippage failure, and resolution cascade plus winnings claims. First-use BTC + ETH baskets exceeded the compute limit when creating four token accounts inline. The app now offers a separately reviewed account-preparation transaction, preserves the draft, and keeps both actual swaps in one atomic transaction. Account preparation is confirmed on public Devnet using the user wallet. The subsequent BTC + ETH basket passes public Devnet simulation; it has not been submitted for a fill. No actual user-wallet fill, real-device Phantom callback, or real user-wallet claim has been verified yet. Demo users need Devnet SOL and the protocol-specific mUSDC. See BASKET-FIX.md for evidence.

Baskets remain subject to single-transaction size/CU limits and are never silently split. Resolution is manual by the market authority. Activity is device-local, not an all-chain history index. The source repository is public. A short demo video is prepared locally; its public hosting URL is pending. No user count, volume, revenue, or submission receipt is claimed.

External trading adapters: Kalshi Demo developer API and Polymarket production EVM SDK account flows are implemented behind explicit user connection/preview/confirmation. No user platform account authentication, live fill or cancellation has been verified; see BROKER-INTEGRATION.md. Solana Devnet mUSDC execution remains separate.
