# BiteLedger — Swiggy & Zomato Spending Tracker

A privacy-first **Chrome Extension (Manifest V3)** that tracks your Swiggy and Zomato food spending using your active browser session cookies — with interactive breakdowns per **restaurant**, **fuzzy-grouped food item**, and **month**.

## Features

- **Cookie-Authenticated Order Sync**: Uses your logged-in `swiggy.com` and `zomato.com` browser cookies (with automatic same-origin open-tab fallback if needed) to paginate through your order history.
- **Per-Restaurant Breakdown**: Total spend, order count, average order value, Swiggy/Zomato badges, top dishes, and click-to-inspect order history modal.
- **Fuzzy-Grouped Food Items**: Automatically normalizes spelling variants (`biriyani` → `biryani`), strips size/portion modifiers (`[Boneless]`, `(250ml)`, `Full`), guards against false merges (e.g., *Chicken Tikka* vs *Paneer Tikka*), and lets you adjust grouping sensitivity (`Strict` / `Balanced` / `Broad`) or rename/merge groups.
- **Fuzzy Search**: Typo- and abbreviation-tolerant search across dishes, restaurants, and orders (e.g., `biriyani`, `chkn brgr`, `panner`).
- **Monthly & Day-of-Week Charts**: Interactive SVG stacked bar chart (Swiggy vs Zomato), platform split donut, month-over-month delta (`MoM Δ`), and peak spending insights.
- **100% Local + Backup/Demo Mode**: Everything is stored locally in `chrome.storage.local`. Includes a one-click sample dataset loader, CSV export, and JSON backup/API-dump import.

## Load in Chrome

1. Open `chrome://extensions/` in Google Chrome.
2. Enable **Developer mode** (top right).
3. Click **Load unpacked** and select this project folder (`zomato_swiggy_spending`).
4. Sign in to [swiggy.com](https://www.swiggy.com/) and/or [zomato.com](https://www.zomato.com/) in Chrome.
5. Click the **BiteLedger** extension icon in the toolbar and press **Sync Both** or **Open Dashboard**.

## Run Automated Tests

```bash
node tests/run-tests.js
```
