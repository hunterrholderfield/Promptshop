import { journey } from './motion.js';

// Only a plain browser lacks window.bg; the packaged app never reaches this import.
if (!window.bg) await import('./mock.js');

const bg = window.bg;
const $ = (id) => document.getElementById(id);
const body = document.body;
const promptEl = $('prompt');
const content = $('content');
const picture = $('picture');
const motion = $('motion');

const EXAMPLES = [
  'A laundromat at 2 am, one dryer still turning, rain on the front window',
  'Inside a split pomegranate, lit from behind, close enough to see the membranes',
  'A night market in Taipei just after rain, steam coming off the griddles',
  'The view from a submersible as it reaches a field of deep sea vents',
];
const LEAD = ['chatgpt', 'claude'];

let state = null;
let view = 'loading';
let look = 'photo';
let screenId = null;
let item = null;          // the picture on show
let problem = null;       // message from the last failed generation
let install = null;       // { file, done, total } while the on-device engine downloads
let installProblem = null;
let installRun = 0;
let openProvider = null;  // id of the provider page on show
let running = null;       // the generation in flight, including one being cancelled
let onInstall = () => {}; // set by whichever view shows the download
let onProgress = () => {};
let leave = () => {};     // cleanup for the current view
let resume = null;        // where Models goes back to, when that is not the prompt

/* ---------- helpers ---------- */

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'text') node.textContent = value;
    else if (key in node && key !== 'form' && key !== 'list') node[key] = value;
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
const messageOf = (error) => error?.message || 'Something went wrong. Try again.';
const say = (text) => { $('live').textContent = ''; requestAnimationFrame(() => { $('live').textContent = text; }); };
const provider = (id) => state.providers.find((p) => p.id === id);
const modelsOf = (p, role) => (role === 'painter' ? p.paintModels : p.directModels) || [];
const canPaint = () => Boolean(state.painter);
const paintsHere = () => state.painter?.provider === 'local';
const rolesInUse = (p) => ['painter', 'director'].filter((role) => state[role]?.provider === p.id);

function modelName(role) {
  const chosen = state[role];
  if (!chosen) return null;
  const p = provider(chosen.provider);
  return (p && modelsOf(p, role).find((m) => m.id === chosen.model)?.name) || chosen.model;
}
function gb(bytes) {
  const n = (bytes || 0) / 1e9;
  return n >= 1 ? `${n.toFixed(1)} GB` : `${Math.round(n * 1000)} MB`;
}
function clock(seconds) {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
}

function show(name, nodes, focus) {
  leave();
  leave = () => {};
  onInstall = () => {};
  onProgress = () => {};
  const from = view;
  view = name;
  body.dataset.view = name;
  body.classList.remove('idle');
  body.toggleAttribute('data-first', !canPaint());
  promptEl.readOnly = name === 'working';
  if (name !== 'result' && name !== 'edit') { picture.hidden = true; picture.removeAttribute('src'); }
  // A new picture rises over the last frame of the journey, so that frame stays up behind it.
  motion.hidden = name !== 'working' && !(name === 'result' && from === 'working');
  const opener = $('history-open');
  opener.hidden = name !== 'prompt' || !state.items.length;
  opener.textContent = `Previous backgrounds (${state.items.length})`;
  content.replaceChildren(...[nodes].flat().filter(Boolean));
  content.scrollTop = 0;
  sizePrompt();
  drawUpdate();
  if (focus) focus.focus({ preventScroll: true });
}

function sizePrompt() {
  const n = promptEl.value.length;
  body.dataset.length = n > 170 ? 'long' : n > 48 ? 'mid' : 'short';
}

/** Keeps the chosen models valid if the main process left a gap. */
async function fillChoices() {
  const pick = (role) => {
    const p = state.providers.find((q) => q.connected && modelsOf(q, role).length);
    return p && { provider: p.id, model: modelsOf(p, role)[0].id };
  };
  if (!state.painter) {
    const painter = pick('painter');
    if (painter) state = await bg.choose({ painter });
  }
}

/* ---------- connecting ---------- */

function providerButton(p) {
  const tag = rolesInUse(p).length ? 'In use' : p.connected ? 'Connected' : p.can.paint ? 'Makes pictures' : 'Writes the scene only';
  return h('li', {}, h('button', { type: 'button', className: 'provider', 'data-provider': p.id, onclick: () => showProvider(p.id) },
    h('span', { className: 'name', text: p.name }),
    h('span', { className: p.connected ? 'tag on' : 'tag', text: tag }),
    h('span', { className: 'role', text: p.tagline })));
}

const ordered = () => [...state.providers].sort((a, b) => {
  const rank = (p) => (LEAD.includes(p.id) ? LEAD.indexOf(p.id) : LEAD.length);
  return rank(a) - rank(b);
});

