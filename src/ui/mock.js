// Development stand-in for the preload bridge. Loaded only in a plain browser; not packaged.
// ?update=available|manual|fails shows the update button.
// ?state=empty|writer|unprotected|unsupported|connected|working|result|error|many|nochoice   &slow=ms sets the pace.
const params = new URLSearchParams(location.search);
const scenario = params.get('state') || 'empty';
const pace = Number(params.get('slow')) || 1500;
const handlers = {};
const emit = (name, data) => (handlers[name] || []).forEach((fn) => fn(data));
let abort = null;
let abortInstall = null;
const wait = (ms, set) => new Promise((resolve, reject) => { const t = setTimeout(resolve, ms); set?.(() => { clearTimeout(t); reject(new Error('Cancelled.')); }); });

/** Layered ridges in flat colour: plainly a placeholder, never mistaken for a real result. */
function placeholder(seed, width, height) {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const g = canvas.getContext('2d');
  const hue = (150 + seed * 23) % 70 + 150;
  const fill = g.createLinearGradient(0, 0, 0, height);
  fill.addColorStop(0, `hsl(${hue} 45% 78%)`); fill.addColorStop(1, `hsl(${hue + 30} 60% 92%)`);
  g.fillStyle = fill; g.fillRect(0, 0, width, height);
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `hsl(${hue + i * 6} 35% ${72 - i * 9}%)`;
    g.beginPath(); g.moveTo(0, height);
    for (let x = 0; x <= width; x += 6) g.lineTo(x, height * (0.35 + i * 0.09) + Math.sin(x / width * (5 + i * 2) + seed * 3 + i) * height * 0.05 + Math.sin(x / width * 17 + i * seed) * height * 0.012);
    g.lineTo(width, height); g.fill();
  }
  return canvas.toDataURL('image/jpeg', 0.85);
}
const P = (id, name, tagline, auth, keyHint, direct, paint) => ({ id, name, tagline, auth, keyHint, can: { direct, paint }, connected: false, directModels: [], paintModels: [] });
const providers = [
  P('openai', 'OpenAI', 'Makes very detailed pictures and writes the scene for them, using your OpenAI key.', 'key', 'sk-...', true, true),
  P('chatgpt', 'ChatGPT', 'Uses the ChatGPT plan you already have to write the scene. Another model makes the picture.', 'oauth', '', true, false),
  P('claude', 'Claude', 'Writes a rich, precise scene for another model to paint. Claude does not make pictures itself.', 'key', 'sk-ant-...', true, false),
  P('gemini', 'Google Gemini', 'Makes sharp 4K pictures and can write the scene for them, using your Google AI Studio key.', 'key', 'AIza...', true, true),
  P('openrouter', 'OpenRouter', 'One key for many image and writing models from different companies.', 'key', 'sk-or-...', true, true),
  P('xai', 'xAI Grok', 'Makes pictures quickly at up to 2K and can write the scene for them, using your xAI key.', 'key', 'xai-...', true, true),
  P('bfl', 'Black Forest Labs', 'Makes FLUX pictures, known for natural light and texture, straight from the people who build it.', 'key', 'bfl_...', false, true),
  P('fal', 'fal', 'Runs FLUX image models quickly and bills by the picture, using your fal key.', 'key', 'key_id:key_secret', false, true),
  P('custom', 'Your own server', 'Connects to any OpenAI-compatible server, on this computer or elsewhere.', 'endpoint', '', true, true),
  P('local', 'This computer', 'Free and private. Paints on your own computer after one download.', 'local', '', false, true),
];
const models = {
  claude: [[['claude-opus-5-6', 'Claude Opus 5.6'], ['claude-sonnet-5-6', 'Claude Sonnet 5.6']], []],
  chatgpt: [[['text-a', 'Text model A']], []],
  local: [[], [['open', 'Open image model']]],
};
const list = (rows) => rows.map(([id, name]) => ({ id, name }));
function link(id) {
  const p = providers.find((q) => q.id === id);
  const [d, q] = models[id] || [p.can.direct ? [['text-a', 'Text model A']] : [], [['image-a', 'Image model A'], ['image-b', 'Image model B']]];
  Object.assign(p, { connected: true, directModels: list(d), paintModels: list(q) });
  if (id === 'chatgpt') p.account = { email: 'name@example.com' };
  if (p.can.direct && !state.director) state.director = { provider: id, model: p.directModels[0].id };
  if (p.can.paint && !state.painter) state.painter = { provider: id, model: p.paintModels[0].id };
}
const state = {
  providers, director: null, painter: null, items: [], keysProtected: scenario !== 'unprotected',
  local: { supported: scenario !== 'unsupported', reason: scenario === 'unsupported' ? 'This computer has 4 GB of memory. Making pictures here needs at least 8 GB.' : undefined, installed: false, bytesNeeded: 7.1e9, bytesHave: 0, model: 'an open image model' },
  update: params.get('update') ? { version: '9.0.0', phase: 'available', percent: 0, manual: params.get('update') === 'manual' } : null,
  screens: [{ id: '1', label: 'Built-in display', width: 2560, height: 1600, primary: true }],
};
const BRIEF = 'A narrow laundromat seen from the pavement at two in the morning, camera at chest height, 35 mm lens. Cold fluorescent tubes run the length of the ceiling and one of them flickers slightly warmer than the rest. A single dryer turns on the back wall with a red towel pressed to its glass. Rain beads on the front window, each drop holding a small upside down copy of the street. Wet asphalt carries the light out to the kerb. Scuffed linoleum, a plastic chair with one cracked arm, a forgotten sock.';
const makeItem = (n, prompt, look = 'photo') => ({ id: `i${n}`, prompt, brief: BRIEF, look, width: 2560, height: 1600, createdAt: new Date(Date.now() - n * 864e5).toISOString(), painter: state.painter, director: state.director, url: placeholder(n + 1, 1600, 1000), thumbUrl: placeholder(n + 1, 480, 300) });
const copy = () => structuredClone(state);

