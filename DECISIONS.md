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