function showConnect(note) {
  const writers = state.providers.filter((p) => p.connected && p.can.direct && !p.can.paint);
  if (canPaint()) return showModels(note);
  if (writers.length) return showPainterStep(writers.at(-1));

  const title = h('h1', { tabIndex: -1, text: 'Connect a model to begin' });
  show('connect', [
    h('div', { className: 'panel-head' }, h('div', {}, title,
      h('p', { className: 'soft', text: 'A picture maker is the one thing you need. Claude and a ChatGPT sign-in write a detailed scene from your words, and need a picture maker alongside.' }))),
    note && h('p', { className: 'bad', role: 'alert', text: note }),
    h('ul', { className: 'providers' }, ordered().map((p) => providerButton(p))),
  ], title);
}

function showPainterStep(writer) {
  const painters = ordered().filter((p) => p.can.paint && !p.connected);
  const local = state.local.supported ? painters.find((p) => p.id === 'local') : null;
  const first = local || painters.find((p) => p.id === (writer.id === 'chatgpt' ? 'openai' : 'gemini')) || painters.find((p) => p.auth === 'key');
  const rest = painters.filter((p) => p !== first && (p.id !== 'local' || state.local.supported));
  const why = local
    ? `Free, private and needs no account. It is a ${gb(state.local.bytesNeeded)} download, once.`
    : 'Uses a key from your account there. You pay them for each picture.';
  const title = h('h1', { tabIndex: -1, text: `${writer.name} is connected. Now choose what makes the picture.` });
  show('connect', [
    h('div', { className: 'panel-head' }, h('div', {}, title,
      h('p', { className: 'soft', text: `${writer.name} will write the scene from your words. One of these turns it into a picture.` }))),
    first && h('div', { className: 'row' },
      h('button', { type: 'button', className: 'btn main', 'data-provider': first.id, onclick: () => showProvider(first.id), text: local ? 'Make pictures on this computer' : `Connect ${first.name}` }),
      h('p', { className: 'soft', text: why })),
    h('ul', { className: 'providers' }, rest.map((p) => providerButton(p))),
    h('p', {}, h('button', { type: 'button', className: 'plain', text: `Manage ${writer.name}`, onclick: () => showProvider(writer.id) })),
  ], title);
}

function modelOptions(role) {
  const chosen = state[role];
  const options = [];
  if (role === 'director') options.push(h('option', { value: '', text: 'Nothing. Use my words as they are', selected: !chosen }));
  for (const p of ordered().filter((q) => q.connected && modelsOf(q, role).length)) {
    options.push(h('optgroup', { label: p.name }, modelsOf(p, role).map((m) => h('option', {
      value: JSON.stringify({ provider: p.id, model: m.id }), text: `${m.name} (${p.name})`,
      selected: chosen?.provider === p.id && chosen.model === m.id,
    }))));
  }
  return options;
}

/** A menu that switches the model as soon as one is picked. `tell(text, failed)` reports how it went. */
function modelSelect(role, id, tell, changed = () => {}) {
  const select = h('select', { id }, modelOptions(role));
  select.addEventListener('change', async () => {
    try {
      state = await bg.choose({ [role]: select.value ? JSON.parse(select.value) : null });
      tell(role === 'director' && !state.director ? 'Your words are used as they are.' : `Now using ${modelName(role)}.`, false);
      changed();
    } catch (error) {
      select.replaceChildren(...modelOptions(role));
      tell(messageOf(error), true);
    }
  });
  return select;
}

/** Leaves the model screens for wherever they were opened from. */
function finishModels() {
  if (!resume) return showPrompt();
  const back = resume;
  resume = null;
  return back();
}

function showModels(note) {
  const title = h('h1', { tabIndex: -1, text: 'Models and connections' });
  const status = h('p', { role: 'status', text: typeof note === 'string' ? note : '' });
  const tell = (text, failed) => { status.className = failed ? 'bad' : ''; status.textContent = text; };
  // The menus and the list say the same thing, so a change in one is shown in the other.
  const connections = h('ul', { className: 'providers short' });
  const list = () => connections.replaceChildren(...ordered().filter((p) => p.connected).map((p) => providerButton(p)));
  list();
  const others = ordered().filter((p) => !p.connected);
  show('connect', [
    h('div', { className: 'panel-head' }, title, h('button', { type: 'button', className: 'btn main', text: 'Done', onclick: finishModels })),
    h('div', { className: 'choices' },
      h('div', {}, h('label', { htmlFor: 'painter', text: 'Makes the picture' }), modelSelect('painter', 'painter', tell, list)),
      h('div', {}, h('label', { htmlFor: 'director', text: 'Writes the scene' }), modelSelect('director', 'director', tell, list))),
    status,
    h('h2', { text: 'Your connections' }),
    connections,
    others.length > 0 && h('h2', { className: 'more-head', text: 'Connect another' }),
    others.length > 0 && h('ul', { className: 'providers short' }, others.map((p) => providerButton(p))),
  ], title);
}

/** After any connection: go wherever the person still has something to do. */
async function afterConnect(id, wasReady) {
  await fillChoices();
  const p = provider(id);
  if (canPaint() && !wasReady) { say(`${p.name} is connected.`); return finishModels(); }
  if (!canPaint()) return showConnect();
  showProvider(id);
  say(`${p.name} is connected.`);
}