if (['writer', 'unsupported'].includes(scenario)) link('claude');
if (['connected', 'working', 'result', 'error', 'many', 'nochoice'].includes(scenario)) { link('openai'); link('claude'); state.director = { provider: 'claude', model: 'claude-opus-5-6' }; }
if (scenario === 'many') {
  state.screens.push({ id: '2', label: 'Studio monitor', width: 3840, height: 2160, primary: false });
  state.items = ['A laundromat at 2 am, one dryer still turning', 'Salt flats at noon with one red chair', 'The inside of a grand piano, seen from the hammers, dust in a shaft of late light, with the strings running away into the dark', 'Terraced rice fields at first light', 'A ferry deck in fog', 'Moss on a fallen cedar'].map((t, i) => makeItem(i, t));
}

window.bg = {
  state: async () => copy(),
  async connect({ provider, key, baseUrl }) {
    await wait(provider === 'chatgpt' ? pace * 3 : pace, (stop) => { abort = stop; });
    if (key === 'bad' || baseUrl === 'bad') throw new Error('That key was not accepted. Check that you copied all of it, or make a new one.');
    link(provider);
    return copy();
  },
  cancelConnect: async () => abort?.(),
  async disconnect(id) {
    Object.assign(providers.find((p) => p.id === id), { connected: false, directModels: [], paintModels: [], account: undefined });
    for (const role of ['director', 'painter']) if (state[role]?.provider === id) state[role] = null;
    return copy();
  },
  choose: async (c) => { if (scenario === 'nochoice') throw new Error('That model is not available any more.'); Object.assign(state, c); return copy(); },
  async installLocal() {
    for (let i = state.local.bytesHave / 7.1e9 * 40; i <= 40; i++) {
      state.local.bytesHave = 7.1e9 * i / 40;
      emit('install', { file: 'weights', done: state.local.bytesHave, total: 7.1e9 });
      await wait(pace / 6, (stop) => { abortInstall = stop; });
    }
    state.local.installed = true; link('local');
    return copy();
  },
  cancelInstall: async () => abortInstall?.(),
  async removeLocal() { Object.assign(state.local, { installed: false, bytesHave: 0 }); return this.disconnect('local'); },
  async generate({ prompt, look }) {
    const step = () => wait(pace, (stop) => { abort = stop; });
    if (state.director) { emit('progress', { stage: 'directing', message: 'Claude Opus 5.6 is writing the scene' }); await step(); }
    emit('progress', { stage: 'painting', message: 'Image model A is making the picture', brief: state.director ? BRIEF : undefined });
    await step();
    if (scenario === 'working') await wait(1e8, (stop) => { abort = stop; });
    if (scenario === 'error') throw new Error('OpenAI says this account has run out of credit. Add credit on its billing page, or choose another model, then try again.');
    emit('progress', { stage: 'finishing', message: 'Fitting it to your screen' });
    await step();
    const made = makeItem(state.items.length + 3, prompt, look);
    made.createdAt = new Date().toISOString();
    state.items.unshift(made);
    return made;
  },
  async edit({ id, change }) {
    const step = () => wait(pace, (stop) => { abort = stop; });
    emit('progress', { stage: 'painting', message: 'Image model A is changing your picture' });
    await step();
    if (change === 'fail') throw new Error('This model cannot change an existing picture. Choose another model for pictures.');
    const from = state.items.find((i) => i.id === id);
    const made = { ...makeItem(state.items.length + 11, from.prompt, from.look), change, parent: id, createdAt: new Date().toISOString() };
    state.items.unshift(made);
    return made;
  },
  cancel: async () => abort?.(),
  setWallpaper: () => wait(pace / 2),
  saveAs: async () => '/home/you/Pictures/laundromat.png',
  reveal: async () => {},
  remove: async (id) => { state.items = state.items.filter((i) => i.id !== id); return copy(); },
  openKeyPage: async () => {},
  openRelease: async () => {},
  async downloadUpdate() {
    for (let percent = 0; percent <= 100; percent += 5) { emit('update', state.update = { ...state.update, phase: 'downloading', percent }); await wait(pace / 10); }
    emit('update', state.update = { ...state.update, phase: 'ready' });
  },
  async installUpdate() {
    emit('update', state.update = { ...state.update, phase: 'installing' });
    await wait(pace);
    if (params.get('update') !== 'fails') return location.reload();
    emit('update', state.update = { ...state.update, phase: 'ready' });
    throw new Error('The app is not allowed to replace itself where it is installed.');
  },
  on(name, fn) { (handlers[name] ||= []).push(fn); return () => { handlers[name] = handlers[name].filter((f) => f !== fn); }; },
};

// These scenarios start themselves so the state can be looked at straight away.
if (['working', 'result', 'error'].includes(scenario)) {
  const start = setInterval(() => {
    if (document.body.dataset.view !== 'prompt') return;
    clearInterval(start);
    document.getElementById('prompt').value = 'A laundromat at 2 am, one dryer still turning, rain on the front window';
    document.getElementById('prompt-form').requestSubmit();
  }, 50);
}
