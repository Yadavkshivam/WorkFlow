# NextFlow Apps for Chrome

A Chrome extension that runs your published NextFlow workflow apps from any page. It opens in Chrome's side panel and stays there while you move between tabs. Pick a tool, fill in its form (or use text you selected on the page), and see the result.

It works with any NextFlow server you can reach: your local dev server, staging or production.

## Install the extension

### From this folder (for development)

1. Open `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose this `chrome-extension` folder.
4. Pin **NextFlow Apps** from the puzzle-piece menu.

After you change a file, press the reload button on the extension's card.

The `key` in `manifest.json` gives this folder the same id on every computer: `agkopnnhoaedfdaidlpgicjhdoljagcd`. It is a public key; its private half was thrown away, because nothing needs it. The zip leaves `key` out, since the Chrome Web Store gives the extension an id of its own.

### From a zip (to share, or for the Chrome Web Store)

```bash
npm run extension:zip -- https://nextflow.your-company.com   # or set APP_URL
```

This creates `dist/nextflow-extension-<version>.zip` for that one address: nobody has to type it, and Chrome doesn't ask for access to it again. The zip holds only what the extension uses, and is not made when something is wrong (a wrong address, a missing file, a key, code from the web). For a test on your own computer: `npm run extension:zip -- http://localhost:3000 --allow-http`.

Whoever receives it unzips it and loads the folder with **Load unpacked** as above. How to publish it: [docs/CHROME_WEB_STORE.md](../docs/CHROME_WEB_STORE.md).

## Connect it

1. Click the NextFlow icon and press **Connect**. The first time, enter your NextFlow address, for example `https://nextflow.example.com` or `http://localhost:3001` (plain `http` only works for localhost), and allow access when Chrome asks. When `config.js` holds an address, nobody has to type it.
2. NextFlow opens. Sign in if you have to, check the workspace and account, and press **Connect** there.