/** What a connected service is doing now, with a button for each job it could take over. */
function useRows(p) {
  const jobs = [['painter', 'Makes your pictures', 'Use for pictures'], ['director', 'Writes your scenes', 'Use to write the scene']];
  const error = h('p', { className: 'bad', role: 'alert' });
  const rows = jobs.filter(([role]) => modelsOf(p, role).length).map(([role, now, offer]) => {
    if (state[role]?.provider === p.id) return h('p', {}, h('strong', { text: 'In use. ' }), `${now} with ${modelName(role)}.`);
    const button = h('button', { type: 'button', className: role === 'painter' ? 'btn main' : 'btn', text: offer, onclick: async () => {
      button.disabled = true;
      try {
        state = await bg.choose({ [role]: { provider: p.id, model: modelsOf(p, role)[0].id } });
        finishModels();
        say(`Now using ${modelName(role)}.`);
      } catch (e) { error.textContent = messageOf(e); button.disabled = false; }
    } });
    return h('div', { className: 'row' }, button, state[role] && h('span', { className: 'soft', text: `instead of ${modelName(role)}` }));
  });
  return rows.length > 0 && h('div', { className: 'form uses' }, rows, error);
}

/** `renew` asks for a new key or sign-in while the present one goes on working. */
function showProvider(id, { renew = false } = {}) {
  const p = provider(id);
  const ready = p.connected && !renew;
  const title = h('h1', { tabIndex: -1, text: p.auth === 'local' ? 'Make pictures on this computer' : renew ? `Change how ${p.name} is connected` : p.connected ? p.name : p.auth === 'endpoint' ? 'Connect your own server' : `Connect ${p.name}` });
  const back = h('button', { type: 'button', className: 'plain', text: 'Back', onclick: () => (renew ? showProvider(id) : showConnect()) });
  const head = h('div', { className: 'panel-head' }, h('div', {}, title, (p.can.paint || p.connected) && h('p', { className: 'soft', text: p.tagline })), back);
  const form = p.auth === 'local' ? localForm(p) : ready ? connectedForm(p) : p.auth === 'oauth' ? oauthForm(p) : keyForm(p);
  openProvider = id;
  show('provider', [head, ready && useRows(p), form.node], form.focus || title);
  leave = form.leave || leave;
  onInstall = form.onInstall || onInstall;
}

function writerNote(p) {
  if (p.can.paint) return null;
  if (p.id === 'chatgpt') {
    return h('p', {}, 'Signing in with a ChatGPT plan covers writing the scene, not making the picture. For pictures from OpenAI, ',
      h('button', { type: 'button', className: 'plain', text: 'connect OpenAI with a key', onclick: () => showProvider('openai') }), '.');
  }
  return h('p', { text: `${p.name} turns your words into a detailed scene. It cannot make pictures.${canPaint() ? '' : ' You will choose a picture maker next.'}` });
}

function connectedForm(p) {
  const error = h('p', { className: 'bad', role: 'alert' });
  const drop = h('button', { type: 'button', className: 'btn', text: 'Disconnect', onclick: async () => {
    drop.disabled = true;
    try {
      state = await bg.disconnect(p.id);
      await fillChoices();
      showConnect(canPaint() ? `${p.name} is disconnected.` : null);
    } catch (e) { error.textContent = messageOf(e); drop.disabled = false; }
  } });
  const renew = h('button', { type: 'button', className: 'btn', onclick: () => showProvider(p.id, { renew: true }),
    text: p.auth === 'oauth' ? 'Use a different account' : p.auth === 'endpoint' ? 'Change address or key' : 'Use a different key' });
  return { node: h('div', { className: 'form' },
    h('p', { text: p.account ? `Signed in as ${p.account.email || p.account}.` : 'Connected and ready to use.' }), error,
    h('div', { className: 'row' }, renew, drop)) };
}

/** Shared by key, endpoint and browser sign-in: runs connect and reports back in place. */
function connector(p, { error, busy, invalid }) {
  let run = 0;
  let active = false;
  const stop = () => {
    if (!active) return;
    run++; active = false;
    bg.cancelConnect();
    busy(false);
  };
  const start = async (args) => {
    const mine = ++run;
    const wasReady = canPaint();
    active = true;
    error.textContent = '';
    invalid?.(false);
    busy(true);
    try {
      const next = await bg.connect({ provider: p.id, ...args });
      state = next;
      if (mine !== run) return;
      active = false;
      await afterConnect(p.id, wasReady);
    } catch (e) {
      if (mine !== run) return;
      active = false;
      busy(false);
      error.textContent = messageOf(e);
      invalid?.(true);
    }
  };
  return { start, stop };
}

