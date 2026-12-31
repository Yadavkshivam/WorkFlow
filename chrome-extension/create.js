// Describe a problem, try the tool that comes out, change it in words, publish
// it: the Create screen of NextFlow (ProblemBuilder.tsx) in the panel.
import { getDraftView, getTry, insist, publishDraft, startTry, undoChange } from './api.js';
import { TOO_BIG, isTooBig } from './limits.js';
import { addDraft, ask, deleteDraft, followDrafts, loadDrafts, updateDraft } from './drafts.js';
import { $, el } from './dom.js';
import { buildForm, collectValues, moveValues, showFieldErrors } from './form.js';
import { renderResult } from './result.js';
import { getSettings } from './store.js';

const POLL_MS = 1200;
const SAVE_TYPING_MS = 250;

// Starting points only: any problem, in any language, works.
const EXAMPLES = [
  ['Shopkeeper', 'I take a photo of my daily notes. Numbers with + are money I earned and numbers with - are money I spent. Tell me my total profit or loss.'],
  ['Student', 'I give a paragraph and choose professional, simple or English. Rewrite the paragraph in that style and keep the meaning the same.'],
  ['Teacher', 'I paste a chapter. Make 10 questions with answers, from easy to hard.'],
  ['Farmer', 'I upload a photo of my mandi receipt. Show the crop, weight, rate, deductions and the amount I should get.'],
];

// What the AI said it does. A draft kept by an older version has it beside the view.
const summaryOf = (draft) => draft.view?.summary ?? draft.summary;
const nameOf = (draft) => draft.view?.published?.name ?? (draft.name || draft.view?.name || 'New tool');

/**
 * `ui` is what the panel offers: view(), showView(name), showMessage(text),
 * pickSelection(field) and openPublished(slug).
 */
