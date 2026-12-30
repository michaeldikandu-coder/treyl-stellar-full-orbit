# Gift card preview · 2026-12-28

Phase 1 uses sample Nigerian and US products, merchant marks and a fixed example rate of ₦1,500 per USDC. Totals use integer micro-USDC. Simulated purchases stay in memory for the current page, filtered by wallet. Refresh clears them. No supplier, network payment, real code or deployed changes.

Make test passed TypeScript, 34 tests and Go. Mocked Playwright passed at 390×844 and 1440×950 with reduced motion. Inspected catalog, details and history. Tested keyboard selection, Groceries, Spar, ₦5,000 at 3.333333 demo USDC, simulated purchase, alphabetical navigation, Xbox search, US details and returning to history. Enlarged the Back target after captures. Physical devices untested.

Live sales require supplier inventory, pricing, regional terms, verified payment, server-side order tracking, secure delivery and failure recovery.

## Logo and card checks · 2026-12-28

Playwright decoded nine local merchant images and passed both screen sizes. Grocery Bazaar uses a basket because the listed domain now shows Bazaar Retail Tech. Brand icons do not establish availability or endorsement. Source URLs follow.

dental https://firstmobiledentalcare.com.ng/wp-content/uploads/2021/04/firstmobile-logo-Recovered-Recovered2.png
justrite https://justriteonline.com/wp-content/uploads/2020/08/newlogo2-1.png
healthplus https://healthplusnigeria.com/cdn/shop/files/logo_512x154_1681493c-cee3-43d6-84fc-b65239e168d1_265x@2x.png?v=1685574035
samsung https://resources.samsung.com/etc.clientlibs/samsung/clientlibs/consumer/global/clientlib-common/resources/images/Favicon.png
spotify https://open.spotifycdn.com/cdn/images/favicon32.b64ecc03.png
xbox https://cms-assets.xboxservices.com/assets/34/2a/342ab54f-f3c6-4e0f-b0f3-91f81a20b15b.png?n=apple-touch-icon.png
amazon https://www.amazon.com/favicon.ico
medspa https://bnaturalmedspa.com/wp-content/uploads/2021/06/bnatural-logo-web.png
spar3 https://spar-international.com/wp-content/uploads/2020/05/cropped-favicon-512-180x180.png

Treyl Card now requires a verified positive SUI balance before New card opens. Refresh clears stale balances. The transaction builder still estimates gas. TypeScript, 34 tests and Go passed. No live transactions, publishing, chain configuration changes or end-to-end card creation testing.

Local evidence

    2f8b372c3e42f8de364482501104624701d03066233d22453f86e7450e85e0e6  evidence/2026-12-28/gift-preview/catalog-390.png
    68d3a25fec58797fdb442cd4caad989c3ed106d926094887181f79f11a863611  evidence/2026-12-28/gift-preview/catalog-1440.png
    17ed6a739cdd8463de4c34b669bd819ceb873dfe8f56e9f8d7c720830a794ea3  evidence/2026-12-28/gift-preview/detail-390.png
    cea0f158684d771b7dac16ef247a391d188edfe00098276240d7b81497d70301  evidence/2026-12-28/gift-preview/detail-1440.png
    66daec22d5e6682dedae0b808c0570a5aeda9a44c5123506bc3c6f4c96daa3f1  evidence/2026-12-28/gift-preview/history-390.png
    ac2c697e3e37756810585d0f552a22511f5dff04f6e41686bb45006902dbe119  evidence/2026-12-28/gift-preview/history-1440.png