function keyForm(p) {
  const endpoint = p.auth === 'endpoint';
  const error = h('p', { className: 'bad', role: 'alert', id: 'connect-error' });
  const key = h('input', { id: 'key', type: 'password', autocomplete: 'off', spellcheck: false, placeholder: p.keyHint || '', 'aria-describedby': 'connect-error key-note', required: !endpoint });
  const url = endpoint && h('input', { id: 'url', type: 'text', inputMode: 'url', autocomplete: 'off', spellcheck: false, placeholder: 'http://localhost:1234/v1', 'aria-describedby': 'connect-error' });
  const submit = h('button', { type: 'submit', className: 'btn main', text: 'Connect' });
  const cancel = h('button', { type: 'button', className: 'btn', text: 'Cancel', hidden: true, onclick: () => { link.stop(); (url || key).focus(); } });
  const status = h('span', { className: 'soft', role: 'status' });
  const fields = [key, url].filter(Boolean);
  const link = connector(p, {
    error,
    busy(on) {
      fields.forEach((f) => { f.readOnly = on; });
      submit.disabled = on;
      cancel.hidden = !on;
      status.textContent = on ? (endpoint ? 'Checking the address' : 'Checking the key') : '';
    },
    invalid(on) {
      fields.forEach((f) => f.setAttribute('aria-invalid', String(on)));
      if (on) (url || key).focus();
    },
  });
  const need = (field, text) => { error.textContent = text; field.setAttribute('aria-invalid', 'true'); field.focus(); };
  const where = state.keysProtected
    ? 'Your key is encrypted with this computer’s own password store and is only sent to the service it belongs to.'
    : 'This computer has no password store the app can use, so your key is kept in a file that only your user account can read.';
  const node = h('form', { className: 'form', noValidate: true, onsubmit: (event) => {
    event.preventDefault();
    if (submit.disabled) return;
    if (url && !url.value.trim()) return need(url, 'Enter the address of the service.');
    if (!endpoint && !key.value.trim()) return need(key, 'Paste your key first.');
    link.start({ key: key.value.trim() || undefined, baseUrl: url ? url.value.trim() : undefined });
  } },
  writerNote(p),
  !endpoint && h('p', {}, 'No key yet? ', h('button', { type: 'button', className: 'plain', text: `Get one from ${p.name}`, onclick: () => bg.openKeyPage(p.id).catch((e) => { error.textContent = messageOf(e); }) }), ' (opens in your browser).'),
  url && h('div', {}, h('label', { htmlFor: 'url', text: 'Address' }), url),
  h('div', {}, h('label', { htmlFor: 'key', text: endpoint ? 'Key (only if the service asks for one)' : 'Key' }), key),
  error,
  h('div', { className: 'row' }, submit, cancel, status),
  h('p', { className: 'soft note', id: 'key-note', text: where }));
  return { node, focus: url || key, leave: link.stop };
}

function oauthForm(p) {
  const error = h('p', { className: 'bad', role: 'alert' });
  const status = h('p', { role: 'status' });
  const go = h('button', { type: 'button', className: 'btn main', text: 'Sign in with your browser', onclick: () => { link.start({}); cancel.focus(); } });
  const cancel = h('button', { type: 'button', className: 'btn', text: 'Cancel', hidden: true, onclick: () => { link.stop(); go.focus(); } });
  const link = connector(p, { error, busy(on) {
    go.hidden = on;
    cancel.hidden = !on;
    status.textContent = on ? 'Waiting for you to finish signing in. The page is open in your browser, and this window will carry on by itself.' : '';
  } });
  return { node: h('div', { className: 'form' }, writerNote(p), status, error, h('div', { className: 'row' }, go, cancel)), focus: go, leave: link.stop };
}

/* ---------- on-device engine ---------- */

async function startInstall() {
  const mine = ++installRun;
  const wasReady = canPaint();
  installProblem = null;
  install = { file: '', done: 0, total: 0 };
  onInstall();
  try {
    const next = await bg.installLocal();
    if (mine !== installRun) return;
    state = next;
    install = null;
    if ((view === 'provider' && openProvider === 'local') || (view === 'connect' && !wasReady)) return await afterConnect('local', wasReady);
    await fillChoices();
    say('The on-device picture maker is ready.');
  } catch (e) {
    if (mine !== installRun) return;
    install = null;
    installProblem = messageOf(e);
    state = await bg.state();
  }
  onInstall();
}

async function stopInstall() {
  installRun++;
  install = null;
  await bg.cancelInstall();
  state = await bg.state();
  onInstall();
}

function installPercent() {
  if (!install?.total) return null;
  return Math.min(100, Math.floor((install.done / install.total) * 100));
}

