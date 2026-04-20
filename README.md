# poke-grab

Chrome extension + local Playwright runner to watch Target product pages and help automate add-to-cart toward checkout.

## Quick start

```bash
npm install
npm run playwright:install
npm run build
npm run start:runner
```

Load the extension from `packages/extension/dist` in Chrome (`chrome://extensions` → Load unpacked). Configure TCIN and poll interval in the popup, then **Start**.

## Target TCIN (product codes)

Target identifies each product with a **TCIN**: the numeric id after **`/A-`** in the product URL.

**How to find a TCIN**

1. Open any item on [target.com](https://www.target.com).
2. Copy the address bar. The TCIN is the digits after **`/A-`**, for example  
   `https://www.target.com/p/some-product-name/-/A-**95225595**` → TCIN **`95225595`**.

You can paste the **full URL** into the extension’s TCIN field; it will extract the digits.

### Example products (TCINs)

Availability, price, and URLs change over time; verify on Target before relying on these.

|       TCIN | Product (approx.)                                        |
| ---------: | -------------------------------------------------------- |
|   95225595 | First Partner Illustration Collection Series 1           |
|   95120834 | Ascended Heroes Booster Bundle                           |
| 1008581387 | Ascended Heroes Mega Emboard ex Box                      |
|   95093989 | Ascended Heroes First Partners Deluxe Pin Collection     |
|   95093982 | Ascended Heroes Premium Poster Collection Mega Gardevoir |
|   95093981 | Ascended Heroes Premium Poster Collection Mega Lucario   |
|   95120822 | Ascended Heroes Tech Sticker Collection Gastly           |

Example PDP (same item, long slug):  
https://www.target.com/p/pok-233-mon-trading-card-game-first-partner-illustration-collection-series-1/-/A-95225595

The runner also accepts the short form: `https://www.target.com/p/-/A-95225595`.

## Notes

- **Outbound proxy (optional):** route Playwright’s browser through a proxy by setting `POKE_GRAB_PROXY` to a URL such as `http://127.0.0.1:8888` or `socks5://user:pass@host:1080`. Optional comma-separated `POKE_GRAB_PROXY_BYPASS` host list skips the proxy for those hosts (e.g. `localhost,127.0.0.1`). Restart the runner after changing env.
- Automated purchasing may conflict with retailer terms; use at your own risk.
- Playwright uses a **separate browser profile** (see `.gitignore`); sign in to Target in **that** window so checkout can use your account.
