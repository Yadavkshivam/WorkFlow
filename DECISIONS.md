# Decisions

| # | Decision | Reason |
| --- | --- | --- |
| 1 | "Phases 1-8" are the eight numbered features agreed in chat (side panel, right-click, insert, connect, photos, create in panel, calculation, store release) | The request had a placeholder instead of a plan file |
| 2 | Work starts from `feature/describe-your-problem`; the PR goes into `development` | `development` has no published apps or extension yet. The PR therefore also contains the earlier unmerged work |
| 3 | Phase 0 was added: fix the problems already known | The brief allows no known open bugs |
| 4 | The Web Store submission is prepared, not made | It needs the owner's paid developer account |
| 5 | Tests use a simulated Groq and a test sign-in | No Groq key or Clerk access is available here; real services are listed as unverified |
| 6 | The toolbar icon calls `sidePanel.open()` itself instead of Chrome's "open on click" setting | Only a click the extension handles gives it access to the page in front (activeTab), so no broad site permission is needed |
| 7 | Runs are kept as small records in `chrome.storage.local`; a request waiting for confirmation is kept in the Cache API, as the exact text | Photos would overflow the 10 MB of extension storage, and a repeat with the same Idempotency-Key must be identical letter for letter |
| 8 | A start that could not be confirmed for 23 hours is not repeated; the user is told to look in NextFlow | The server forgets keys after 24 hours, so a later repeat could start a second run |
| 9 | Changing the address or key clears tools and results | They may belong to another workspace |
| 10 | Results over 300 KB are read from NextFlow again instead of being kept | 20 results always fit in the browser's limit |
| 11 | Extension tests click the real icon through Chrome's debugging protocol and use a copy with local host access for the rest | Permission prompts can't be answered in a test; the shipped manifest is tested too |
| 12 | The right-click menu lists the first 20 tools that take text, in sidebar order; the rest open in the panel with the text waiting | A menu that needs scrolling is hard to use, and a fixed order lets people learn where a tool is |
| 13 | The menu also shows in text boxes without a selection | The answer can then go in at the cursor (phase 3) |
| 14 | One-line text fields are shown as a growing box in the extension | Selected text keeps its line breaks; Enter still sends the form |
| 15 | Insert goes to the box the cursor is in on the page in front; only when there is none, to the box the text came from | One rule people can predict, and it never changes a page they are not looking at |
| 16 | Rich editors get the answer as a plain-text paste; inputs and textareas get `execCommand('insertText')` | Tried with Slate, Lexical, Draft.js, ProseMirror and Quill: typing by command changed Slate's page but not its text, and lost line breaks in Lexical and Draft.js. All five take the paste |
| 17 | When access to a page is gone, the panel asks for a click on the NextFlow icon instead of a permission for the site | The click gives access to that page only. A site permission is asked for only for a frame of another website, where the click does not help |
| 18 | A Chrome connection is a row in `WorkspaceApiKey` with a `userId`; keys without one stay workspace API keys | One place checks every key, and existing keys keep working without a change |
| 19 | The person's membership and role are read again on every request with their connection | It ends at once when they leave or become a Viewer, and works again when their role comes back |
| 20 | In production, people in teams can connect only when `CLERK_WEBHOOK_SIGNING_SECRET` is set | Without that webhook NextFlow never hears that someone left, and their Chrome would keep working |
| 21 | Chrome connections are refused by the MCP endpoint | They are made for the extension; AI clients use an API key and see only apps opened to them |
| 22 | A code is deleted by the first attempt to use it, also one with a wrong secret, and a new code replaces the person's earlier one | Nothing can be tried twice, and no used codes pile up |
| 23 | 10 browsers per person and workspace; the one not used for longest makes room | Nobody gets stuck on a limit because of old computers |
| 24 | The connect window is run by the background, not the panel | Closing the panel while signing in would otherwise lose the answer |
| 25 | A run gets the id of the claim on its Idempotency-Key, instead of a hash of the key | A repeat after a crash finds the run, while a key reused after 24 hours or after a 5xx still starts a new one |
| 26 | "Also use it in the Chrome extension" became "Also let other systems run it", off by default | Connected people see every published tool; opening a tool to all API keys is a separate matter. Tools that had it keep it |
| 27 | Every picture is drawn again in the browser, also a small one | That is what removes the place and other data a camera stores. Animated GIFs become their first frame |
| 28 | See-through parts of a picture become white | They would turn black in a JPEG, and many AI models see black too |
| 29 | A file that can't be used has to be replaced or removed before Run works | Otherwise an optional picture would be left out without the person noticing |
| 30 | The website's forms make pictures smaller with the extension's own file (`chrome-extension/picture.js`) | One tested piece of code; a phone photo over 4 MB now works on the website too |
| 31 | Pictures of another website are read by the extension after Chrome's own question for that one website | Pages may show them but not read them. A permission for all websites would be needed otherwise |
| 32 | The extension gets a draft without its graph; the version before the last AI change is kept in `Workflow.undo` | Steps can hold keys of other services. Any other change to the workflow clears it, so Undo never overwrites work done elsewhere. The website keeps its own undo |
| 33 | In `/api/public/builder` a conflict is answered with 422, and AI errors too | 409 already means "the first request is still being worked on", and a stored 422 gives a repeat the same clear answer without a second AI request |
| 34 | Unfinished drafts are listed per browser, at most 10 | The tools themselves are in NextFlow under Workflows. Nothing is deleted when one leaves the list |
| 35 | A new version published from the Create screen keeps the tool's icon, layout and (when there is no new one) description | The screen doesn't show them, and they were reset without telling anyone |