function localForm(p) {
  const node = h('div', { className: 'form' });
  let bar = null;
  let text = null;
  let shown = null;
  const alert = () => installProblem && h('p', { className: 'bad', role: 'alert', text: installProblem });

  function draw() {
    const mode = install ? 'busy' : 'rest';
    if (mode === 'busy' && shown === 'busy') {
      const pct = installPercent();
      if (pct !== null) bar.value = pct;
      text.textContent = pct === null ? 'Starting the download' : `${gb(install.done)} of ${gb(install.total)}`;
      return;
    }
    const hadFocus = node.contains(document.activeElement);
    shown = mode;
    const L = state.local;
    if (mode === 'busy') {
      bar = h('progress', { max: 100, 'aria-label': 'Download' });
      text = h('p', { className: 'soft' });
      node.replaceChildren(
        h('p', { text: 'Downloading. You can leave this page and it will carry on.' }), bar, text,
        h('button', { type: 'button', className: 'btn', text: 'Cancel download', onclick: stopInstall }));
      draw();
    } else if (!L.supported) {
      node.replaceChildren(h('p', { text: L.reason || 'This computer cannot run the on-device picture maker.' }),
        h('p', {}, h('button', { type: 'button', className: 'btn', text: 'Choose another', onclick: () => showConnect() })));
    } else if (L.installed) {
      node.replaceChildren(...[h('p', { text: `${L.model || 'The picture maker'} is on this computer and uses ${gb(L.bytesHave || L.bytesNeeded)}.` }), alert(), removeRow()].filter(Boolean));
    } else {
      const part = L.bytesHave > 0;
      node.replaceChildren(...[
        h('p', { text: `Runs ${L.model || 'an open model'} on this computer. It is free, works offline, and your descriptions stay here. Pictures take longer than with an online service.` }),
        part && h('p', { text: `${gb(L.bytesHave)} of ${gb(L.bytesNeeded)} is already here.` }),
        alert(),
        h('div', { className: 'row' },
          h('button', { type: 'button', className: 'btn main', text: part ? 'Continue download' : `Download ${gb(L.bytesNeeded)}`, onclick: startInstall }),
          part && removeButton('Remove what is here')),
      ].filter(Boolean));
    }
    if (hadFocus) node.querySelector('button')?.focus();
  }

  function removeButton(label) {
    return h('button', { type: 'button', className: 'btn', text: label, onclick: async (event) => {
      event.currentTarget.disabled = true;
      try {
        state = await bg.removeLocal();
        await fillChoices();
        installProblem = null;
      } catch (e) { installProblem = messageOf(e); }
      if (view === 'provider') draw();
    } });
  }
  const removeRow = () => confirmRow('Remove from this computer', `Remove it and free ${gb(state.local.bytesHave || state.local.bytesNeeded)}?`, () => removeButton('Remove'));

  draw();
  return { node, focus: node.querySelector('button'), onInstall: draw };
}

/** A button that turns into a question in place. */
function confirmRow(label, question, makeYes) {
  const row = h('div', { className: 'row' });
  const rest = () => {
    const ask = h('button', { type: 'button', className: 'plain', text: label, onclick: () => {
      const yes = makeYes();
      row.replaceChildren(h('span', { text: question }), yes, h('button', { type: 'button', className: 'plain', text: 'Keep', onclick: () => rest().focus() }));
      yes.focus();
    } });
    row.replaceChildren(ask);
    return ask;
  };
  rest();
  return row;
}

/* ---------- prompt ---------- */

function installLabel() {
  const pct = install ? installPercent() : null;
  return pct === null ? '' : `Downloading the on-device model, ${pct}%.`;
}

function showPrompt() {
  resume = null;
  if (!canPaint()) return showConnect();
  if (!state.screens.some((s) => s.id === screenId)) screenId = (state.screens.find((s) => s.primary) || state.screens[0])?.id;

  const lookSet = h('fieldset', { className: 'segment' }, h('legend', { className: 'sr', text: 'Look' }),
    [['photo', 'Photo'], ['render', '3D render']].map(([value, text]) => h('label', {},
      h('input', { type: 'radio', name: 'look', value, checked: look === value, onchange: () => { look = value; } }), text)));
  const screen = state.screens.length > 1
    ? h('select', { 'aria-label': 'Screen', onchange: (e) => { screenId = state.screens[e.target.selectedIndex].id; } },
      state.screens.map((s) => h('option', { text: `${s.label}, ${s.width} × ${s.height}`, selected: s.id === screenId })))
    : state.screens[0] && h('span', { className: 'soft', text: `${state.screens[0].width} × ${state.screens[0].height}` });
  const download = h('p', { className: 'soft', text: installLabel() });
  const failed = h('p', { className: 'bad', role: 'alert' });
  const tell = (text, bad) => { failed.textContent = bad ? text : ''; if (!bad) say(text); };
  const models = h('div', { className: 'makers' },
    h('div', {}, h('label', { htmlFor: 'painter', text: 'Makes the picture' }), modelSelect('painter', 'painter', tell)),
    h('div', {}, h('label', { htmlFor: 'director', text: 'Writes the scene' }), modelSelect('director', 'director', tell)),
    h('button', { type: 'button', className: 'btn', text: 'Manage connections', onclick: () => showModels() }));

  show('prompt', [
    problem && h('div', { className: 'problem', role: 'alert' }, h('p', { className: 'bad', text: problem }),
      h('div', { className: 'row' }, h('button', { type: 'button', className: 'btn main', text: 'Try again', onclick: create }))),
    h('div', { className: 'settings' }, lookSet, screen),
    models, failed, download,
    !problem && h('h2', { className: 'examples-head', text: 'Or start from one of these' }),
    !problem && h('ul', { className: 'examples' }, EXAMPLES.map((text) => h('li', {}, h('button', { type: 'button', text, onclick: () => {
      promptEl.value = text;
      sizePrompt();
      promptEl.focus();
    } })))),
  ], promptEl);
  promptEl.setSelectionRange(promptEl.value.length, promptEl.value.length);
  onInstall = () => {
    download.textContent = installLabel();
    // The engine can finish while this view is open, and is then one more model to pick.
    if (!install) for (const role of ['painter', 'director']) $(role).replaceChildren(...modelOptions(role));
  };
}

