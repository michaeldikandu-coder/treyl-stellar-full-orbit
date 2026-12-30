# Swap selection and money screens · 28 December 2026

The wallet balance card supplies the chartreuse and ring treatment for Add money and Cash out. The surrounding sheet, buttons and bank list inherit the active ivory or ink theme. This supersedes the earlier lavender and orange design.

The swap picker and Go quote handler restrict assets by network and symbol. BTC on Bitcoin, SUI on Sui, XLM on Stellar, ETH on Ethereum and Base, and USDC on Sui and Stellar matched Treyl’s public swap options during a read-only check. INJ on Injective remains disabled while missing from the feed. NGN stays in the bank flows. Older Sui order status checks are preserved. This does not add execution for preview-only routes.

make test passed 34 Node tests and the Go suite. Mocked Playwright checked the picker against extra provider assets, the unavailable Injective option, both directions of Stellar and Sui USDC quotes, keyboard input, reduced motion, presets, balance shortcuts and bank choice. Local captures are in evidence/2026-12-28/treyl-palette. No order was placed with a live provider and no deployment was made.

Inspected 424 and 390 px mobile and 1440 px desktop captures. The 390 px run used dark mode.

```
554e5038fe1ac3c31833b7b2d535aa403d81ff91c82fe71e7b8b3191efb66c98  packages/ui/Swap.tsx
5a8e2092c671a368e2a409d0319d66874744f59ddcdedc510c6f205ee7c672ee  packages/ui/tokens.css
01386279fa3fc9af633fa969662752c7233fe20ba6329358055c3fc8c3c93cda  apps/api/direct_swap.go
fd3f6edc6ff480ba35feb312fe68da3f073aeeaa50214431488e40f43d38070a  apps/api/sui_swap.go
2e65a7c4d0e0829ecf97c111f86fce3711ae9d8b516cd7a9e13f18780107a800  evidence/2026-12-28/treyl-palette/add-424.png
906ec7bd734211cb7faf812e6a670eebee4fa42cda7820b6759c9831cedeac23  evidence/2026-12-28/treyl-palette/cash-390.png
0a017669c341ebf74b6dd89e9cdf21aa75f524d3e65589e75210f975d7bbd403  evidence/2026-12-28/treyl-palette/bank-390.png
0a0979f24774bc122cce304a1c28b9cc1bcbabe738154f98d061df596874c2df  evidence/2026-12-28/treyl-palette/add-1440.png
```