Every published tool of the workspace is now in the extension, and runs as you. The connection stops when you press **Disconnect** (gear icon), when it is ended in NextFlow under **Settings > Chrome extension** (an Admin sees everyone's), and when you leave the workspace or may no longer run tools.

On the server, `CHROME_EXTENSION_IDS` has to list the extension's id. A development server accepts any id.

### With an API key

The gear icon > **Other ways to connect** takes a workspace API key instead, for example on a server without `CHROME_EXTENSION_IDS`. An Admin creates it on an app's **Connect** tab, and turns on **Webhook / API** there for each app: only those appear, and tools can't be created or changed.

## Use it

- Click the icon to open the side panel, pick a tool, fill in the form and press **Run**.
- **Insert** puts the answer in the box you are in on the page: in place of the selected text, or at the cursor. It never sends anything. When the page doesn't allow it, the panel says why and **Copy** still works. An answer with several fields has both buttons for each one.
- You can close the panel, lose the connection or restart Chrome while a tool is running. Open the panel again and it carries on where it was. One press of **Run** is always one run.
- **Results** keeps the last 20 results in this browser. Open one again, delete it, or clear them all.
- **Right-click selected text** and choose **NextFlow**, then a tool: the panel opens with that text filled in, line breaks included. **Open NextFlow** (or **All tools…** when you have more than 20) lets you choose the tool in the panel. If a field already has text you typed, the panel asks before replacing it.
- **Use text selected on the page** fills a text field with whatever you selected on the current page. If Chrome doesn't allow it yet, click the NextFlow icon on that page first.
- **Create**: describe a problem in your own words, see what the tool does, try it, say what to change, and publish it. It is then in the list and in the right-click menu. **Improve this tool** does the same for a tool you already have, and asks before it changes a form people use. You can close the panel at any moment; what isn't published waits under **Not finished yet**. (With an API key, **Solve a new problem** opens NextFlow instead.)
- **Right-click a picture** and choose **NextFlow**, then a tool that takes one. You can also paste a screenshot, or drop a picture on the panel. When the website of a picture doesn't let the page read it, the panel asks once for access to that website.
- Pictures are made smaller in the browser (at most 1600 pixels on the long side), turned upright and freed of what the camera stored in them, such as the place. SVG and HEIC can't be used; the panel says so.
- File fields also take a PDF or a text file of up to 3 MB (all files of one run together, too: see `limits.js`).
- When a tool pauses for approval, the panel says so, and shows the result after someone approves it in NextFlow.

## How it works

Plain ES modules, no build step and no dependencies.

| File | Purpose |
| --- | --- |
| `manifest.json` | Manifest V3. Permissions: `storage`, `sidePanel`, `activeTab`, `scripting`, `contextMenus` and `identity` (the Connect window). Access to your NextFlow address is asked for only when you connect (optional host permissions); the zip has it from the start. Other websites are asked for one by one, and only with https. |
| `background.js` | Opens the side panel when the icon is clicked, keeps the right-click menu up to date, and hands the clicked text to the panel. |
| `menu.js` | What the right-click menu shows. |
| `page.js` | Reads the selected text or a picture from a page, and inserts an answer. |
| `picture.js` | Makes a picture smaller and turns it upright. The forms on the website use it too. |
| `panel.html` / `panel.js` | The side panel: tools, form, runs and results. |
| `form.js`, `result.js`, `dom.js` | Building a form from a tool's fields, showing a result, creating elements. |
| `create.js`, `drafts.js` | Creating and improving tools, and keeping what isn't finished. |
| `runs.js` | Keeps track of runs, so none is lost or started twice. |
| `store.js` | The address, the key and the list of tools, in `chrome.storage.local` on this computer. |
| `connection.js` | Connecting and disconnecting. |
| `config.js` | The address of NextFlow. Empty here; `npm run extension:zip` fills it in. |
| `api.js` | Calls `GET /api/public/apps`, `POST /api/public/apps/<app>/runs` and `GET /api/public/apps/runs/<run>`, and the addresses under `/api/public/extension` and `/api/public/builder`, with `Authorization: Bearer <key>`. |
| `options.html` / `options.js` | The settings page: connect, disconnect, API key. |

**Connecting.** The background opens `/connect/chrome` with `chrome.identity.launchWebAuthFlow`, with a random `state` and the hash of a secret. The page answers with a one-time code to `https://<id>.chromiumapp.org/`, an address that only Chrome handles. The extension swaps the code and its secret for a key at `/api/public/extension/token` (OAuth's authorization code flow with PKCE; server side in `src/modules/apps/chrome.ts`).

**Runs.** Each run is written down with its Idempotency-Key before it is sent. If the answer to the start is lost, the same request is sent again with the same key and NextFlow answers with the first run. What was sent (it can hold photos) is kept only until NextFlow confirms the start. After 23 hours an unconfirmed start is not repeated, because the server forgets keys after 24.

**Creating.** The draft itself is a workflow in NextFlow, the same as on the website's Create page. The browser keeps where you are with it. A request to the AI is written down with its Idempotency-Key before it is sent, so after closing the panel the same request gets the first answer instead of asking the AI again. The steps' settings, which can hold keys of other services, never reach the extension; **Undo** happens on the server.

**Pages** are read only after a click, with `activeTab`: Chrome gives access to the page in front when you click the icon or a menu item, and takes it back when the tab goes to another website. No script runs on pages by itself. Text in a frame of another website arrives without line breaks, with a button to allow reading that website.

**Pictures** are read by a script in the page, which has the person's sign-in there and gets what the page itself made (`data:` and `blob:` addresses). Most websites don't let pages of others read their pictures; then the extension gets the picture itself, for which Chrome asks the person to allow that website (optional host permissions).

**Inserting.** The answer goes to the box the cursor is in on the page in front, or else to the box the text came from. In inputs and textareas it is typed with `execCommand('insertText')`, which keeps the page's undo and is noticed by React; editors such as Slate, Lexical and ProseMirror get it as a plain-text paste, because they keep their own copy of the text. Afterwards the extension checks that the text is really there. It never overwrites text that changed since it was picked.

**Results** are shown as text only (never as HTML), so a result cannot run code in the extension. They belong to one connection: changing the address or the key clears them.

## Test it

```bash
npx playwright install chromium   # once
npm run test:extension
```

This loads the extension in a real Chromium against a small local stand-in for the API (`e2e-extension/fake-nextflow.ts`). No database or account is needed. Set `CHROMIUM_PATH` to use a Chromium that is already installed.