/* ---------- working ---------- */

async function create() {
  const prompt = promptEl.value.trim();
  if (!prompt) { promptEl.focus(); return say('Describe a place first.'); }
  problem = null;
  let cancelled = false;
  const started = Date.now();
  const title = h('h1', { tabIndex: -1, role: 'status', text: state.director ? 'Writing the scene' : 'Starting' });
  const elapsed = h('span', { className: 'elapsed', text: '0:00', role: 'timer', 'aria-live': 'off', 'aria-label': 'Time so far' });
  const words = h('p');
  const brief = h('div', { className: 'brief', hidden: true }, h('h2', { text: 'The scene, as written' }), words);
  const cancel = h('button', { type: 'button', className: 'btn', text: 'Cancel', onclick: () => {
    cancelled = true;
    bg.cancel();
    showPrompt();
  } });
  show('working', h('div', {}, h('div', { className: 'stage-line' }, title, elapsed, cancel), h('p', { className: 'words asked soft', text: prompt }), brief), cancel);
  const stopMotion = journey(motion, { busy: paintsHere() });
  const tick = setInterval(() => { elapsed.textContent = clock(Math.floor((Date.now() - started) / 1000)); }, 1000);
  leave = () => { clearInterval(tick); stopMotion(); };
  onProgress = (e) => {
    if (e.message && e.message !== title.textContent) title.textContent = e.message;
    if (e.brief) { words.textContent = e.brief; brief.hidden = false; }
  };
  try {
    const made = await makeOne(() => bg.generate({ prompt, look, screenId }), () => cancelled);
    if (made) await showResult(made);
  } catch (error) {
    if (cancelled) return;
    problem = messageOf(error);
    showPrompt();
  }
}

/** The main process makes one picture at a time, so let a cancelled one wind down first. -> Item, or null when cancelled */
async function makeOne(start, cancelled) {
  await running?.catch(() => {});
  if (cancelled()) return null;
  running = start();
  const made = await running;
  state = await bg.state();
  return cancelled() ? null : made;
}

/* ---------- updates ---------- */

let updateProblem = '';
const updateBox = $('update');

/** Shows the button while there is a newer version, on the views that have a sky to put it in. */
function drawUpdate() {
  const u = state?.update;
  updateBox.hidden = !u || !['prompt', 'connect', 'provider', 'history'].includes(view);
  if (!u) return;
  if (!updateBox.firstChild) {
    updateBox.append(h('button', { type: 'button', className: 'btn main', onclick: runUpdate }),
      h('button', { type: 'button', className: 'plain', onclick: () => bg.openRelease() }), h('p', { className: 'bad', role: 'alert' }));
  }
  const [button, page, problemEl] = updateBox.children;
  button.textContent = u.manual ? `Get version ${u.version}`
    : u.phase === 'downloading' ? `Downloading the update, ${u.percent}%`
      : u.phase === 'installing' ? 'Installing the update'
        : u.phase === 'ready' ? 'Restart to update' : `Update to ${u.version}`;
  // Not disabled while it works, because that would drop the keyboard focus.
  button.setAttribute('aria-disabled', String(['downloading', 'installing'].includes(u.phase)));
  page.hidden = u.manual;
  page.textContent = updateProblem ? 'Download it by hand' : 'What’s new';
  if (problemEl.textContent !== updateProblem) problemEl.textContent = updateProblem;
}

/** One click downloads, installs and restarts. If the person has moved on to a picture by then, it waits for another. */
async function runUpdate() {
  if (state.update.manual) return bg.openRelease();
  if (['downloading', 'installing'].includes(state.update.phase)) return;
  const asked = state.update.phase === 'ready';
  updateProblem = '';
  drawUpdate();
  try {
    if (!asked) {
      say('Downloading the update.');
      await bg.downloadUpdate();
      if (updateBox.hidden || install) return say('The update is ready. Restart to install it.');
    }
    localStorage.setItem('draft', promptEl.value); // comes back after the restart
    await bg.installUpdate();
  } catch (error) {
    localStorage.removeItem('draft');
    updateProblem = messageOf(error);
    drawUpdate();
  }
}

/* ---------- result ---------- */

const caption = (it) => it.change || it.prompt;