export function setUpCreate(ui) {
  let drafts = [];
  let open = null; // the id of the draft that is shown
  let shown = ''; // which draft and turn the boxes are filled for
  let busy = ''; // 'undo' or 'publish' while that is going on
  // The form of step 2 for each draft, kept while the panel is open.
  const tries = new Map(); // draft id -> { app, element, target, running, result }

  const current = () => drafts.find((draft) => draft.id === open);
  const reload = async () => (drafts = await loadDrafts());

  // Only while the person is still looking at that draft.
  const say = (id, text) => open === id && ui.view() === 'draftView' && ui.showMessage(text);

  // ── The list ─────────────────────────────────────────────────────────────
  function renderList() {
    const unfinished = drafts.filter((draft) => draft.touched);
    $('showCreate').textContent = unfinished.some((draft) => draft.pending) ? 'Create (working…)' : 'Create';
    $('unfinished').hidden = unfinished.length === 0;
    $('draftList').replaceChildren(
      ...unfinished.map((draft) =>
        el('li', {}, [
          el('button', { class: 'card', type: 'button', onclick: () => openDraft(draft.id) }, [
            el('strong', { text: nameOf(draft) }),
            el('span', { class: draft.error ? 'error' : 'muted', text: draft.pending ? 'Working on it…' : draft.error || summaryOf(draft) || draft.request || 'Not published yet' }),
          ]),
        ])
      )
    );
  }

  async function showCreate() {
    ui.showView('createView');
    await reload();
    renderList();
    $('problem').value = (await chrome.storage.local.get('newRequest')).newRequest ?? '';
    $('problem').focus();
  }

  // ── One draft ────────────────────────────────────────────────────────────
  // In a panel that is closed meanwhile, the draft waits where it was left.
  async function openDraft(id) {
    open = id;
    shown = '';
    ui.showView('draftView');
    await reload();
    render();
    $('title').focus();
    // It may have been changed on the website since.
    const draft = current();
    if (!draft?.workflowId || draft.pending) return;
    try {
      const view = await insist(async () => getDraftView(await getSettings(), draft.workflowId));
      await updateDraft(id, (now) => (now.pending ? null : { view, error: now.view ? now.error : '' }));
    } catch (error) {
      const gone = error.kind === 'gone' && 'This tool no longer exists in NextFlow.';
      if (gone || !draft.view) await updateDraft(id, { error: gone || error.message });
      else say(id, error.message);
    }
  }

  /** Goes on with the changes to a published tool, or starts some. */
  async function improve(app) {
    await reload();
    const draft = drafts.find((item) => item.workflowId === app.workflowId) ?? (await addDraft({ workflowId: app.workflowId, name: app.name }));
    await openDraft(draft.id);
  }

  function tryFor(draft) {
    const app = { name: nameOf(draft), fields: draft.view.fields };
    const known = tries.get(draft.id);
    if (known && JSON.stringify(known.app.fields) === JSON.stringify(app.fields)) return known;
    const element = buildForm(app, ui.pickSelection, 'try');
    if (known) moveValues(known.app, known.element, app, element); // what was filled in and still fits
    const form = { app, element, target: null, running: false };
    tries.set(draft.id, form);
    return form;
  }

  function render() {
    if (ui.view() !== 'draftView') return;
    const draft = current();
    if (!draft) {
      if (!busy) void showCreate(); // removed here or in another window
      return;
    }
    const { view, pending } = draft;
    const form = view && tryFor(draft);
    const working = Boolean(pending || busy || form?.running);

    $('title').textContent = nameOf(draft);
    const status = pending ? draft.note || 'Working on it… this can take a minute. You can close the panel meanwhile.' : !view && !draft.error && draft.workflowId ? 'Opening…' : '';
    if ($('draftStatus').textContent !== status) $('draftStatus').textContent = status;
    if ($('draftError').textContent !== draft.error) $('draftError').textContent = draft.error;

    $('draftReady').hidden = $('publishForm').hidden = !view;
    $('changeForm').hidden = $('changeTitle').hidden = !view && Boolean(draft.workflowId);
    $('changeTitle').textContent = view ? '3. Not right? Say what to change' : 'Describe your problem';
    $('changeLabel').textContent = view ? 'Use your own words. It can see your last try.' : 'Use your own words, in any language.';
    $('changeButton').textContent = pending ? 'Working on it…' : view ? 'Change it' : 'Build it for me';
    $('changeButton').className = view ? 'secondary' : 'primary';
    for (const id of ['changeButton', 'undoChange', 'change', 'toolName', 'removeDraft']) $(id).disabled = working;
    $('undoChange').hidden = !view?.canUndo;
    $('removeDraft').hidden = !draft.touched;

    // Boxes are filled once per answer, so nothing changes under the person's hands.
    if (shown !== `${draft.id} ${draft.turn}`) {
      shown = `${draft.id} ${draft.turn}`;
      $('change').value = draft.request;
      $('toolName').value = draft.name;
      $('breaking').hidden = $('newer').hidden = true;
      $('tryResult').replaceChildren();
      if (form) form.result = null;
      if (draft.runId && form && !form.running) void followTry(draft.id, draft.runId);
    }
    if (!view) return;

    $('draftSummary').textContent = summaryOf(draft);
    $('draftSummary').hidden = !summaryOf(draft);
    $('draftSteps').replaceChildren(...view.steps.map((step) => el('li', { text: step.label === step.does ? step.label : `${step.label} · ${step.does}` })));
    $('draftProblem').hidden = view.problems.length === 0;
    if (!form.element.isConnected) $('trySlot').replaceChildren(form.element);
    $('tryButton').disabled = working || view.problems.length > 0;
    $('tryButton').textContent = form.running ? 'Working…' : 'Try it';
    $('publishTitle').textContent = view.published ? '4. Publish the update' : '4. Publish it';
    $('publishButton').textContent = busy === 'publish' ? 'Publishing…' : view.published ? 'Publish the update' : 'Publish';
    $('publishButton').disabled = working || view.problems.length > 0;
    renderTry(form);
  }

  // ── Trying ───────────────────────────────────────────────────────────────
  function renderTry({ result, running }) {
    if (!result || running) return $('tryResult').replaceChildren();
    if ($('tryResult').dataset.run === result.runId && $('tryResult').hasChildNodes()) return;
    $('tryResult').dataset.run = result.runId;
    $('tryResult').replaceChildren(
      el('h3', { text: 'Result' }),
      result.status === 'success' ? renderResult(result.result) : el('p', { class: 'error', text: result.error ?? 'It did not finish. Try again.' }),
      el('p', { class: 'muted', text: 'AI can make mistakes. Check numbers and facts before you rely on them.' })
    );
  }

  async function startATry() {
    const { id, workflowId } = current();
    const form = tries.get(id);
    if (form.running) return;
    form.running = true; // before anything is awaited: a double click is one try
    ui.showMessage('');
    render();
    try {
      const values = await collectValues(form.app, form.element);
      if (!values) return say(id, 'Some fields need attention.');
      const body = JSON.stringify({ inputs: values });
      if (isTooBig(body)) throw new Error(TOO_BIG);
      const key = crypto.randomUUID();
      const runId = await insist(async () => startTry(await getSettings(), workflowId, { key, body }));
      await updateDraft(id, { runId, touched: true });
      form.running = false;
      await followTry(id, runId);
    } catch (error) {
      if (error.fieldErrors) showFieldErrors(form.element, error.fieldErrors);
      say(id, error.fieldErrors ? 'Some fields need attention.' : error.message);
    } finally {
      form.running = false;
      render();
    }
  }

  async function followTry(id, runId) {
    const form = tries.get(id);
    form.running = true;
    render();
    try {
      for (;;) {
        const run = await insist(async () => getTry(await getSettings(), runId), 6);
        if (run.status !== 'running' && run.status !== 'partial') {
          form.result = run;
          break;
        }
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      }
    } catch (error) {
      say(id, `The result could not be loaded. ${error.message}`);
    }
    form.running = false;
    render();
  }

  // ── Changing, taking back, publishing ────────────────────────────────────
  // One of these at a time, with what goes wrong shown.
  async function during(what, work) {
    if (busy) return;
    busy = what;
    ui.showMessage('');
    $('newer').hidden = true;
    const draft = current();
    render();
    try {
      await work(draft);
    } catch (error) {
      if (error.kind === 'changed' && open === draft.id) offerNewer(draft.id, error.message);
      else say(draft.id, error.message);
    }
    busy = '';
    render();
  }

  // Changed on the canvas, on the website or by somebody else: nothing is done
  // to a version the person has not seen.
  function offerNewer(id, text) {
    const openNewer = async () => {
      $('newer').hidden = true;
      try {
        const view = await insist(async () => getDraftView(await getSettings(), drafts.find((draft) => draft.id === id).workflowId));
        // What is in the boxes stays, also when it was typed a moment ago.
        const typed = { request: $('change').value, name: $('toolName').value };
        await updateDraft(id, (now) => ({ ...typed, view, runId: null, error: '', turn: now.turn + 1 }));
        await reload();
        render();
        $('title').focus();
      } catch (error) {
        say(id, error.message);
      }
    };
    $('newer').replaceChildren(el('p', { text: `${text} Look at it before you go on.` }), el('button', { type: 'button', class: 'secondary', text: 'Open the newer version', onclick: openNewer }));
    $('newer').hidden = false;
    $('newer').scrollIntoView({ block: 'nearest' });
  }

  const undo = () =>
    during('undo', async ({ id, workflowId, view: seen }) => {
      const key = crypto.randomUUID();
      const view = await insist(async () => undoChange(await getSettings(), workflowId, { key, revision: seen.revision }));
      await updateDraft(id, (now) => ({ view, history: now.history.slice(0, -1), runId: null, error: '', turn: now.turn + 1 }));
      await reload();
    });

  const publish = (acknowledgeBreaking = false) =>
    during('publish', async ({ id, workflowId, view: seen }) => {
      const name = $('toolName').value.trim();
      if (!name) {
        $('toolName').disabled = false;
        $('toolName').focus();
        throw new Error('Give it a name first.');
      }
      clearTimeout(timers.name);
      $('breaking').hidden = true;
      const key = crypto.randomUUID();
      const body = JSON.stringify({ name, acknowledgeBreaking, revision: seen.revision });
      const { breaking, view } = await insist(async () => publishDraft(await getSettings(), workflowId, { key, body }));
      if (breaking) {
        $('breaking').hidden = false;
        $('breaking').replaceChildren(
          el('p', { text: 'People already use this. The new form is different:' }),
          el('ul', {}, breaking.map((text) => el('li', { text }))),
          el('button', { type: 'button', class: 'secondary', text: 'Publish anyway', onclick: () => publish(true) })
        );
        return;
      }
      await deleteDraft(id);
      tries.delete(id);
      await ui.openPublished(view.published.slug);
    });

  // Typing is kept as well, a moment after each letter.
  const timers = {};
  const saveSoon = (what, save) => {
    clearTimeout(timers[what]);
    timers[what] = setTimeout(save, SAVE_TYPING_MS);
  };
  const saveField = (field) => (event) => {
    const id = open;
    const { value } = event.target;
    saveSoon(field, () => updateDraft(id, { [field]: value, touched: true }));
  };
  const tooShort = (text) => (text.length < 3 ? 'Describe it in a few words first.' : '');

  // ── Wiring ───────────────────────────────────────────────────────────────
  $('examples').replaceChildren(
    ...EXAMPLES.map(([who, text]) => {
      const choose = () => {
        $('problem').value = text;
        $('problem').dispatchEvent(new Event('input'));
        $('problem').focus();
      };
      return el('li', {}, [el('button', { class: 'card', type: 'button', onclick: choose }, [el('strong', { text: who }), el('span', { class: 'muted', text })])]);
    })
  );
  $('showCreate').addEventListener('click', showCreate);
  $('problem').addEventListener('input', () => saveSoon('new', () => chrome.storage.local.set({ newRequest: $('problem').value })));
  let creating = false;
  $('newForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const request = $('problem').value.trim();
    ui.showMessage(tooShort(request));
    if (creating || tooShort(request)) return;
    creating = true; // before anything is awaited: a double click makes one tool
    clearTimeout(timers.new);
    try {
      const { id } = await addDraft({ request, touched: true });
      await chrome.storage.local.set({ newRequest: '' });
      await ask(id, request);
      await openDraft(id);
    } finally {
      creating = false;
    }
  });
  $('changeForm').addEventListener('submit', async (event) => {
    event.preventDefault();
    const request = $('change').value.trim();
    ui.showMessage(tooShort(request));
    const draft = current();
    if (tooShort(request) || draft.pending || busy) return;
    clearTimeout(timers.request);
    const { result } = tries.get(draft.id) ?? {};
    await ask(draft.id, request, result?.runId);
  });
  $('change').addEventListener('input', saveField('request'));
  $('toolName').addEventListener('input', saveField('name'));
  $('undoChange').addEventListener('click', undo);
  $('tryForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void startATry();
  });
  $('publishForm').addEventListener('submit', (event) => {
    event.preventDefault();
    void publish();
  });
  $('removeDraft').addEventListener('click', async () => {
    await deleteDraft(open);
    await showCreate();
  });

  return {
    showCreate,
    improve,
    /** The form of step 2, for text and pictures from a page. */
    form: () => tries.get(open),
    async onChanged() {
      await reload();
      renderList();
      render();
      await followDrafts();
    },
    /** Another connection, or the panel was just opened. Returns true when it opened a draft that is being worked on. */
    async start({ mayOpen }) {
      tries.clear();
      open = null;
      await reload();
      renderList();
      await followDrafts();
      const going = drafts.find((draft) => draft.pending);
      if (going && mayOpen) await openDraft(going.id);
    },
  };
}
