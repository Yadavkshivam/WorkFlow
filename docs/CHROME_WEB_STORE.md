# Publishing the Chrome extension

Everything the Chrome Web Store asks for, ready to copy. What only you can do: the developer account (one payment, $5 when this was written), the address of your website, and pressing **Submit**. The requirements below were checked against Google's documentation on 31 December 2026 (sources at the end).

Replace `https://<domain>` with your website everywhere.

## Before you start

- [ ] The website is live on its own https address and `npm run check:env` passes.
- [ ] `https://<domain>/privacy` has no placeholders in square brackets and no "Template" banner (`NEXT_PUBLIC_LEGAL_*`, see `docs/DEPLOYMENT.md`, section 7). Google reads this page.
- [ ] You can sign in with a new account, build a tool and run it.

## 1. Make the zip

```bash
npm run extension:zip -- https://<domain>
```

It creates `dist/nextflow-extension-<version>.zip` and stops with a reason when something is wrong: an address that is not public https, a missing or wrongly sized icon, a key, code from the web. Every later upload needs a higher `version` in `chrome-extension/manifest.json`.

## 2. Create the developer account

1. Use a Google account you will keep: its email address can't be changed later. A separate one just for publishing is a good idea.
2. Turn on 2-Step Verification for it. Google requires that before you can publish.
3. Open the [developer dashboard](https://chrome.google.com/webstore/devconsole), accept the agreement and pay the registration fee.
4. On the **Account** page fill in the publisher name and contact email, and confirm the email. If the dashboard asks whether you are a trader (people in the EU can see your details then), answer for your own business.

## 3. Upload and fill in

**Add new item** > choose the zip > **Upload**.

**Do this now, before you submit:** the dashboard shows the extension's id (32 letters from a to p). Put it in `CHROME_EXTENSION_IDS` in the settings of your host and deploy again. Without it your website refuses to connect the store version, and the reviewers can't test it.

Then the tabs:

### Store listing

| Field | What to enter |
| --- | --- |
| Name | *NextFlow Apps* (comes from the manifest) |
| Summary | *Make your own AI tools and use them on any page: pick text or a picture, run a tool, and insert the answer.* (from the manifest, 107 of 132 characters) |
| Category | Tools (or Workflow & Planning) |
| Language | English |
| Store icon | `chrome-extension/icons/icon128.png` |
| Screenshots | the four `docs/chrome-web-store/screenshot-*.png` (1280x800), in their order |
| Small promo tile | `docs/chrome-web-store/promo-tile-440x280.png` |
| Homepage URL | `https://<domain>` |
| Support URL | `https://<domain>/docs#chrome` |
| Mature content | No |

Description:

```text
Describe a task you keep repeating, get your own AI tool for it, and use it on any web page.

HOW IT WORKS
• Make a tool: say in your own words what you have and what you want back. Try it, say what to change, and publish it.
• Use it on a page: select text or right-click a picture, choose NextFlow and your tool. The side panel opens with it filled in.
• Put the answer back: Insert places it where your cursor is. It never sends a message or a form for you.

EXAMPLES OF TOOLS YOU CAN MAKE
• Turn a quick note into a friendly, correct reply.
• Read the + and - numbers in a photo of your notes and work out the total. AI only reads the numbers; the sum is worked out exactly.
• Make questions with answers from a chapter.

GOOD TO KNOW
• You need a NextFlow account. There is a free plan with a monthly limit.
• You can close the panel while a tool is running. The last 20 results stay in your browser until you delete them.
• AI can make mistakes. Check important answers.

YOUR DATA
• The extension reads a page only when you ask it to: the text you selected, the picture you clicked, and the box you insert into.
• What you put in a tool, including that text or picture, is sent to NextFlow to run the tool. AI steps pass it on to an AI provider.
• Your connection, unfinished drafts and last results are kept in your browser. Disconnect deletes them.
• No ads, no tracking of the pages you visit, no selling of data. Privacy policy: https://<domain>/privacy#chrome
```

### Privacy

**Single purpose**

> Run the user's own NextFlow tools on the web page they are on: take the text or picture they pick, show the tool's answer in the side panel, and insert it into the page when they ask.

**Permission justifications**

| Permission | Reason to enter |
| --- | --- |
| `storage` | Keeps the connection to the user's NextFlow account, the list of their tools, unfinished drafts and their last 20 results in this browser. |
| `activeTab` | Reads the text the user selected or the picture they clicked, and inserts the answer into the box they are in. Only on the page where they clicked the extension's icon or menu item. |
| `scripting` | Runs the extension's own functions on that page to read the selected text or picture and to insert the answer. No script runs without a click, and none comes from the web. |
| `sidePanel` | The extension's interface is a side panel, so it stays open next to the page. |
| `contextMenus` | Adds "NextFlow" with the user's tools to the right-click menu for selected text, pictures and text boxes. |
| `identity` | Opens the sign-in window (`launchWebAuthFlow`) that connects the extension to the user's NextFlow account. It does not read the Google account. |
| Host permission `https://<domain>/*` | The extension's own service: lists the user's tools, runs them and gets the results. |
| Optional host permission `https://*/*` | Never granted at installation. When a picture or a part of a page belongs to another website, that website does not let the page share it. Chrome then asks the user for that single website, after they press a button. Which website that is can't be known beforehand. Disconnect gives all of them back. |

**Remote code:** *No, I am not using remote code.* All code is in the package; answers are shown as text only.

**Data usage.** Tick what the extension handles, also when it stays in the browser. The names in the dashboard can differ a little:

| Type of data | Answer | Why |
| --- | --- | --- |
| Personally identifiable information | Yes | Shows the email address or name of the connected account |
| Authentication information | Yes | The key of the connection, stored in the browser and sent to `https://<domain>` |
| Website content | Yes | The text and pictures the user picks, sent to run the tool; the title and address of that website are kept with the result in the browser |
| Personal communications | Yes, to be safe | A user may pick text from a message |
| Health, financial and payment information, location | No | Not asked for. A user can put anything in their own tool; that is website content |
| Web history, user activity | No | No list of visited pages, clicks or keys |

Then confirm all three statements: data is not sold to third parties, not used for anything unrelated to the single purpose, and not used for creditworthiness or lending. They are true for the code in this repository; the privacy page says the same, including Google's Limited Use statement.

**Privacy policy URL:** `https://<domain>/privacy`

### Distribution

Free. All regions, or the ones you serve. Choose **Unlisted** first when you want to try the store version with a few people; you can switch to **Public** later.

### Test instructions

Make an account for the reviewers on your website (a personal workspace, not a team), build and publish the two tools of the screenshots in it, and enter:

```text
Account: <email> / <password>   (made only for this review)
1. Click the NextFlow icon in the toolbar. In the side panel press Connect, sign in with the account above and press Connect on the page that opens.
2. Open any article. Select a sentence, right-click it, choose NextFlow > Rewriter. Choose a style and press Run.
3. Click in a text box on a page (for example a search box) and press Insert in the panel.
4. Right-click any photo, choose NextFlow > Profit Checker. If Chrome asks for access to the website of the photo, press Allow. Press Run.
5. The gear opens the settings, with Disconnect.
To see a tool being made: press Create in the panel and describe one.
```

The password goes into the dashboard only, never into this repository. Turn off email codes for that account, or reviewers can't sign in.

## 4. Submit

**Submit for review**. Uncheck automatic publishing if you want to do the steps below first; you then have 30 days to publish. Most reviews take a few days, but they can take weeks. The optional access to `https://*/*` may lead to a closer look; the reason above explains it.

## 5. After it is approved

1. Set `NEXT_PUBLIC_CHROME_STORE_URL` to the store page (`https://chromewebstore.google.com/detail/...`), and remove ids from `CHROME_EXTENSION_IDS` that you only used for testing. Run `npm run check:env`.
2. Build and deploy again. The homepage, docs and settings now link to the store.
3. Install it from the store in a clean Chrome profile and do the test instructions once yourself.

## Updates

Raise `version`, make a new zip, upload it under **Package** and submit again. When the extension starts to handle other data, change the privacy page, the listing and the Privacy tab first. Google wants people to be told.

## Pictures

The screenshots show the packaged extension in a real Chrome next to a small demo page, with made-up content. The AI's answers in them were simulated. The tile is drawn from `scripts/art/promo-tile.html`:

```bash
node scripts/art/render.mjs promo-tile.html docs/chrome-web-store/promo-tile-440x280.png 440 280
```

## Sources

- [Supplying images](https://developer.chrome.com/docs/webstore/images): 1 to 5 screenshots of 1280x800 or 640x400, promo tile 440x280, icon 128x128 with 96x96 artwork
- [Listing information](https://developer.chrome.com/docs/webstore/cws-dashboard-listing), [privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy), [publishing](https://developer.chrome.com/docs/webstore/publish/), [review](https://developer.chrome.com/docs/webstore/review-process), [preparing](https://developer.chrome.com/docs/webstore/prepare) (description of at most 132 characters), [registering](https://developer.chrome.com/docs/webstore/register)
- [Program policies](https://developer.chrome.com/docs/webstore/program-policies/policies) (2-Step Verification, single purpose, narrowest permissions), [Limited Use](https://developer.chrome.com/docs/webstore/program-policies/limited-use), [user data FAQ](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq), [changes of August 2026](https://developer.chrome.com/blog/cws-policy-updates-2026)

Not stated in the pages above and to be checked in the dashboard: the exact fee, the trader question, and the exact names of the data types.