/** Puts a picture behind the strip. Decodes first, so the reveal shows it and not a blank window. -> true when it opened */
function hang(it) {
  picture.alt = it.change ? `Background made from: ${it.prompt}. Edited: ${it.change}` : `Background made from: ${it.prompt}`;
  picture.src = it.url;
  return picture.decode().then(() => true, () => false);
}

/** `after` is the edited version, when this is the picture it was made from. */
async function showResult(next, { after } = {}) {
  item = next;
  const broken = !(await hang(item));
  const before = state.items.find((i) => i.id === item.parent);

  const status = h('p', { className: 'words state soft', role: 'status', text: broken ? 'This picture could not be opened. The file may have been moved or deleted.' : `${item.width} × ${item.height}, ${item.look === 'render' ? '3D render' : 'photo'}${item.change ? ', edited' : ''}` });
  const tell = (text, kind) => { status.className = `words state ${kind}`; status.textContent = text; status.title = text; };
  const act = (button, during, work) => async () => {
    if (button().disabled) return;
    button().disabled = true;
    tell(during, 'soft');
    try { await work(); } catch (e) { tell(messageOf(e), 'bad'); }
    button().disabled = false;
    button().focus({ preventScroll: true });
  };
  const id = item.id;
  const about = h('div', { className: 'about', tabIndex: -1 }, h('p', { className: 'words', text: caption(item), title: caption(item) }), status);
  const set = h('button', { type: 'button', className: 'btn main', text: 'Set as background', disabled: broken, onclick: act(() => set, 'Setting your background', async () => {
    await bg.setWallpaper(id);
    tell('Done. This is your desktop background now.', 'done');
  }) });
  const save = h('button', { type: 'button', className: 'btn', text: 'Save', disabled: broken, onclick: act(() => save, 'Choose where to save it', async () => {
    const path = await bg.saveAs(id);
    if (path) tell(`Saved to ${path}`, 'done'); else tell('Not saved.', 'soft');
  }) });
  show('result', h('div', { className: 'bar' },
    about,
    h('div', { className: 'row' },
      h('button', { type: 'button', className: 'plain', text: 'New', 'aria-label': 'New background', onclick: () => { promptEl.value = ''; showPrompt(); } }),
      h('button', { type: 'button', className: 'plain', text: 'Reuse description', onclick: () => { promptEl.value = item.prompt; look = item.look || look; showPrompt(); } }),
      state.items.length > 1 && h('button', { type: 'button', className: 'plain', text: 'Previous', 'aria-label': 'Previous backgrounds', onclick: showHistory }),
      after && h('button', { type: 'button', className: 'plain', text: 'See after', onclick: () => showResult(after) }),
      !after && before && h('button', { type: 'button', className: 'plain', text: 'See before', onclick: () => showResult(before, { after: next }) }),
      h('button', { type: 'button', className: 'btn', text: 'Edit picture', disabled: broken, onclick: () => showEdit(next) }),
      save, set)), about);
  picture.hidden = broken;
  if (broken) picture.removeAttribute('src');
  say('Your background is ready.');

  // With the pointer resting, the strip drops away so the picture has the window to itself.
  let timer;
  const wake = () => {
    body.classList.remove('idle');
    clearTimeout(timer);
    timer = setTimeout(() => {
      const waiting = set.disabled || save.disabled || status.classList.contains('bad');
      const keyboard = $('ground').querySelector('button:focus-visible');
      if (!waiting && !keyboard && !$('ground').matches(':hover')) body.classList.add('idle');
    }, 4000);
  };
  const events = ['pointermove', 'pointerdown', 'keydown', 'focusin'];
  events.forEach((name) => addEventListener(name, wake));
  wake();
  leave = () => { clearTimeout(timer); events.forEach((name) => removeEventListener(name, wake)); };
}

/* ---------- editing ---------- */

/** Asks for a change with the picture still in view. */
async function showEdit(base, { text = '', error = '' } = {}) {
  resume = null;
  if (!canPaint()) { resume = () => showEdit(base, { text }); return showConnect(); }
  item = base;
  if (picture.hidden || !picture.src) await hang(base);
  const field = h('textarea', { id: 'change', rows: 1, maxLength: 2000, value: text, placeholder: 'Make it early morning, with fog on the ground', 'aria-describedby': 'change-note' });
  const problemEl = h('p', { className: 'bad', role: 'alert', text: error });
  const keeps = h('span');
  const explain = () => {
    keeps.textContent = provider(state.painter.provider)?.redraws ? 'This computer repaints the scene, so other things in it can change too. ' : 'The rest of the picture is kept. ';
  };
  explain();
  const tell = (text, failed) => { problemEl.textContent = failed ? text : ''; if (!failed) say(text); };
  const form = h('form', { className: 'bar change', onsubmit: (event) => {
    event.preventDefault();
    const change = field.value.trim();
    if (!change) { problemEl.textContent = 'Say what should change first.'; return field.focus(); }
    applyEdit(base, change);
  } },
  h('div', { className: 'about' },
    h('label', { htmlFor: 'change', text: 'What should change?' }), field, problemEl,
    h('p', { className: 'soft note', id: 'change-note' }, keeps, 'Your original stays in Previous.'),
    h('div', { className: 'row maker' },
      h('label', { htmlFor: 'painter', text: 'Changed by' }), modelSelect('painter', 'painter', tell, explain),
      h('button', { type: 'button', className: 'plain', text: 'Manage connections', onclick: () => {
        const typed = field.value;
        resume = () => showEdit(base, { text: typed });
        showModels();
      } }))),
  h('div', { className: 'row' },
    h('button', { type: 'button', className: 'btn', text: 'Cancel', onclick: () => showResult(base) }),
    h('button', { type: 'submit', className: 'btn main', text: 'Make the change' })));
  field.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) { event.preventDefault(); form.requestSubmit(); }
  });
  show('edit', form, field);
  picture.hidden = false;
  field.setSelectionRange(field.value.length, field.value.length);
}

