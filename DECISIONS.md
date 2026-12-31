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
| 36 | Calculate works with exact fractions (whole numbers over whole numbers, `BigInt`) instead of decimal.js | 100 / 3 * 3 is exactly 100, which no fixed number of decimals can promise, and nothing is added to the browser download. decimal.js is the reference in the tests |
| 37 | A dot is always the decimal point. Commas are accepted only where they group thousands or lakhs. "1.200,50", "1200,50", "0,500", "1 200", "10 kg", "5 lakh", "2k" and "40-" are refused with the value in the message | Each can mean two things, or needs a unit. A wrong total is worse than a question |
| 38 | "12%" is 0.12. In a formula, % after a value is a percentage, and the remainder when another value follows (10 % 3) | Both meanings are common; the rule has no overlap. (10 % (-3) needs the brackets) |
| 39 | "+40 -60" in one text counts as two numbers only when every number has its own sign; lines of a text count as a list | Anything else could be one badly read number |
| 40 | Adding or comparing two different currencies is an error; multiplying is allowed | $5 + ₹10 is never 15, but an amount times a rate is normal |
| 41 | A result is a JSON number when that is exact, otherwise text with all digits. Endless results (100 / 3) get 15 digits. round() rounds halves away from zero | A number in JSON silently loses digits after about 15 |
| 42 | Calculate reads form fields by `inputs.name`, and by the plain name when no connected field has it | AI-written formulas use both, and it can only mean one thing |
| 43 | On the canvas every platform step can be connected to every other by hand | The canvas silently refused all connections to and from the newer steps (AI structured output, condition, template and so on), so they could only be connected by the assistant |
| 44 | A form or output field called "image", "prompt" or "output" keeps its own handle | These were old handle names, and the value was lost on the way: a photo field named "image" arrived empty |
| 45 | Publishing gives the workflow the tool's name the first time, and later as long as both have the same name. The Create screen, which shows only one name, always does | Nobody has to look for "Photo Profit Loss" when the tool is called "Shop profit". A name somebody chose on purpose on the canvas is kept |
| 46 | A running step that has saved nothing for 2 hours is no longer kept alive | Without an end, a step that hangs would show "running" for ever |
| 47 | Pages name their own address (canonical, link preview) only when `APP_URL` is known while building | A wrong address, such as localhost, would take the page out of search results |
| 48 | Signed-in areas get a noindex header instead of a line in `robots.txt` | A page closed in robots.txt can still be listed by its address; the header is only seen when the page may be asked for |
| 49 | The examples on the homepage are written as things people could build, with one made-up tool | There are no customers or numbers to quote |
| 50 | The zip is made for one address and by our own small zip writer | People never type an address, Chrome asks for nothing extra, and it works on a Mac, Linux and Windows without a zip program |
| 51 | Files get into the zip by following what the extension loads, starting at the manifest | Developer files can't slip in, and a forgotten file stops the zip instead of breaking the extension |
| 52 | Optional access stays `https://*/*`; plain http websites were dropped (localhost stays for development, only outside the zip) | Which website a picture comes from can't be known beforehand. On http pages a pasted screenshot still works |
| 53 | Playwright went from 1.59 to 1.65 | CI installs the browser that belongs to it: Chromium 158 instead of 147, close to the 159 all tests ran on here |
| 54 | The store id has to be in `CHROME_EXTENSION_IDS` before submitting | The server refuses unknown ids, so reviewers could not connect |
| 55 | Changes waiting for autosave are saved at once when a run starts or the canvas closes | They were lost otherwise |
| 56 | Every change of the steps gives a workflow a new `revision`, and a save, Undo or Publish names the one it started from. `updatedAt` was not enough: it also changes with the name and with tidying up | Nobody overwrites work they have not seen. The browser chooses the new revision itself, so it knows its own save again when only the answer was lost |
| 57 | In a conflict the canvas asks: load the newer version, or keep mine. The two are not merged | Merging two versions of connected steps can give a workflow nobody meant |
| 58 | The canvas is saved with a plain request instead of a server action | Only that can still be sent while a page closes, and it says why it failed. Over 60 KB browsers don't send it, so they ask before leaving; the work is also kept in the tab |
| 59 | A run no longer replaces the steps on the canvas, it only shows its results on them | What was changed while it ran was lost |
| 60 | The website's Undo uses the version kept on the server, as the extension does. The steps no longer go to the Create screen | One way to undo, and keys in steps stay on the server. This replaces the last sentence of 32 |
| 61 | What the AI said a tool does is kept with the workflow. It becomes the description at the next publish, unless somebody wrote one since | The explanation was lost with every reload |
| 62 | Results, saved run state, inputs, review values and records are `json`, not `jsonb` | jsonb sorts keys by length. Nothing searches in these columns. Answers from before keep the sorted order |
| 63 | Viewers and the data export get HTTP steps with only the server's name: headers, bodies and the rest of the address are dots | A key can be in any of them. Whoever may edit a workflow sees everything, and Export JSON on the canvas has everything |
| 64 | Below 1024 px the menu is a drawer | At 768 px the menu left 512 px, too little for the tables |
| 65 | A person a full team has no seat for is written to the activity log, once a day | The owner did not hear that somebody could not get in |
| 66 | Requests that got no answer are repeated for as long as the page is open, more slowly | The run goes on at the server, so there is always something to wait for |
| 67 | `glob` is overridden with exactly 15.0.15, for Sentry's build plugin only | Every version Sentry allows has the hole, also in its newest release. From 15.0.16 on its source map filter breaks; a test runs what it uses. Remove the override when Sentry has its own fix |
| 68 | A text is cut before an emoji, not through it, and what is left of one anywhere else is dropped before it is stored | Half an emoji is no character: Postgres refuses it, and trying again never helps |
| 69 | The Reviewer reads the code while QA retests, instead of after | Saves hours; QA still reruns everything on the final commit |
| 70 | One Calculate step may use 100,000 numbers in all its lists together, each use counted, and a formula makes at most 5,000 | Limits per list or per formula multiply: four short lines asked for 625 million numbers and ended the process |
| 71 | One request is at most 4.3 MB and a file 3 MB, in one file for the website, the server and the extension, checked before sending. 413 is always final | Vercel refuses 4.5 MB before our code runs, in plain text. The clients took that for "signed out" or a wrong address and sent it again and again |
| 72 | What runs left on the steps is not saved or sent with the workflow, and `GET /api/execute` answers with the state of the steps, not the steps | A picture travelled up to four times, and an answer over 4.5 MB doesn't get through either. After running a few selected steps and a reload, only those show a result |
| 73 | What Clerk's webhook said about a person is kept for 30 days (`MembershipChange`), and a session token issued before it (`iat`) counts for nothing. A token without `iat` is taken for an old one | A token is valid for a minute without asking Clerk; in that minute an open tab wrote a removed member's row again, for good. Asking Clerk's API at every connect would not help with roles, and adds a way to fail |
| 74 | The extension names the version it shows when it takes a change back or publishes, and must; the canvas names it when publishing. The extension no longer sends a description | A colleague's unfinished change could go live unseen. The explanation is kept with the workflow (61), and the panel's copy could be older. This adds the extension to 56 |
| 75 | The migration behind 62 rewrites its tables in one go, with a `lock_timeout` of 10 seconds and a section in the guide, instead of copying in parts | It was never deployed, and the tables of a young installation are small. Giving up is better than making every request wait behind one long query |
| 76 | A repeat is recognised by an id made from the Idempotency-Key, not by the id of the claim | After a server error the claim is gone although the change was saved, and the repeat changed the draft again |
| 77 | The AI gets only the server of an HTTP address; login, path and query values are placeholders. Test values of form fields named like a key are hidden from Viewers and in the export | The path is the key of Slack and Zapier style webhooks. Hiding all test values would leave Viewers with forms they can't understand |
| 78 | The canvas reloads its page once, when it is closed, and shows the last 100 runs | After every save it loaded all steps with their pictures again |
| 79 | A local `npm test` without `TEST_DATABASE_URL` says that database tests are skipped | It was green without them |
| 80 | A filter in an address is read once and cleaned (`oneParam`); an unknown status is no filter | An address somebody edits or a bot tries is no reason for a crash page |
| 81 | Every date a person sees is in their own time zone, also a day without a time, and people are shown by name | The invoice pages still had UTC days and internal ids |
| 82 | A placeholder the AI moved is put back only for the same server; one that can't be put back means nothing is changed, and a dropped one gives a warning | Otherwise "[hidden-1]" would be saved as an address, or a key sent to another server |
