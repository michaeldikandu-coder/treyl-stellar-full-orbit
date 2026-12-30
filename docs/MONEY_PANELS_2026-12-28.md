# Add money and Cash out · 28 December 2026

The supplied mobile examples guide the lavender and orange amount panels, USDC entry, quick amounts and six bank shortcuts. Shortcut visibility depends on the returned bank directory. USDC is selectable on Sui, Stellar and Base. USDSUI has no bank payout integration. Existing verification and signing requirements remain in place.

The add screen converts a USDC target to estimated whole naira rounded up using the collection rate and fee when supplied. Wallet delivery can differ because of network costs. The cash-out preview uses the indicative collection rate before fees. Only a bank quote sets the final payout cost. A Sui or Base payout still needs a separate transfer approval.

## Verification

Local Playwright using mocked responses and a virtual passkey. Captures under evidence/2026-12-28/money-panels cover desktop 1440, mobile 424 and mobile 390. Checks include reduced motion, keyboard activation, $20 preset, amount carry-through, bank selection, account number and confirmation. No real order or payment. The synthetic quote does not represent a current rate. make test passed 34 Node tests and the Go suite.

## Source and capture hashes

```
06b757388f13033a86d16b2de41cc4152974cfa1ae600bb7b1ea909f97efbd2c  apps/web/app/BankTransfer.tsx
dd9b24efee5934fc5ba816c5d34dcc5a50e928ac7a68225a054a8310922c7fe0  packages/ui/MoneyPanel.tsx
f3c37cb393a22a5c120161d886f237129732bff2f6925afc4779eaf5c07fbe1c  packages/ui/CashSource.tsx
90d1a8bfaeec81ff6077b016e91f2918dd1709cf52f050da2a813398c24be8c2  packages/ui/BankPicker.tsx
8aa291222b570e762fb4a57492fa3826f3a348c2ae1b86baa1c26d397d1fb816  packages/ui/tokens.css
8b7c1ac749b9d16cc0f1c68f4d367f5210dd02d69a9069eea7a806a7e1db0862  packages/chain/cash-conversion.ts
7a3311824aea0810414a7b0506f02db4f588770664f085cdd6875b102bacfbcf  evidence/2026-12-28/money-panels/add-1440.png
9d802258365c15fa169c19056cb66bf8011148fde009ce08158d211609bbfa0d  evidence/2026-12-28/money-panels/add-390.png
8fe5cc520e0c7f8e490afcc7e6400c4bec430fd19bff0c2a4e41ecec5d38b1b7  evidence/2026-12-28/money-panels/add-424.png
eb56d63fb461e79e492706a89006ce98b2b6e9b3c93f92db7580d09f61867cdf  evidence/2026-12-28/money-panels/cash-1440.png
472af8e4c3586cbbddfeaf303b74a827160339869cc5f312a3c759d871ff3169  evidence/2026-12-28/money-panels/cash-390.png
892c631711599fd98200dbf5a2fcc479131f36321f349f526223213b2da849b8  evidence/2026-12-28/money-panels/cash-424.png
3c2915d717141c09c48c6770a45004a6bb69e701fb03436fe05a7df314a4e10b  evidence/2026-12-28/money-panels/bank-1440.png
35e7771eb55f534bb2cd30d02cef4d6255dfa22207348993ee5824753a784259  evidence/2026-12-28/money-panels/bank-390.png
d6c0862ad1c38a774e7ad8db3a698f64ed478a46e0bfa5cec2d8d139866bf57b  evidence/2026-12-28/money-panels/bank-424.png
91f0bf976cb7ab98dd4996bf84ed17aa110e87603791466913f10f7e1e488805  evidence/2026-12-28/money-panels/confirmation-1440.png
55ea1be88b7b3f26211836ba7fb8aa5a83f0e8acdf61397128afda2a87c04fa5  evidence/2026-12-28/money-panels/confirmation-390.png
9dce28aaf6cef841149f463361b86b02693b0ef11cb0e0da2bedc07ec96c3c9f  evidence/2026-12-28/money-panels/confirmation-424.png
```