async function applyEdit(base, change) {
  let cancelled = false;
  const started = Date.now();
  const title = h('p', { className: 'words', role: 'status', text: 'Starting' });
  const elapsed = h('span', { className: 'soft clock', text: '0:00', role: 'timer', 'aria-live': 'off', 'aria-label': 'Time so far' });
  const cancel = h('button', { type: 'button', className: 'btn', text: 'Cancel', onclick: () => {
    cancelled = true;
    bg.cancel();
    showEdit(base, { text: change });
  } });
  show('edit', h('div', { className: 'bar busy' },
    h('div', { className: 'about' }, title, h('p', { className: 'words state soft', text: change })),
    h('div', { className: 'row' }, elapsed, cancel)), cancel);
  const tick = setInterval(() => { elapsed.textContent = clock(Math.floor((Date.now() - started) / 1000)); }, 1000);
  leave = () => clearInterval(tick);
  onProgress = (e) => { if (e.message && e.message !== title.textContent) title.textContent = e.message; };
  try {
    const made = await makeOne(() => bg.edit({ id: base.id, change }), () => cancelled);
    if (made) await showResult(made);
  } catch (error) {
    if (!cancelled) showEdit(base, { text: change, error: messageOf(error) });
  }
}

/* ---------- history ---------- */

function showHistory() {
  const title = h('h1', { tabIndex: -1, text: 'Previous backgrounds' });
  const error = h('p', { className: 'bad', role: 'alert' });
  const card = (it) => {
    const li = h('li', { className: 'item' },
      h('button', { type: 'button', className: 'open', onclick: () => showResult(it) },
        h('img', { src: it.thumbUrl, alt: '', loading: 'lazy' }), h('span', { className: 'words', text: it.change ? `Edited: ${it.change}` : it.prompt })),
      confirmRow('Delete', 'Delete this picture?', () => h('button', { type: 'button', className: 'plain bad', text: 'Delete', onclick: async (event) => {
        event.currentTarget.disabled = true;
        try {
          state = await bg.remove(it.id);
          if (item?.id === it.id) item = null;
          say('Deleted.');
          if (!state.items.length) return showPrompt();
          const near = li.nextElementSibling || li.previousElementSibling;
          li.remove();
          near?.querySelector('button').focus();
        } catch (e) { error.textContent = messageOf(e); }
      } })));
    return li;
  };
  show('history', [
    h('div', { className: 'panel-head' }, title, h('button', { type: 'button', className: 'btn main', text: 'Done', onclick: () => showPrompt() })),
    error,
    h('ul', { className: 'items' }, [...state.items].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt)).map(card)),
  ], title);
}

/* ---------- wiring ---------- */

$('prompt-form').addEventListener('submit', (event) => {
  event.preventDefault();
  if (view === 'working') return;
  if (!canPaint()) {
    say('Connect a picture maker first. Your description is kept.');
    content.querySelector('button, input')?.focus();
    return;
  }
  create();
});
promptEl.addEventListener('keydown', (event) => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('prompt-form').requestSubmit();
  }
});
promptEl.addEventListener('input', sizePrompt);
$('history-open').addEventListener('click', showHistory);
addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || event.isComposing) return;
  if (view === 'provider') [...content.querySelectorAll('button')].find((b) => b.textContent === 'Back').click();
  else if (view === 'connect' && canPaint()) finishModels();
  else if (view === 'history') showPrompt();
  else if (view === 'edit') [...content.querySelectorAll('button')].find((b) => b.textContent === 'Cancel')?.click();
});
bg.on('progress', (e) => onProgress(e));
bg.on('install', (e) => { if (install) { install = e; onInstall(); } });
bg.on('update', (u) => { if (state) { state.update = u; drawUpdate(); } });

try {
  state = await bg.state();
  promptEl.value = localStorage.getItem('draft') || '';
  localStorage.removeItem('draft');
  await fillChoices();
  if (canPaint()) showPrompt(); else showConnect();
} catch (error) {
  body.dataset.view = 'prompt';
  content.replaceChildren(h('p', { className: 'bad', role: 'alert', text: messageOf(error) }));
}
