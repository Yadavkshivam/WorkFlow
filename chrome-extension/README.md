# NextFlow Apps for Chrome

A Chrome extension that runs your published NextFlow workflow apps from any page. It opens in Chrome's side panel and stays there while you move between tabs. Pick a tool, fill in its form (or use text you selected on the page), and see the result.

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

- Click the icon to open the side panel, pick a tool, fill in the form and press **Run**.
- **Insert** puts the answer in the box you are in on the page: in place of the selected text, or at the cursor. It never sends anything. When the page doesn't allow it, the panel says why and **Copy** still works. An answer with several fields has both buttons for each one.
- You can close the panel, lose the connection or restart Chrome while a tool is running. Open the panel again and it carries on where it was. One press of **Run** is always one run.
- **Results** keeps the last 20 results in this browser. Open one again, delete it, or clear them all.
- **Right-click selected text** and choose **NextFlow**, then a tool: the panel opens with that text filled in, line breaks included. **Open NextFlow** (or **All tools…** when you have more than 20) lets you choose the tool in the panel. If a field already has text you typed, the panel asks before replacing it.
- **Use text selected on the page** fills a text field with whatever you selected on the current page. If Chrome doesn't allow it yet, click the NextFlow icon on that page first.
- **Solve a new problem** opens NextFlow, where you describe a problem in your own words and publish the tool it builds. It then shows up here.
- Files: image fields take PNG, JPEG, WebP or GIF; file fields also take a PDF or a text file. Each file can be up to 4 MB.
- When a tool pauses for approval, the panel says so, and shows the result after someone approves it in NextFlow.

## How it works

Plain ES modules, no build step and no dependencies.

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3. Permissions: `storage`, `sidePanel`, `activeTab`, `scripting` and `contextMenus`. Access to your NextFlow address is asked for only when you save it (optional host permissions). |
| `background.js` | Opens the side panel when the icon is clicked, keeps the right-click menu up to date, and hands the clicked text to the panel. |
| `menu.js` | What the right-click menu shows. |
| `page.js` | Reads the selected text from a page and inserts an answer. |
| `panel.html` / `panel.js` | The side panel: tools, form, runs and results. |
| `form.js`, `result.js`, `dom.js` | Building a form from a tool's fields, showing a result, creating elements. |
| `runs.js` | Keeps track of runs, so none is lost or started twice. |
| `store.js`, `connection.js` | The address, the key and the list of tools, in `chrome.storage.local` on this computer. |
| `api.js` | Calls `GET /api/public/apps`, `POST /api/public/apps/<app>/runs` and `GET /api/public/apps/runs/<run>` with `Authorization: Bearer <key>`. |
| `options.html` / `options.js` | The settings page. |

**Runs.** Each run is written down with its Idempotency-Key before it is sent. If the answer to the start is lost, the same request is sent again with the same key and NextFlow answers with the first run. What was sent (it can hold photos) is kept only until NextFlow confirms the start. After 23 hours an unconfirmed start is not repeated, because the server forgets keys after 24.

**Pages** are read only after a click, with `activeTab`: Chrome gives access to the page in front when you click the icon or a menu item, and takes it back when the tab goes to another website. No script runs on pages by itself. Text in a frame of another website arrives without line breaks, with a button to allow reading that website.

**Inserting.** The answer goes to the box the cursor is in on the page in front, or else to the box the text came from. In inputs and textareas it is typed with `execCommand('insertText')`, which keeps the page's undo and is noticed by React; editors such as Slate, Lexical and ProseMirror get it as a plain-text paste, because they keep their own copy of the text. Afterwards the extension checks that the text is really there. It never overwrites text that changed since it was picked.

**Results** are shown as text only (never as HTML), so a result cannot run code in the extension. They belong to one connection: changing the address or the key clears them.

## Test it

```bash
npx playwright install chromium   # once
npm run test:extension
```

This loads the extension in a real Chromium against a small local stand-in for the API (`e2e-extension/fake-nextflow.ts`). No database or account is needed. Set `CHROMIUM_PATH` to use a Chromium that is already installed.
