# NextFlow Apps for Chrome

A Chrome extension that runs your published NextFlow workflow apps from any page. Pick an app, fill in its form (or use text you selected on the page), and see the result in the popup.

It uses the public app API with a workspace API key, so it works with any NextFlow server you can reach: your local dev server, staging or production.

## Set up NextFlow

1. Open the workflow, press **Publish**, then open the app.
2. On the app's **Connect** tab, turn on **API access**. Only apps with API access show up in the extension.
3. On the same tab, create a workspace API key (admins only). Copy it: it starts with `nfk_` and is shown once.

Give each person or team its own key, so you can revoke one without breaking the others. A key can run every app in the workspace that has API access turned on.

## Install the extension

### From this folder (for development)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `chrome-extension` folder.
4. Pin **NextFlow Apps** from the puzzle-piece menu.

After you change a file, press the reload button on the extension's card.

### From a zip (to share)

```bash
npm run extension:zip
```

This creates `dist/nextflow-apps-extension-<version>.zip`. Whoever receives it unzips it and loads the folder with **Load unpacked** as above. To publish it in the Chrome Web Store instead, upload the zip in the [Chrome Web Store Developer Dashboard](https://chrome.google.com/webstore/devconsole) (one-time $5 developer fee, then Google reviews it).

## Connect it

1. Click the extension's gear icon (or right-click the icon, then **Options**).
2. Enter your NextFlow address, for example `https://nextflow.example.com`, or `http://localhost:3001` for a local dev server. Plain `http` is only allowed for localhost.
3. Paste the API key and press **Save and test**. Chrome asks once whether the extension may access that address.

## Use it

- Click the icon, pick an app, fill in the form and press **Run**. The popup waits for the result (up to five minutes).
- **Use text selected on the page** fills a text field with whatever you selected on the current page.
- **Solve a new problem** opens NextFlow, where you describe a problem in your own words and publish the tool it builds. It then shows up here.
- Files: image fields take PNG, JPEG, WebP or GIF; file fields also take a PDF or a text file. Each file can be up to 4 MB.
- Chrome may close the popup while a file picker is open. Use the ↗ button to open the extension in a tab, where it stays open.
- When an app pauses for human review, the popup says so; the result appears in NextFlow after someone approves it.

## How it works

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3. Asks for `storage`, `activeTab` and `scripting`, and for access to your NextFlow address only when you save it (optional host permissions). |
| `api.js` | Calls `GET /api/public/apps`, `POST /api/public/apps/<app>/runs` and `GET /api/public/apps/runs/<run>` with `Authorization: Bearer <key>`. |
| `popup.html` / `popup.js` | App list, the form built from each app's fields, and the result. |
| `options.html` / `options.js` | Server address and API key, stored in `chrome.storage.local` on this computer. |

Results are shown as text only (never as HTML), so a result cannot run code in the extension.
