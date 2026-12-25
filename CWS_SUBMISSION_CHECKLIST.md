# Chrome Web Store Submission Checklist

## 1. Permissions & Justifications (Copy/Paste into CWS Developer Dashboard)

- **Single Purpose Description:**
  > Calculate and visualize a user's personal food delivery spending across Swiggy and Zomato (per restaurant, per fuzzy-grouped food item, and per month).

- **`storage` Justification:**
  > Stores normalized order history, sync metadata, and user grouping/filter preferences locally in `chrome.storage.local` so the user does not have to re-fetch order history on every visit.

- **`cookies` Justification:**
  > Reads cookie presence on `swiggy.com` and `zomato.com` to show sign-in status in the popup/dashboard and retrieve Zomato's CSRF cookie when fetching the user's own order history. Cookies are never transmitted to any third-party server.

- **`scripting` Justification:**
  > Used strictly as a fallback on already-open `www.swiggy.com` or `www.zomato.com` tabs to execute same-origin `fetch()` calls to the order history API if the background service worker request receives a 401/403 due to same-origin header checks. Never injects ads, trackers, or persistent scripts.

- **`host_permissions` (`https://www.swiggy.com/*`, `https://www.zomato.com/*`) Justification:**
  > Required so the extension can fetch the logged-in user's own order history from Swiggy (`/dapi/order/all`) and Zomato (`/webroutes/user/orders` and `/webroutes/auth/csrf`) using their active browser session.

- **Remote Code Usage:**
  > **No**, the extension does not use remote code. All JavaScript, CSS, SVG charting, and fuzzy-matching logic are bundled locally inside the extension package.

## 2. Store Listing Requirements (You Will Supply in the CWS Console)
1. **Privacy Policy URL:** Host `PRIVACY.md` (e.g., on GitHub Pages or a public repo raw/pages URL) and paste that URL in the **Privacy practices** tab.
2. **Data Usage Disclosures:** Declare that the extension handles **Personal communications / User activity / Web history?**:
   - Select **Website content** / **Authentication information** (session cookies read locally to check login status) and check **"Yes, it's used only for the extension's core functionality"** and **"Not transferred to third parties" / "Not sold" / "Not used for unrelated purposes"**.
3. **Screenshots (1280×800 or 640×400):** Take 2–4 clean screenshots of the dashboard (**Overview**, **Food Items (Fuzzy Grouped)**, **Restaurants**, **Monthly**) using the built-in **Load Sample Data** button (avoid exposing real personal addresses/order IDs in store screenshots!).
4. **Store Icon:** Note CWS requires a **128×128 PNG** uploaded in the Store Listing (you can upload `icons/icon128.png`).
5. **Package Zip:** Zip the extension contents (excluding `.git`, `tests/`, `PRIVACY.md`, `CWS_SUBMISSION_CHECKLIST.md` if you want a minimal package, though including `README.md` is fine — do **not** wrap inside an extra subfolder when zipping; `manifest.json` must be at the root of the `.zip`).
