# Parallel Outcomes — Solana hackathon submission draft

Deadline: 9 December 2026, 05:00 Hong Kong / 8 December, 16:00 ET.
Official: https://hackathons.solana.com/hackathons/perps-and-prediction-markets

## Project description

Parallel Outcomes is a pre-trade workspace for people allocating across several outcomes of one prediction-market event. Instead of asking which single outcome will win, it shows what the entire planned basket would pay if each outcome wins, including the cost of every other leg.

The Solana version reads live PREDICT pm-AMM multi-outcome groups and their linked market accounts on devnet. Users allocate test mUSDC across YES outcomes, inspect estimated token outputs and all settlement scenarios, and export a source-stamped plan. Quotes use the protocol's published model with accrued reserves, curve price impact and the 2% swap fee. The interface exposes group/market accounts, YES mints, RPC slot, price-sum drift, and the manual resolution authority.

Solana is the source of market state and outcome-token identities, not just a wallet login. Group relationships and collateral are checked against program-owned accounts. An iOS Capacitor build provides the same workflow with native HTTP reads and file sharing.

## Built during the hackathon

- Multi-outcome planning and complete winner-by-winner scenario comparison.
- Genuine external Kalshi reference feed, kept separate from the Solana workflow.
- PREDICT pm-AMM devnet group discovery, validated account decoding and protocol-model basket quotes.
- Read-only Phantom Devnet integration and public-address observation.
- Native iOS app, local and GitHub simulator builds, model and decoder tests.

## Scope and attribution

This is a read-only planning and risk-analysis tool. It does not sign or submit transactions, show actual positions, or guarantee executable quotes. Users may open an individual market in the protocol's reference app to continue independently; there is no automatic order handoff. Network fees and ATA rent are excluded. Every displayed market uses test funds. Existing devnet groups were created by other builders. Resolution is controlled by the group's authority, with no oracle/dispute layer.

Protocol: https://predict-pm-amm.dev/ · https://github.com/sparkfun-labs/pm-amm (MIT).
Upstream quote helper and SDK 0.2.0 pure math are attributed under `src/vendor/`.
App framework: Capacitor 9; wallet/address tooling: Solana Kit / Wallet Standard.

## Suggested 90-second demo

1. Open the Solana workspace. Show devnet badge and a live multi-outcome group.
2. Open a market or YES mint Explorer link to establish that the state is on-chain.
3. Enter 10 mUSDC in each of two results. Show total cost, fee and model output.
4. Compare the two selected winner scenarios with the unselected winner's loss.
5. Show the price-sum drift and manual authority disclosure.
6. Export the plan with program, group, leg mints and source slot.
7. Show the same entry point in the iPhone simulator.

## Before final submission

- Provide an evaluator-accessible repository or live demo / video link. Current repository is private; do not claim it is public.
- Publish a usable demo with the fixed read-only RPC proxy, or supply a demonstrable runnable build and video. Localhost is not an evaluator-accessible URL.
- Record and attach the demo; add actual URLs to the form.
- Verify registration, submit through the official form, and keep the receipt.
- Do not claim pm-AMM bounty traction: no users, trades, volume or fees generated have been verified.
