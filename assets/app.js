/* Need2Knews: leadership brief prototype configured for Media.net.
   One file, no framework. Routes: #/ home, #/exec, #/story/:id, #/desk, #/data, #/dev */
(() => {
  'use strict';

  // ---------- utilities ----------
  const $ = (sel, el = document) => el.querySelector(sel);
  const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function fmtDate(d) {
    if (!d) return '';
    const m = String(d).match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);
    if (!m) return esc(d);
    return m[3] ? `${Number(m[3])} ${MONTHS[Number(m[2]) - 1]} ${m[1]}` : `${MONTHS[Number(m[2]) - 1]} ${m[1]}`;
  }
  function fmtTime(iso) {
    try { const d = new Date(iso); return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); } catch { return ''; }
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast'); t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('show'), 2200);
  }
  async function api(path, opts = {}, ms = 25000) {
    const ctrl = new AbortController(); const t = setTimeout(() => ctrl.abort(), ms);
    try {
      const r = await fetch(path, { ...opts, signal: ctrl.signal, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
      const text = await r.text();
      let data; try { data = JSON.parse(text); } catch { data = { error: 'Not JSON', raw: text.slice(0, 200) }; }
      return { ok: r.ok, status: r.status, data };
    } catch (e) { return { ok: false, status: 0, data: { error: e.name === 'AbortError' ? 'Timed out' : e.message } }; }
    finally { clearTimeout(t); }
  }

  // ---------- local store (per browser, shared across tabs) ----------
  const KEY = 'daybreak.v1';
  const DEFAULT_RULES = { cap: 5, flagSeconds: 5, liveTierMax: 2, protectedBadPress: true, protectedRegulatory: true, protectedPartner: true };
  function loadStore() {
    try { return { swipes: [], flags: [], corrections: [], approvals: {}, edits: {}, liveCards: [], sourcesOff: {}, rules: { ...DEFAULT_RULES }, persona: 'ceo', mode: 'swipe', onboarded: false, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; }
    catch { return { swipes: [], flags: [], corrections: [], approvals: {}, edits: {}, liveCards: [], sourcesOff: {}, rules: { ...DEFAULT_RULES }, persona: 'ceo', mode: 'swipe', onboarded: false }; }
  }
  let store = loadStore();
  function save() { try { localStorage.setItem(KEY, JSON.stringify(store)); } catch {} }
  window.addEventListener('storage', e => { if (e.key === KEY) { store = loadStore(); if (['exec', 'desk'].includes(currentRoute().name)) render(); } });

  // ---------- app state ----------
  const S = { data: null, sources: [], health: null, live: null, liveLoading: false, batch: null, idx: 0, deckKey: '', lastFlagged: null, answers: {} };

  async function boot() {
    const [snap, src] = await Promise.all([fetch('/data/snapshot.json').then(r => r.json()), fetch('/data/sources.json').then(r => r.json())]);
    S.data = snap; S.sources = src;
    // Self-heal if an older cached index.html is served alongside this script.
    if (!$('#demo')) { const a = document.createElement('aside'); a.id = 'demo'; a.setAttribute('aria-label', 'Demo controls'); document.body.prepend(a); }
    if (!$('#demoFab')) { const b = document.createElement('button'); b.id = 'demoFab'; b.type = 'button'; b.innerHTML = '<i class="ti ti-adjustments" aria-hidden="true"></i><span>Demo</span>'; document.body.appendChild(b); }
    $('.topbar')?.remove();
    const wantOpen = store.panel ? store.panel === 'open' : innerWidth >= 1100;
    document.body.classList.toggle('panel-open', wantOpen);
    $('#demoFab').addEventListener('click', () => setPanel(true));
    document.addEventListener('click', e => { if (!e.target.isConnected) return; if (panelOpen() && innerWidth < 1100 && !e.target.closest('#demo, #demoFab')) setPanel(false); });
    window.addEventListener('hashchange', render);
    document.addEventListener('keydown', onKey);
    render();
    api('/api/health', {}, 8000).then(r => { if (r.ok) { S.health = r.data; const rt = currentRoute(); if (['dev', 'story'].includes(rt.name) && !busyNow()) render(); else renderDemo(rt); } });
    loadLive(false);
  }

  function busyNow() {
    return ['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName) || $$('pre.json:not([hidden])').length > 0 || $$('.editor:not([hidden]) input').length > 0;
  }

  async function loadLive(force) {
    if (S.liveLoading) return; S.liveLoading = true;
    const r = await api('/api/live?limit=20' + (force ? `&t=${Date.now()}` : ''), {}, 30000);
    S.liveLoading = false;
    // Keep an AI-triaged result if one already arrived; otherwise take the quick rules result.
    if (!(S.live && S.live.ai && S.live.ai.used) || force) S.live = r.ok ? r.data : { error: r.data?.error || `HTTP ${r.status}`, stories: [] };
    const needAI = r.ok && !S.aiLoading && !(S.live && S.live.ai && S.live.ai.used && !force);
    if (needAI) S.aiLoading = true;
    rerenderForLive();
    if (needAI) {
      // Second pass: an AI judge reads every recent headline (cached 30 min on the server).
      api('/api/live?limit=40&ai=1' + (force ? `&t=${Date.now()}` : ''), {}, 45000).then(a => {
        S.aiLoading = false;
        if (a.ok && a.data.ai && a.data.ai.used) { S.live = a.data; rerenderForLive(); }
        else if (S.live) { S.live.aiNote = a.ok ? 'AI triage unavailable, showing watchlist rules only' : 'AI triage timed out, showing watchlist rules only'; rerenderForLive(); }
      });
    }
  }
  function rerenderForLive() {
    // Re-render only where it cannot wipe something the person is doing.
    const rt = currentRoute();
    if (rt.name === 'exec' && (store.mode === 'list' || S.idx === 0)) render();
    else if ((rt.name === 'desk' && (rt.params.tab || 'pool') !== 'pool') || rt.name === 'dev') { if (!busyNow()) render(); else renderDemo(rt); }
    else renderDemo(rt);
  }

  // ---------- routing ----------
  function currentRoute() {
    const h = location.hash.replace(/^#\/?/, '');
    const [path, qs] = h.split('?');
    const parts = path.split('/').filter(Boolean);
    const params = Object.fromEntries(new URLSearchParams(qs || ''));
    return { name: parts[0] || 'home', id: parts[1], params };
  }
  function render() {
    if (!S.data) return;
    const r = currentRoute();
    if (r.name === 'home') r.name = 'exec';
    const app = $('#app');
    app.className = r.name === 'exec' || r.name === 'story' ? 'exec-main' : '';
    const views = { exec: viewExec, story: viewStory, desk: viewDesk, data: viewData, dev: viewDev };
    (views[r.name] || viewExec)(app, r);
    renderDemo(r);
  }

  // ---------- demo panel: walkthrough controls, deliberately outside the product ----------
  const IFACES = [
    ['exec', 'ti-device-mobile', 'Executive app'],
    ['desk', 'ti-checklist', 'Comms desk'],
    ['data', 'ti-database', 'Enterprise data'],
    ['dev', 'ti-code', 'Developer'],
  ];
  const TRY = {
    exec: ['Swipe right, left and up on the first cards, then tap Back to reread one', 'Tap "new & unverified" or "unread" to see only those cards', 'Swipe one card down to flag it; the reason is optional', 'Open "Story so far" on the Criteo card and ask a question', 'Switch "View as" to CTO and watch the deck change'],
    desk: ['Flags: issue a correction for the card you flagged, then reopen the Executive app', 'Live lane: run "New or update?" and "Draft card", then approve it', 'Today\'s pool: edit a headline and see it change for executives'],
    data: ['Watchlist: set Criteo to Low, then check "Why this card" in the app', 'Connect data: upload the sample CSV', 'Rules: change the CEO deck size'],
    dev: ['Check which keys are set', 'Run /api/live, then /api/ask', 'See every card\'s score broken into parts'],
  };
  function panelOpen() { return document.body.classList.contains('panel-open'); }
  function setPanel(open) {
    document.body.classList.toggle('panel-open', open);
    $('#demoFab').setAttribute('aria-expanded', String(open));
    store.panel = open ? 'open' : 'closed'; save();
  }
  function renderDemo(r) {
    const el = $('#demo');
    const area = r.name === 'story' ? 'exec' : r.name;
    const h = S.health;
    const p = persona();
    const live = S.live && !S.live.error && S.live.counts?.feedsOk > 0 ? S.live.counts : null;
    const execCtl = area === 'exec' ? `
      <div class="dp-sec"><div class="dp-label">View as</div>
        <select id="dpPersona" aria-label="View the brief as">${personas().map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.title)}, ${esc(x.region)}</option>`).join('')}</select>
        <p>${p.id === 'ceo' ? 'All functions, top ' + rules().cap + ' cards by the priority ladder: Media.net, revenue partners, competitors, binding regulation, market patterns.' : 'Cards tagged ' + esc(p.functions.join(', ')) + ', plus anything company-critical. Same approved pool for every leader.'}</p>
      </div>
      <div class="dp-sec"><div class="dp-label">Layout</div>
        <div class="dp-seg"><button data-dpmode="swipe" class="${store.mode !== 'list' ? 'on' : ''}">Swipe</button><button data-dpmode="list" class="${store.mode === 'list' ? 'on' : ''}">List</button></div>
      </div>
      <div class="dp-sec"><div class="dp-label">Presenter tools</div>
        <div class="row"><button class="small" id="dpTour"><i class="ti ti-route"></i>Guided tour</button><button class="small" id="dpPush"><i class="ti ti-bell-plus"></i>Simulate a new update</button></div>
        <p>The tour is for the presentation only. "Simulate" shows how the single notification updates in place.</p>
      </div>
      <div class="dp-sec"><div class="dp-label">Card colours</div>
        <div class="legend"><div><span class="sw" style="background:#2fbf6f"></span>Verified: checked by Comms today</div><div><span class="sw" style="background:#f5b400"></span>New and unverified: just came up, link only</div><div><span class="sw" style="background:#9da1ad"></span>Unread: from earlier days</div><div><span class="sw" style="background:#e5484d"></span>Correction</div></div>
      </div>
      <div class="dp-sec"><div class="dp-label">Gestures</div>
        <div class="kv"><b>Right</b><span>New to me</span><b>Left</b><span>Already knew</span><b>Up</b><span>Share</span><b>Down</b><span>Flag</span></div>
        <p>Arrow keys work too. Swipes never reorder anyone's brief.</p>
      </div>` : '';
    el.innerHTML = `
      <div class="dp-head"><span class="dp-tag"><i class="ti ti-adjustments"></i>Demo controls</span><button class="small" id="dpClose" aria-label="Hide demo controls"><i class="ti ti-x"></i></button></div>
      <h2>Need2Knews for Media.net</h2>
      <p>APM case prototype. 1,000+ articles a day: each leader sees the five that matter first, and nothing is missed. This panel is for the walkthrough only, it is not part of the product.</p>
      <details id="dpQrBox" style="margin-top:14px"><summary>Open on your phone</summary><div id="qr"></div><p>Safari: Share, then Add to Home Screen. It opens like an app.</p></details>
      <div class="dp-sec"><div class="dp-label">Interface</div>
        <div class="dp-ifaces">${IFACES.map(([k, ic, l]) => `<button data-dpgo="${k}" class="${area === k ? 'on' : ''}"><i class="ti ${ic}"></i>${l}</button>`).join('')}</div>
      </div>
      ${execCtl}
      <div class="dp-sec"><div class="dp-label">Try this</div><ol>${(TRY[area] || []).map(t => `<li>${esc(t)}</li>`).join('')}</ol></div>
      <details><summary>Three-minute demo script</summary><ol>
        <li>Executive app as CEO: swipe two cards, flag the third.</li>
        <li>Story so far on Criteo: tap a suggested question, then type your own.</li>
        <li>Comms desk, Flags: issue a correction. Back in the app it leads in red.</li>
        <li>Comms desk, Live lane: draft a card from today's news and approve it.</li>
        <li>Enterprise data: lower Criteo's weight, then check "Why this card".</li></ol></details>
      <div class="dp-sec"><div class="dp-label">System</div>
        <div class="dp-status">${h ? `<span class="chip ${h.ai.ready ? 'ok' : 'wait'}">AI ${h.ai.ready ? 'on' : 'fallbacks'}</span>` : '<span class="chip">Static preview</span>'}${live ? `<span class="chip ok">${live.feedsOk} feeds live</span><span class="chip">${live.articles} articles</span>` : `<span class="chip">${S.liveLoading ? 'Loading live news' : 'Snapshot data'}</span>`}</div>
        <p>${esc(S.data.meta.note)}</p>
        <button class="small" id="dpReset" style="margin-top:10px"><i class="ti ti-refresh"></i>Reset demo data</button>
        <p>Clears what this browser remembers: swipes, flags, corrections, approvals, edits and settings. Use it before presenting.</p>
      </div>`;
    $('#dpClose').addEventListener('click', () => setPanel(false));
    $$('[data-dpgo]', el).forEach(b => b.addEventListener('click', () => { location.hash = '#/' + b.dataset.dpgo; if (innerWidth < 1100) setPanel(false); }));
    $('#dpTour')?.addEventListener('click', startTour);
    $('#dpPush')?.addEventListener('click', () => {
      const pool = [...((S.live && S.live.stories) || []).map(x => x.headline), ...allCards().filter(c => c.status === 'pending').map(c => c.headline), 'Criteo shareholders back the move to the US ahead of the AppLovin vote'];
      S.pushI = ((S.pushI ?? -1) + 1) % pool.length;
      if (innerWidth < 1100) setPanel(false);
      pushUpdate(pool[S.pushI]);
      toast(notifActive() ? 'New update: the same notification refreshed' : 'Update logged. Notifications are off or paused');
    });
    $('#dpPersona')?.addEventListener('change', e => { store.persona = e.target.value; save(); S.idx = 0; render(); });
    $$('[data-dpmode]', el).forEach(b => b.addEventListener('click', () => { store.mode = b.dataset.dpmode; save(); render(); }));
    $('#dpReset').addEventListener('click', () => { if (confirm('Clear swipes, flags, corrections, approvals and edits in this browser?')) { localStorage.removeItem(KEY); store = loadStore(); store.panel = 'open'; save(); S.idx = 0; toast('Demo data reset'); render(); } });
    $('#dpQrBox').addEventListener('toggle', e => { if (e.target.open && window.QRCode && !$('#qr').children.length) new window.QRCode($('#qr'), { text: location.origin + '/#/exec', width: 116, height: 116, colorDark: '#101014', colorLight: '#ffffff' }); });
  }

  function appFrame(area, inner) {
    return `<div class="webapp"><header class="apphead"><div class="brand"><img src="/assets/icon.svg" alt="" width="28" height="28"><b>Need2Knews</b><span class="area">${esc(area)}</span></div><div class="ws"><span>${esc(S.data.company.name)} workspace</span><div class="avatar" aria-hidden="true">${area === 'Developer' ? 'DV' : area === 'Comms desk' ? 'CA' : 'ED'}</div></div></header>${inner}</div>`;
  }
  // ---------- data helpers ----------
  const watchlist = () => store.watchlist || S.data.watchlist;
  const personas = () => (store.people || S.data.personas);
  const persona = () => personas().find(p => p.id === store.persona) || personas()[0];
  const rules = () => ({ ...DEFAULT_RULES, ...(store.rules || {}) });
  const EVENT_W = { 'Deal': 1, 'Ruling': 0.95, 'Regulation in force': 0.95, 'Regulatory action': 0.95, 'Platform change': 0.85, 'Partner strategy': 0.85, 'Market shift': 0.8, 'Product claim': 0.7, 'Product change': 0.75 };
  const LEVEL_PTS = { 1: 100, 2: 80, 3: 60, 4: 50, 5: 40 };

  function withEdits(card) {
    const e = store.edits[card.id];
    return e ? { ...card, headline: e.headline || card.headline, bullets: e.bullets?.length ? e.bullets : card.bullets, edited: true } : card;
  }
  function scoreCard(card) {
    const wl = watchlist();
    const entW = (card.entities || []).reduce((s, id) => s + ((wl.find(w => w.id === id) || {}).weight || 0), 0);
    const entity = Math.min(1, entW / 4);
    const event = EVENT_W[card.eventType] || 0.6;
    const minTier = Math.min(...(card.sources || [{ tier: 3 }]).map(s => s.tier || 3));
    const source = minTier === 1 ? 1 : minTier === 2 ? 0.9 : 0.75;
    const exclusivity = card.exclusivity === 'High' ? 0.1 : card.exclusivity === 'Medium' ? 0.05 : 0;
    const score = Math.min(1, entity * event * source + exclusivity);
    return { score: Math.round(score * 100) / 100, entity: Math.round(entity * 100) / 100, event, source, exclusivity };
  }
  function liveToCard(s) {
    const wl = watchlist();
    const ents = wl.filter(w => (s.entities || []).includes(w.name));
    const fn = [...new Set(ents.flatMap(e => e.functions || []))].filter(f => f !== 'All');
    return {
      id: s.id, status: 'pending', kind: 'New', level: s.level || 5, live: true,
      seenAt: s.date ? fmtTime(s.date) : 'just now',
      headline: s.headline, bullets: ['Publisher headline and link only until Comms approves'],
      connected: (s.entities || []).join(', ') || (s.ai === 2 ? 'Flagged as must see by the AI judge' : ''), functions: fn.length ? fn : ['CEO'], entities: ents.map(e => e.id),
      eventType: s.eventType, singleSource: s.singleSource, translatedFrom: s.translated ? s.language : null,
      protected: /Regulation/.test(s.eventType || ''), score: s.score, parts: s.parts,
      sources: [{ name: s.source, title: s.headline, url: s.url, date: s.date, tier: s.tier, open: true }, ...(s.others || []).map(o => ({ name: o.source, title: o.title, url: o.url, tier: 3, open: true }))],
      summary: s.summary,
    };
  }
  function allCards() {
    const base = S.data.cards.map(withEdits);
    const liveCards = (store.liveCards || []).map(withEdits);
    return [...liveCards, ...base];
  }
  function cardStatus(card) {
    const a = store.approvals[card.id];
    if (a === 'killed') return 'killed';
    if (a === 'approved') return 'approved';
    return card.status;
  }
  function pendingCards() {
    const liveOk = S.live && !S.live.error && (S.live.stories || []).length;
    const r = rules();
    const aiOn = liveOk && S.live.ai && S.live.ai.used;
    const fromLive = liveOk ? S.live.stories.filter(s => aiOn ? s.ai === 2 : ((s.tier || 3) <= Math.max(r.liveTierMax, 2) || s.score >= 0.6)).slice(0, 3).map(liveToCard) : [];
    const snap = allCards().filter(c => c.status === 'pending');
    const list = fromLive.length ? fromLive : snap;
    return list.filter(c => !store.approvals[c.id]);
  }
  function relevance(card, p) {
    if (p.id === 'ceo') return 15;
    return (card.functions || []).some(f => p.functions.includes(f)) ? 15 : 0;
  }
  function buildFeed() {
    const p = persona();
    const r = rules();
    const cards = allCards();
    const approved = cards.filter(c => cardStatus(c) === 'approved');
    const eligible = approved.filter(c => p.id === 'ceo' || c.level <= 2 || relevance(c, p) > 0);
    const ranked = eligible.map(c => ({ c, pts: LEVEL_PTS[c.level] + relevance(c, p) + scoreCard(c).score * 10 })).sort((a, b) => b.pts - a.pts).map(x => x.c);
    const cap = Number(r.cap) || 5;
    const top = ranked.slice(0, cap);
    const more = [...ranked.slice(cap), ...approved.filter(c => !eligible.includes(c))];
    const corrections = (store.corrections || []).map(x => ({ id: 'fix-' + x.id, status: 'correction', kind: 'Correction', headline: x.text, previously: `this card you saw earlier, "${x.headline}"`, bullets: [], connected: 'Issued by the Comms desk after a reader flag', functions: [], sources: [], correctionOf: x.cardId, ts: x.ts }));
    const pending = pendingCards();
    const earlier = cards.filter(c => cardStatus(c) === 'earlier');
    // Top 5 first, then everything else for the day: nothing is dropped, only ordered.
    return { corrections, top, more, pending, earlier, all: [...corrections, ...top, ...pending, ...more, ...earlier] };
  }

  // ---------- card rendering ----------
  const STATUS_LABEL = { approved: 'Verified by Comms today', pending: 'New and unverified', earlier: 'Unread', correction: 'Correction from Comms' };
  function cardHTML(card, opts = {}) {
    const st = card.status === 'correction' ? 'correction' : (opts.status || cardStatus(card));
    let label = STATUS_LABEL[st] || '';
    if (st === 'approved' && card.live) label = `Verified today, first seen live at ${esc(card.seenAt)}`;
    if (st === 'approved' && card.status === 'pending' && !card.live) label = `Verified today, first seen live at ${esc(card.seenAt)}`;
    if (st === 'pending') label = `New and unverified, seen ${esc(card.seenAt || 'recently')}`;
    if (st === 'earlier') label = 'Unread' + (card.earlierLabel ? ', ' + esc(card.earlierLabel.replace(/, unread$/i, '').replace(/^./, ch => ch.toLowerCase())) : '');
    const pills = [];
    if (card.kind === 'New') pills.push('<span class="pill blue">New</span>');
    if (card.kind === 'Update') pills.push('<span class="pill accent">Update</span>');
    if (card.kind === 'Pattern') pills.push(`<span class="pill accent">Pattern${card.patternNote ? ': ' + esc(card.patternNote) : ''}</span>`);
    if (card.translatedFrom) pills.push(`<span class="pill"><i class="ti ti-language" aria-hidden="true"></i>Translated from ${esc(card.translatedFrom)}</span>`);
    if (card.singleSource) pills.push('<span class="pill">Single source</span>');
    if (card.protected && st === 'pending') pills.push('<span class="pill fix"><i class="ti ti-bell" aria-hidden="true"></i>On-call analyst alerted</span>');
    if (card.edited) pills.push('<span class="pill">Edited by Comms</span>');
    const srcs = (card.sources || []);
    const open = srcs.find(s => s.open) || srcs[0];
    const sc = scoreCard(card);
    return `
      <div class="status"><span class="dot" aria-hidden="true"></span><span>${label}</span></div>
      ${pills.length ? `<div class="meta" style="margin-top:8px">${pills.join('')}</div>` : ''}
      <h3 class="headline">${esc(card.headline)}</h3>
      ${card.previously ? `<div class="prev"><b>${card.kind === 'Correction' ? 'Corrects' : 'Previously'}:</b> ${esc(card.previously)}</div>${card.kind === 'Update' ? '<div class="small" style="font-weight:600;margin-bottom:4px">New since then</div>' : ''}` : ''}
      <ul>${(card.bullets || []).map(b => `<li>${esc(b)}</li>`).join('')}</ul>
      ${card.connected ? `<div class="conn"><i class="ti ti-link" aria-hidden="true"></i> Connected to: ${esc(card.connected)}</div>` : ''}
      ${(card.functions || []).length ? `<div class="meta">${card.functions.map(f => `<span class="pill">${esc(f)}</span>`).join('')}</div>` : ''}
      ${srcs.length ? `<div class="src">${srcs.length} source${srcs.length > 1 ? 's' : ''}. Main link: ${open ? `<a href="${esc(open.url)}" target="_blank" rel="noopener">${esc(open.name)}</a>${open.open === false ? ' (may be paywalled)' : ''}` : ''}</div>` : ''}
      ${opts.noActions ? '' : `<div class="actions">
        ${card.threadId ? `<button class="small" data-act="story" data-thread="${esc(card.threadId)}" data-card="${esc(card.id)}"><i class="ti ti-timeline" aria-hidden="true"></i>Story so far</button>` : ''}
        ${card.status !== 'correction' ? `<button class="small" data-act="why"><i class="ti ti-info-circle" aria-hidden="true"></i>Why this card</button>` : ''}
      </div>
      <div class="why" hidden>
        <table>
          <tr><td>Priority</td><td>${esc(priorityLabel(card.level))}</td></tr>
          <tr><td>Watchlist match</td><td>${sc.entity} (${esc((card.entities || []).map(id => (watchlist().find(w => w.id === id) || {}).name || id).join(', ') || 'none')})</td></tr>
          <tr><td>Event type</td><td>${esc(card.eventType || 'Other')} (${sc.event})</td></tr>
          <tr><td>Source strength</td><td>${sc.source}</td></tr>
          <tr><td>Exclusivity bonus</td><td>${sc.exclusivity}</td></tr>
          <tr><td><b>Score</b></td><td><b>${sc.score}</b></td></tr>
        </table>
        <div class="tiny muted" style="margin-top:6px">Outlet counts are only used to merge duplicates, never to raise a score.</div>
      </div>`}`;
  }
  function wireCardActions(root) {
    $$('[data-act="why"]', root).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); const w = b.closest('.card').querySelector('.why'); w.hidden = !w.hidden; }));
    $$('[data-act="story"]', root).forEach(b => b.addEventListener('click', e => { e.stopPropagation(); location.hash = `#/story/${b.dataset.thread}?card=${b.dataset.card}`; }));
  }

  // ---------- executive app ----------
  function phoneShell(inner) {
    return `<section class="phone" aria-label="Need2Knews executive app"><div class="phone-inner">${inner}</div>
      <div id="notifBanner" class="notif-banner" role="status" aria-live="polite" hidden></div>
      <div id="bellSheet" class="bell-sheet" role="dialog" aria-label="Notification settings" hidden></div>
      <div class="flagbar" id="flagbar" aria-live="polite">
        <div class="spread"><span class="small"><b>Flagged.</b> Add a reason? Optional.</span><button class="ghost small" id="flagClose" aria-label="Close"><i class="ti ti-x"></i></button></div>
        <div class="chips">${['Late', 'Maybe wrong', 'Unverified', 'Not for my role', 'Not for our company'].map(x => `<button data-reason="${x}">${x}</button>`).join('')}</div>
      </div></section>`;
  }
  function viewExec(app) {
    const feed = buildFeed();
    const p = persona();
    const key = feed.all.map(c => c.id).join('|') + p.id + (S.filter || 'all');
    if (key !== S.deckKey) { S.deckKey = key; if (S.idx > deckCards(feed).length) S.idx = 0; }
    const mins = Math.max(1, Math.round((feed.top.length * 20 + feed.pending.length * 8) / 60));
    seedUpdates(feed);
    app.innerHTML = phoneShell(`
      <div class="ap-head">
        <div class="logo"><img src="/assets/icon.svg" alt="" width="26" height="26">Need2Knews</div>
        <div class="row" style="gap:10px;flex-wrap:nowrap">
          <div class="date">${esc(S.data.meta.briefLabel.replace(/ \d{4}$/, ''))}<br>${esc(p.title)}, about ${mins} min</div>
          ${bellButtonHTML()}
        </div>
      </div>
      <div class="counts" role="tablist" aria-label="Filter the brief">
        ${[['all', '', `All ${feed.all.length}`], ...(feed.corrections.length ? [['fix', 'fix', `${feed.corrections.length} correction`]] : []), ['verified', 'ok', `${feed.top.length + feed.more.length} verified`], ['new', 'wait', `${feed.pending.length} new &amp; unverified`], ['unread', 'old', `${feed.earlier.length} unread`]]
          .map(([k, c, l]) => `<button role="tab" class="pill chip ${c} ${(S.filter || 'all') === k ? 'sel' : ''}" data-filter="${k}" aria-selected="${(S.filter || 'all') === k}">${l}</button>`).join('')}
      </div>
      <div id="deck" style="flex:1;display:flex;flex-direction:column;min-height:0"></div>`);
    $$('#flagbar [data-reason]').forEach(b => b.addEventListener('click', () => {
      const f = store.flags.find(x => x.id === S.lastFlagged);
      if (f) { f.reason = b.dataset.reason; save(); }
      $('#flagbar').classList.remove('show'); toast('Reason sent to the Comms desk');
    }));
    $('#flagClose').addEventListener('click', () => $('#flagbar').classList.remove('show'));
    wireBell();
    $$('.counts [data-filter]').forEach(b => b.addEventListener('click', () => { S.filter = b.dataset.filter; S.idx = 0; render(); }));
    if (store.mode === 'list') renderList(feed); else renderDeck(feed);
  }

  // ---------- notifications: one rolling notification, never a stack ----------
  function notifState() {
    const n = { on: true, pausedUntil: null, seenAt: null, updates: [], ...(store.notif || {}) };
    if (n.pausedUntil && n.pausedUntil !== 'manual' && new Date(n.pausedUntil) <= new Date()) { n.pausedUntil = null; n.backFromPause = true; }
    return n;
  }
  function setNotif(patch) { store.notif = { ...notifState(), ...patch }; save(); }
  function notifActive(n = notifState()) { return n.on && !n.pausedUntil; }
  function unread(n = notifState()) { return n.updates.filter(u => !n.seenAt || u.at > n.seenAt); }
  function ago(iso) {
    const m = Math.max(0, Math.round((Date.now() - new Date(iso).getTime()) / 60000));
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60);
    if (h < 24) return `${h} hour${h > 1 ? 's' : ''} ago`;
    const d = Math.round(h / 24); return `${d} day${d > 1 ? 's' : ''} ago`;
  }
  function seedUpdates(feed) {
    const n = notifState();
    if (n.seeded) return;
    // Seed with what is waiting right now: corrections and yellow cards, spaced a few minutes apart.
    const now = Date.now();
    const items = [...feed.corrections, ...feed.pending].slice(0, 3).reverse();
    const updates = items.map((c, i) => ({ id: c.id, headline: c.headline, at: new Date(now - (items.length - i) * 4 * 60000).toISOString() }));
    setNotif({ updates, seeded: true });
  }
  function bellButtonHTML() {
    const n = notifState(); const u = unread(n).length + store.flags.filter(f => f.persona === persona().id && f.status !== 'open' && !f.readByReader).length;
    const icon = !n.on || n.pausedUntil ? 'ti-bell-off' : 'ti-bell';
    const label = !n.on ? 'Notifications off' : n.pausedUntil ? 'Notifications paused' : `Notifications on${u ? ', ' + u + ' unread' : ''}`;
    return `<button id="bellBtn" class="bell-btn ${notifActive(n) ? '' : 'muted'}" aria-label="${label}" title="${label}"><i class="ti ${icon}"></i>${notifActive(n) && u ? `<span class="bell-dot">${u}</span>` : ''}</button>`;
  }
  function pauseLabel(n) {
    if (!n.pausedUntil) return '';
    if (n.pausedUntil === 'manual') return 'Paused until you turn it back on';
    return 'Paused until ' + new Date(n.pausedUntil).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' });
  }
  function notifText(n = notifState()) {
    const list = unread(n);
    if (!list.length) return null;
    const latest = list.reduce((a, b) => (a.at > b.at ? a : b));
    const lead = n.backFromPause ? `Welcome back: ${list.length} update${list.length > 1 ? 's' : ''} while you were away` : `${list.length} update${list.length > 1 ? 's' : ''} for you`;
    return { lead, latest, when: ago(latest.at) };
  }
  function renderBanner() {
    const b = $('#notifBanner'); if (!b) return;
    const n = notifState(); const t = notifText(n);
    // Like a phone banner: slides in once per new update, then tucks away. The bell keeps the count.
    const stillShowing = S.bannerShownFor === t?.latest.at && Date.now() < (S.bannerUntil || 0);
    if (!notifActive(n) || !t || n.bannerClosedAt === t.latest.at || (S.bannerShownFor === t.latest.at && !stillShowing)) { b.hidden = true; return; }
    if (!stillShowing) { S.bannerShownFor = t.latest.at; S.bannerUntil = Date.now() + 6000; }
    b.hidden = false;
    clearTimeout(S.bannerTimer); S.bannerTimer = setTimeout(() => { const x = $('#notifBanner'); if (x) x.hidden = true; }, Math.max(0, S.bannerUntil - Date.now()));
    b.innerHTML = `<img src="/assets/icon.svg" alt="" width="34" height="34">
      <div class="nb-body"><div class="spread" style="flex-wrap:nowrap"><b>Need2Knews</b><span class="nb-time">${esc(t.when)}</span></div>
      <div class="nb-lead">${esc(t.lead)}</div><div class="nb-latest">Latest: ${esc(t.latest.headline)}</div></div>
      <button class="ghost small nb-x" aria-label="Dismiss"><i class="ti ti-x"></i></button>`;
    b.onclick = e => {
      if (e.target.closest('.nb-x')) { e.stopPropagation(); setNotif({ bannerClosedAt: t.latest.at }); renderBanner(); return; }
      setNotif({ seenAt: new Date().toISOString(), backFromPause: false }); S.idx = 0; render();
    };
  }
  const CONNECTORS = [
    ['outlook', 'ti-mail', 'Outlook', 'The brief arrives as one email at 07:30. New cards update a single "Need2Knews today" email thread instead of sending more mail.'],
    ['teams', 'ti-brand-teams', 'Microsoft Teams', 'A Need2Knews bot posts the top three cards in your chat with New to me, Knew it and Flag buttons. Later updates edit the same message.'],
    ['slack', 'ti-brand-slack', 'Slack', 'A direct message from the Need2Knews app with the top three cards and swipe buttons. Later updates edit the same message, never a new one.'],
  ];
  const FLAG_STATUS = { open: ['wait', 'Comms is checking'], checked: ['ok', 'Checked: the card is correct'], corrected: ['fix', 'Corrected: everyone who saw it got a correction'] };
  function renderBellSheet() {
    const sh = $('#bellSheet'); if (!sh) return;
    const tab = S.bellTab || 'notify';
    const n = notifState(); const t = notifText(n);
    const canOS = 'Notification' in window;
    const conns = store.connectors || {};
    const myFlags = store.flags.filter(f => f.persona === persona().id).slice().reverse();
    const answered = myFlags.filter(f => f.status !== 'open' && !f.readByReader).length;
    const body = tab === 'notify' ? `
      <label class="switch-row"><span><b>One quiet notification</b><br><span class="tiny muted">A single notification that updates itself as new cards arrive. It never stacks or repeats.</span></span>
        <input type="checkbox" id="bsOn" ${n.on ? 'checked' : ''} role="switch"></label>
      <div class="bs-preview ${notifActive(n) ? '' : 'off'}">
        <div class="tiny muted" style="margin-bottom:6px">What it looks like right now</div>
        ${t ? `<div class="mini-notif"><img src="/assets/icon.svg" alt="" width="22" height="22"><div><b>${esc(t.lead)}</b><div class="tiny muted">Latest ${esc(t.when)}: ${esc(t.latest.headline)}</div></div></div>` : '<div class="tiny muted">Nothing new since you last looked.</div>'}
      </div>
      <div class="tiny muted" style="margin:12px 0 6px">Away or on holiday?</div>
      ${n.pausedUntil ? `<div class="spread"><span class="pill wait"><i class="ti ti-player-pause"></i>${esc(pauseLabel(n))}</span><button class="small" id="bsResume">Resume now</button></div>`
        : `<div class="row">${[['1', 'For a day'], ['7', 'For a week'], ['manual', 'Until I turn it back on']].map(([v, l]) => `<button class="small" data-pause="${v}" ${n.on ? '' : 'disabled'}>${l}</button>`).join('')}</div>`}
      <p class="tiny muted" style="margin:10px 0 0">While paused nothing reaches you. Everything waits in the brief, and one summary greets you when you are back.</p>
      ${canOS ? `<button class="small" id="bsOS" style="margin-top:10px"><i class="ti ti-device-mobile"></i>${Notification.permission === 'granted' ? 'Device notifications allowed' : 'Also show on this device'}</button>` : ''}`
    : tab === 'connect' ? `
      <p class="tiny muted" style="margin:8px 0 10px">Get the brief where you already work. Each one sends the same single update, never a stream.</p>
      ${CONNECTORS.map(([k, ic, name, desc]) => `<div class="conn-row">
        <div class="conn-ico"><i class="ti ${ic}"></i></div>
        <div style="flex:1;min-width:0"><div class="spread" style="flex-wrap:nowrap"><b>${name}</b>${conns[k] ? `<button class="small" data-disc="${k}">Disconnect</button>` : `<button class="small primary" data-conn="${k}">Connect</button>`}</div>
          <div class="tiny muted">${desc}</div>
          ${conns[k] ? `<div class="conn-preview"><span class="pill ok"><i class="ti ti-plug-connected"></i>Connected (demo)</span><div class="tiny" style="margin-top:6px"><b>Need2Knews</b>: ${t ? esc(t.lead) + '. Latest: ' + esc(t.latest.headline) : 'Your brief for today is ready, 5 cards, about 2 minutes.'}</div></div>` : ''}
        </div></div>`).join('')}
      <p class="tiny muted" style="margin-top:8px">Demo only: no account is linked and nothing is sent.</p>`
    : `
      <p class="tiny muted" style="margin:8px 0 10px">Cards you flagged and what Comms did about them.</p>
      ${myFlags.length ? myFlags.map(f => { const [cls, txt] = FLAG_STATUS[f.status] || FLAG_STATUS.open; return `<div class="flag-row"><div class="small" style="font-weight:600">${esc(f.headline)}</div>
        <div class="row" style="margin-top:4px"><span class="pill ${cls}">${txt}</span>${f.reason ? `<span class="pill">You said: ${esc(f.reason)}</span>` : ''}</div>
        ${f.reply ? `<div class="tiny muted" style="margin-top:4px">${esc(f.reply)}</div>` : ''}</div>`; }).join('') : '<div class="tiny muted">You have not flagged anything. Swipe a card down to flag it.</div>'}`;
    sh.innerHTML = `
      <div class="spread"><h3 style="font-size:17px">Your Need2Knews</h3><button class="ghost small" id="bsClose" aria-label="Close"><i class="ti ti-x"></i></button></div>
      <div class="sheet-tabs" role="tablist">
        <button data-bt="notify" class="${tab === 'notify' ? 'on' : ''}">Notifications</button>
        <button data-bt="connect" class="${tab === 'connect' ? 'on' : ''}">Connect apps</button>
        <button data-bt="flags" class="${tab === 'flags' ? 'on' : ''}">My flags${answered ? ` <span class="bell-dot inline">${answered}</span>` : ''}</button>
      </div>${body}`;
    $('#bsClose').onclick = () => { sh.hidden = true; };
    $$('[data-bt]', sh).forEach(b => b.onclick = e => { e.stopPropagation(); S.bellTab = b.dataset.bt; if (b.dataset.bt === 'flags') { store.flags.forEach(f => { if (f.persona === persona().id && f.status !== 'open') f.readByReader = true; }); save(); } renderBellSheet(); refreshBellIcon(); });
    $('#bsOn') && ($('#bsOn').onchange = e => { setNotif({ on: e.target.checked, pausedUntil: null }); refreshBell(); toast(e.target.checked ? 'Notification on' : 'Notification off'); });
    $$('[data-pause]', sh).forEach(b => b.onclick = () => {
      const v = b.dataset.pause;
      setNotif({ pausedUntil: v === 'manual' ? 'manual' : new Date(Date.now() + Number(v) * 86400000).toISOString() });
      refreshBell(); toast('Paused. Nothing will reach you until then');
    });
    $('#bsResume')?.addEventListener('click', () => { setNotif({ pausedUntil: null, backFromPause: unread().length > 0, bannerClosedAt: null }); S.bannerShownFor = null; sh.hidden = true; refreshBell(); });
    $('#bsOS')?.addEventListener('click', async () => {
      try { const r = await Notification.requestPermission(); toast(r === 'granted' ? 'Allowed. One notification, replaced in place' : 'Not allowed on this device'); } catch { toast('This browser cannot show notifications'); }
      renderBellSheet();
    });
    $$('[data-conn]', sh).forEach(b => b.onclick = () => { store.connectors = { ...(store.connectors || {}), [b.dataset.conn]: true }; save(); toast('Connected (demo)'); renderBellSheet(); });
    $$('[data-disc]', sh).forEach(b => b.onclick = () => { const c = { ...(store.connectors || {}) }; delete c[b.dataset.disc]; store.connectors = c; save(); renderBellSheet(); });
  }
  function refreshBellIcon() { const b = $('#bellBtn'); if (b) { b.outerHTML = bellButtonHTML(); $('#bellBtn').addEventListener('click', bellClick); } }
  function refreshBell() {
    refreshBellIcon();
    renderBanner();
    if (!$('#bellSheet')?.hidden) renderBellSheet();
  }
  function bellClick(e) { e.stopPropagation(); const sh = $('#bellSheet'); sh.hidden = !sh.hidden; if (!sh.hidden) renderBellSheet(); }
  function wireBell() {
    $('#bellBtn')?.addEventListener('click', bellClick);
    renderBanner();
  }
  // Called when something new arrives (live lane, a correction, or the demo button).
  function pushUpdate(headline) {
    const n = notifState();
    const u = { id: 'u' + Date.now(), headline, at: new Date().toISOString() };
    setNotif({ updates: [...n.updates, u].slice(-30), bannerClosedAt: null });
    if (notifActive() && 'Notification' in window && Notification.permission === 'granted') {
      const t = notifText();
      try { new Notification('Need2Knews', { body: `${t.lead}. Latest: ${headline}`, tag: 'daybreak-digest', renotify: false, icon: '/assets/icon-192.png' }); } catch {}
    }
    if (currentRoute().name === 'exec') refreshBell();
  }
  setInterval(() => { const sh = $('#bellSheet'); if (sh && !sh.hidden) renderBellSheet(); }, 30000);

  // ---------- guided tour (demo only, started from the demo panel) ----------
  const TOUR = [
    ['.ap-head .logo', 'Your morning brief', 'One feed a day, about two minutes. Comms has already checked the green cards.'],
    ['#bellBtn', 'The bell', 'One quiet notification that updates itself: "3 updates, latest 2 min ago". It never stacks. Pause it while you are away, connect Outlook, Teams or Slack, and see what Comms did with your flags.'],
    ['.counts', 'Filter your brief', 'Tap a chip to see only verified cards, only new and unverified ones, or only unread cards from earlier days. Tap All to go back.'],
    ['#stage .card:not(.under) .status', 'Card colour and status', 'Green: verified by Comms today. Yellow: new and unverified, from a trusted source, no AI text yet. Grey: unread from earlier days. Red: a correction.'],
    ['#stage .card:not(.under) .meta', 'Labels', 'New, Update (what changed since last time), Pattern (third similar event in a month), Single source and Translated tell you how much to trust and why it is here.'],
    ['#stage .card:not(.under) .actions', 'Go deeper', '"Story so far" opens the background, a timeline and an ask box with cited answers. "Why this card" shows exactly how it was scored.'],
    ['.controls', 'Swipe to respond', 'Right: new to me. Left: I already knew. Up: share with a colleague. These never reorder anyone\'s brief; they tell Comms which sources add value.'],
    ['[data-go="flag"]', 'Flag anything off', 'Swipe down or tap Flag. A reason is optional and never stops you. If Comms finds an error, everyone who saw the card gets a correction.'],
    ['.hint', 'Then you are done', 'The deck ends with "All caught up". No endless feed.'],
  ];
  function startTour() {
    if (innerWidth < 1100) setPanel(false);
    store.onboarded = true; store.mode = 'swipe'; save(); S.idx = 0;
    if (currentRoute().name !== 'exec') location.hash = '#/exec'; else render();
    setTimeout(() => showTourStep(0), 350);
  }
  function endTour() { $('#tour')?.remove(); window.removeEventListener('resize', S.tourResize); document.removeEventListener('keydown', S.tourKey); }
  function showTourStep(i) {
    endTour();
    const steps = TOUR.filter(([sel]) => $(sel));
    if (!steps.length) return;
    i = Math.max(0, Math.min(i, steps.length - 1));
    const [sel, title, text] = steps[i];
    const el = $(sel); el.scrollIntoView({ block: 'nearest' });
    const r = el.getBoundingClientRect(); const pad = 6;
    const wrap = document.createElement('div'); wrap.id = 'tour';
    const below = r.bottom + 190 < innerHeight;
    const left = Math.max(10, Math.min(r.left, innerWidth - 330));
    wrap.innerHTML = `<div class="tour-hole" style="left:${r.left - pad}px;top:${r.top - pad}px;width:${r.width + pad * 2}px;height:${r.height + pad * 2}px"></div>
      <div class="tour-tip" role="dialog" aria-label="${esc(title)}" style="left:${left}px;${below ? `top:${r.bottom + 14}px` : `bottom:${innerHeight - r.top + 14}px`}">
        <div class="tiny muted">${i + 1} of ${steps.length}</div><h3 style="margin:4px 0 6px">${esc(title)}</h3><p class="small" style="margin:0">${esc(text)}</p>
        <div class="spread" style="margin-top:12px"><button class="ghost small" data-t="end">Skip tour</button><div class="row">${i ? '<button class="small" data-t="back">Back</button>' : ''}<button class="small primary" data-t="next">${i === steps.length - 1 ? 'Done' : 'Next'}</button></div></div>
      </div>`;
    document.body.appendChild(wrap);
    wrap.querySelector('[data-t="end"]').onclick = endTour;
    wrap.querySelector('[data-t="back"]')?.addEventListener('click', () => showTourStep(i - 1));
    wrap.querySelector('[data-t="next"]').onclick = () => (i === steps.length - 1 ? endTour() : showTourStep(i + 1));
    wrap.querySelector('[data-t="next"]').focus();
    S.tourResize = () => showTourStep(i); window.addEventListener('resize', S.tourResize);
    S.tourKey = e => { if (e.key === 'Escape') endTour(); if (e.key === 'ArrowRight') showTourStep(i + 1); if (e.key === 'ArrowLeft') showTourStep(i - 1); };
    document.addEventListener('keydown', S.tourKey);
  }

  function deckCards(feed) {
    const f = S.filter || 'all';
    return f === 'verified' ? [...feed.top, ...feed.more] : f === 'new' ? feed.pending : f === 'unread' ? feed.earlier : f === 'fix' ? feed.corrections : feed.all;
  }
  function lastSwipe(card) {
    const own = store.swipes.filter(x => x.cardId === card.id && x.persona === persona().id);
    return own[own.length - 1];
  }
  function renderDeck(feed) {
    const deck = $('#deck');
    const cards = deckCards(feed);
    if (S.idx >= cards.length) {
      const own = store.swipes.filter(s => s.persona === persona().id);
      const n = own.filter(s => s.dir === 'new').length, k = own.filter(s => s.dir === 'knew').length, sh = own.filter(s => s.dir === 'share').length, fl = own.filter(s => s.dir === 'flag').length;
      deck.innerHTML = `<div class="endcard">
        <div style="width:54px;height:54px;border-radius:50%;background:var(--lime);display:grid;place-items:center;margin:0 auto"><i class="ti ti-check" style="font-size:28px" aria-hidden="true"></i></div>
        <h2 style="margin-top:10px">${(S.filter || 'all') === 'all' ? 'All caught up' : 'Done with this filter'}</h2>
        <p class="small muted">${n} new to you, ${k} already knew, ${sh} shared, ${fl} flagged</p>
        <div class="row" style="justify-content:center;margin-top:12px">${cards.length ? '<button id="backOne"><i class="ti ti-arrow-back-up"></i>Back to last card</button>' : ''}<button id="again"><i class="ti ti-refresh"></i>Start again</button><button id="toList">See everything as a list</button></div>
      </div>`;
      $('#again').addEventListener('click', () => { S.idx = 0; render(); });
      $('#backOne')?.addEventListener('click', () => { S.idx = Math.max(0, cards.length - 1); render(); });
      $('#toList').addEventListener('click', () => { store.mode = 'list'; save(); render(); });
      return;
    }
    deck.innerHTML = `<div class="stage" id="stage"></div>
      <div class="controls">
        <button data-go="knew" aria-label="Already knew"><i class="ti ti-arrow-left"></i>Knew it</button>
        <button data-go="flag" aria-label="Flag"><i class="ti ti-flag"></i>Flag</button>
        <button data-go="share" aria-label="Share"><i class="ti ti-share-2"></i>Share</button>
        <button data-go="new" aria-label="New to me"><i class="ti ti-arrow-right"></i>New to me</button>
      </div>
      <div class="deck-nav"><button class="ghost small" id="prevCard" ${S.idx === 0 ? 'disabled' : ''} aria-label="Previous card"><i class="ti ti-chevron-left"></i>Back</button><span class="hint" id="hint">${S.idx + 1} of ${cards.length}${feed.more.includes(cards[S.idx]) ? ', beyond your top ' + feed.top.length : ''}</span><button class="ghost small" id="nextCard" aria-label="Next card without marking">Skip<i class="ti ti-chevron-right"></i></button></div>`;
    const stage = $('#stage');
    if (cards[S.idx + 1]) {
      const u = document.createElement('div'); u.className = `card under ${statusClass(cards[S.idx + 1])}`; u.innerHTML = cardHTML(cards[S.idx + 1], { noActions: true }); stage.appendChild(u);
    }
    const top = document.createElement('div');
    top.className = `card ${statusClass(cards[S.idx])}`;
    top.innerHTML = cardHTML(cards[S.idx]);
    top.tabIndex = 0;
    stage.appendChild(top);
    wireCardActions(top);
    attachDrag(top);
    if (false) { // first-run overlay replaced by the presenter's guided tour
      const t = document.createElement('div');
      t.className = 'tutorial';
      t.innerHTML = `<span class="pill lime">How it works</span><h2 style="margin-top:10px">Read a card, then swipe it away</h2>
        <table class="t" style="margin-top:8px"><tr><td><i class="ti ti-arrow-right"></i> Right</td><td>New to me</td></tr><tr><td><i class="ti ti-arrow-left"></i> Left</td><td>Already knew</td></tr><tr><td><i class="ti ti-arrow-up"></i> Up</td><td>Share</td></tr><tr><td><i class="ti ti-arrow-down"></i> Down</td><td>Flag it. A reason is optional and never stops you.</td></tr></table>
        <p class="small muted">Green cards are checked by your Comms team. Yellow ones just came up. "Story so far" gives the background.</p>
        <button class="primary" id="gotit" style="margin-top:6px">Got it</button>`;
      stage.appendChild(t);
      $('#gotit').addEventListener('click', () => { store.onboarded = true; save(); t.remove(); });
    }
    $$('[data-go]', deck).forEach(b => b.addEventListener('click', () => go(b.dataset.go)));
    $('#prevCard').addEventListener('click', () => step(-1));
    $('#nextCard').addEventListener('click', () => step(1));
    const ls = lastSwipe(cards[S.idx]);
    if (ls) { const st = top.querySelector('.status'); if (st) st.insertAdjacentHTML('afterend', `<div class="seen-note"><i class="ti ti-history"></i>You marked this: ${esc({ new: 'new to me', knew: 'knew it', share: 'shared', flag: 'flagged' }[ls.dir] || ls.dir)}. Swipe again to change it.</div>`); }
  }
  function step(d) {
    const n = deckCards(buildFeed()).length;
    S.idx = Math.max(0, Math.min(n, S.idx + d));
    renderDeck(buildFeed());
  }
  function statusClass(c) { return c.status === 'correction' ? 'correction' : cardStatus(c); }

  function renderList(feed) {
    const deck = $('#deck');
    const f = S.filter || 'all';
    if (f !== 'all') feed = { ...feed, corrections: f === 'fix' ? feed.corrections : [], top: f === 'verified' ? feed.top : [], more: f === 'verified' ? feed.more : [], pending: f === 'new' ? feed.pending : [], earlier: f === 'unread' ? feed.earlier : [] };
    const sec = (title, list) => list.length ? `<div class="list-section">${title}</div>${list.map(c => `<div class="card static ${statusClass(c)}" data-id="${esc(c.id)}">${cardHTML(c)}</div>`).join('')}` : '';
    deck.innerHTML = `<div class="phone-scroll">${sec('Corrections', feed.corrections) + sec('Your top ' + feed.top.length + ', verified today', feed.top) + sec('New and unverified', feed.pending) + sec('Also verified today', feed.more) + sec('Unread from earlier', feed.earlier)}</div>`;
    wireCardActions(deck);
  }
  function attachDrag(el) {
    let sx = 0, sy = 0, dx = 0, dy = 0, on = false, moved = false;
    el.addEventListener('pointerdown', e => {
      if (e.target.closest('button, a')) return;
      on = true; moved = false; sx = e.clientX; sy = e.clientY; el.style.transition = 'none';
      try { el.setPointerCapture(e.pointerId); } catch {}
    });
    el.addEventListener('pointermove', e => {
      if (!on) return; dx = e.clientX - sx; dy = e.clientY - sy;
      if (Math.abs(dx) + Math.abs(dy) > 6) moved = true;
      el.style.transform = `translate(${dx}px, ${dy}px) rotate(${dx / 22}deg)`;
      const h = $('#hint'); if (h) h.textContent = dx > 60 ? 'Release: new to me' : dx < -60 ? 'Release: already knew' : dy < -60 ? 'Release: share' : dy > 60 ? 'Release: flag' : `Card ${S.idx + 1}`;
    });
    const end = () => {
      if (!on) return; on = false;
      if (dx > 90) go('new'); else if (dx < -90) go('knew'); else if (dy < -80) go('share'); else if (dy > 80) go('flag');
      else { el.style.transition = 'transform .2s ease'; el.style.transform = ''; }
      dx = 0; dy = 0;
    };
    el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end);
  }

  function go(dir) {
    const feed = buildFeed();
    const card = deckCards(feed)[S.idx]; if (!card) return;
    const el = $('#stage .card:not(.under):not(.static)');
    const p = persona();
    const rec = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, cardId: card.id, headline: card.headline, dir, persona: p.id, kind: card.kind, level: card.level, group: groupOf(card), ts: new Date().toISOString() };
    store.swipes.push(rec); if (store.swipes.length > 500) store.swipes = store.swipes.slice(-500);
    if (dir === 'flag') { store.flags.push({ ...rec, reason: null, status: 'open' }); S.lastFlagged = rec.id; }
    save();
    if (dir === 'share') { try { if (navigator.share && card.sources?.[0]?.url) navigator.share({ title: card.headline, url: card.sources[0].url }).catch(() => {}); } catch {} toast('Shared with a colleague (demo)'); }
    if (dir === 'new') toast('Marked new to you');
    if (dir === 'knew') toast('Marked already knew');
    if (dir === 'flag') { const fb = $('#flagbar'); fb.classList.add('show'); clearTimeout(S.flagTimer); S.flagTimer = setTimeout(() => fb.classList.remove('show'), (rules().flagSeconds || 5) * 1000); }
    if (el) {
      el.style.transition = 'transform .25s ease, opacity .25s ease';
      el.style.transform = dir === 'new' ? 'translate(420px,0) rotate(14deg)' : dir === 'knew' ? 'translate(-420px,0) rotate(-14deg)' : dir === 'share' ? 'translate(0,-560px)' : 'translate(0,560px)';
      el.style.opacity = '0';
    }
    setTimeout(() => { S.idx += 1; const d = $('#deck'); if (d && currentRoute().name === 'exec' && store.mode !== 'list') renderDeck(buildFeed()); }, 250);
  }
  function groupOf(card) {
    const t = Math.min(...(card.sources || [{ tier: 3 }]).map(s => s.tier || 3));
    return t === 1 ? 'Primary sources (regulators, newsrooms)' : t === 2 ? 'Trade press' : 'Business press';
  }
  function onKey(e) {
    if (currentRoute().name !== 'exec' || store.mode === 'list' || $('#tour')) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.key === 'Backspace' || e.key === 'PageUp') { e.preventDefault(); step(-1); return; }
    if (e.key === 'PageDown') { e.preventDefault(); step(1); return; }
    const map = { ArrowRight: 'new', ArrowLeft: 'knew', ArrowUp: 'share', ArrowDown: 'flag' };
    if (map[e.key]) { e.preventDefault(); go(map[e.key]); }
  }

  // ---------- story so far ----------
  function viewStory(app, r) {
    const t = S.data.threads[r.id];
    const card = allCards().find(c => c.id === r.params.card);
    if (!t) { app.innerHTML = `<div class="story panel">Story not found. <a href="#/exec">Back to the brief</a></div>`; return; }
    const ans = S.answers[r.id] || [];
    const hasSerp = !!S.health?.keys?.SERPAPI_API_KEY;
    const prevScroll = currentRoute().name === 'story' ? $('.phone-scroll')?.scrollTop : 0;
    app.innerHTML = phoneShell(`
      <div class="phone-scroll story">
        <button class="small" id="back"><i class="ti ti-arrow-left"></i>Back to the brief</button>
        <div style="margin-top:12px">
          <div class="pill violet">Story so far</div>
          <div style="height:6px"></div>
          <h1>${esc(t.title)}</h1>
        </div>
        <div class="sec">
          <h3>Background</h3>
          <p class="small" style="margin:6px 0 0">${esc(t.background)}</p>
        </div>
        <div class="sec">
          <h3>Timeline</h3>
          <div class="timeline">
            ${t.timeline.map((e, i) => `<div class="ev ${i === t.timeline.length - 1 ? 'now' : ''}"><div class="when">${fmtDate(e.date)}</div>${esc(e.text)} ${e.url ? `<a class="tiny" href="${esc(e.url)}" target="_blank" rel="noopener">${esc(e.source)}</a>` : `<span class="tiny muted">${esc(e.source)}</span>`}</div>`).join('')}
          </div>
        </div>
        <div>
          <div class="sec"><h3>What's next</h3><ul class="small" style="margin:6px 0 0;padding-left:18px">${t.whatsNext.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>
          <div class="sec"><h3>Key players</h3><div class="row" style="margin-top:6px">${t.players.map(x => `<span class="pill">${esc(x)}</span>`).join('')}</div></div>
        </div>
        <div class="sec">
          <h3>Ask about this story</h3>
          <p class="tiny muted" style="margin:4px 0 0">Answers come only from this story's sources and cite them. Interpretation is marked as analysis.</p>
          <div class="qchips">${t.suggested.map((s, i) => `<button data-q="${i}">${esc(s.q)}</button>`).join('')}</div>
          <form id="askForm" class="row" style="flex-wrap:nowrap">
            <label class="sr-only" for="askInput">Your question</label>
            <input id="askInput" type="text" maxlength="300" placeholder="Ask anything about this story">
            <button class="primary" type="submit" aria-label="Ask"><i class="ti ti-send"></i></button>
          </form>
          <div id="askErr" class="tiny" style="color:var(--fix-ink);margin-top:4px"></div>
          ${hasSerp ? `<label class="tiny row" style="margin-top:6px"><input type="checkbox" id="useWeb" style="width:auto"> Also search Google News (SerpApi)</label>` : ''}
          <div id="answers">${ans.map(answerHTML).join('')}</div>
          <p class="tiny muted" style="margin-top:10px">Not enough here? <a href="https://news.google.com/search?q=${encodeURIComponent(t.title)}" target="_blank" rel="noopener">Search Google News</a></p>
        </div>
      </div>`);
    if (prevScroll) $('.phone-scroll').scrollTop = prevScroll;
    $('#back').addEventListener('click', () => { location.hash = '#/exec'; });
    $$('[data-q]').forEach(b => b.addEventListener('click', () => {
      const s = t.suggested[Number(b.dataset.q)];
      pushAnswer(r.id, { q: s.q, a: s.a, refs: t.refs.filter(x => (s.cites || []).includes(x.n)), via: 'Prepared answer, checked before launch' });
    }));
    $('#askInput').addEventListener('input', () => { $('#askErr').textContent = ''; });
    $('#askForm').addEventListener('submit', async e => {
      e.preventDefault();
      const q = $('#askInput').value.trim();
      if (!q) { $('#askErr').textContent = 'Type a question first'; return; }
      $('#askInput').value = '';
      const pendingId = Date.now();
      pushAnswer(r.id, { id: pendingId, q, a: 'Thinking, using this story\'s sources only...', refs: [], via: '' });
      const res = await api('/api/ask', { method: 'POST', body: JSON.stringify({ question: q, useWeb: !!$('#useWeb')?.checked, thread: { title: t.title, background: t.background, timeline: t.timeline, facts: card?.bullets || [], cardSource: card?.sources?.[0]?.name, cardUrl: card?.sources?.[0]?.url } }) });
      const list = S.answers[r.id]; const item = list.find(x => x.id === pendingId);
      if (res.ok && res.data.answer) { item.a = res.data.answer; item.refs = res.data.refs || []; item.via = `Live answer from ${res.data.provider} (${res.data.model})${res.data.web ? ' with Google News results' : ''}`; }
      else { item.a = `The AI is not available right now (${res.data?.reason || res.data?.error || 'no key'}). Try a suggested question above, or search Google News below.`; item.via = 'Fallback'; }
      render();
    });
  }
  function pushAnswer(id, a) { (S.answers[id] = S.answers[id] || []).unshift(a); render(); }
  function answerHTML(a) {
    const cite = x => esc(x).replace(/\[(\d+)\]/g, '<sup>[$1]</sup>');
    const [fact, ...rest] = String(a.a).split(/\n*\s*Analysis:\s*/);
    const analysis = rest.join(' ').trim();
    return `<div class="answer"><div class="q">${esc(a.q)}</div><div>${cite(fact.trim())}</div>
      ${analysis ? `<div class="analysis"><div class="tiny" style="font-weight:600">Interpretation, not stated in the sources</div>${cite(analysis)}</div>` : ''}
      ${a.refs?.length ? `<div class="refs">${a.refs.map(r => `[${r.n}] ${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name)}`).join('<br>')}</div>` : ''}
      ${a.via ? `<div class="tiny muted" style="margin-top:6px">${esc(a.via)}</div>` : ''}</div>`;
  }

  // ---------- comms desk ----------
  function viewDesk(app, r) {
    const tab = r.params.tab || 'pool';
    const live = S.live;
    const counts = live && !live.error && live.counts?.feedsOk > 0 ? live.counts : null;
    const openFlags = store.flags.filter(f => f.status === 'open').length;
    app.innerHTML = appFrame('Comms desk', `
      <div class="spread"><div><h1>Today's brief, ${esc(S.data.meta.briefLabel)}</h1></div>
      <div class="row">${onDutyHTML()}</div></div>
      <div class="grid4" style="margin-top:14px">
        <div class="metric"><div class="label">Articles read from feeds just now</div><div class="value">${counts ? counts.articles.toLocaleString() : (S.liveLoading ? '...' : 'n/a')}</div></div>
        <div class="metric"><div class="label">${live && live.ai && live.ai.used ? 'AI judged relevant, grouped' : 'Watchlist matches, grouped'}</div><div class="value">${counts ? `${counts.matched} into ${counts.stories}` : (S.liveLoading ? '...' : 'n/a')}</div></div>
        <div class="metric"><div class="label">Cards in today's pool</div><div class="value">${allCards().filter(c => ['approved', 'pending'].includes(c.status)).length}</div></div>
        <div class="metric"><div class="label">Flags open</div><div class="value">${openFlags}</div></div>
      </div>
      ${!counts ? `<div class="notice" style="margin-top:12px">${S.liveLoading ? 'Reading the live feeds now, this takes a few seconds.' : 'Live feeds could not be reached just now. ' + (live?.error ? esc(live.error) : '') + ' The snapshot below still works.'}</div>` : ''}
      <div class="subtabs" role="tablist">
        ${[['pool', 'Today\'s pool'], ['live', 'Live lane'], ['flags', `Flags (${openFlags})`], ['report', 'Source report'], ['merged', 'Auto-merged']].map(([k, l]) => `<button role="tab" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}
      </div>
      <div id="deskBody"></div>`);
    $$('.subtabs [data-tab]').forEach(b => b.addEventListener('click', () => { location.hash = `#/desk?tab=${b.dataset.tab}`; }));
    const body = $('#deskBody');
    ({ pool: deskPool, live: deskLive, flags: deskFlags, report: deskReport, merged: deskMerged })[tab](body);
  }

  const DESKS = [['Dubai', 'Asia/Dubai'], ['Mumbai', 'Asia/Kolkata'], ['Zurich', 'Europe/Zurich'], ['New York', 'America/New_York'], ['Los Angeles', 'America/Los_Angeles']];
  function deskHour(tz) { return Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: tz }).format(new Date())); }
  function deskTime(tz) { return new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: tz }).format(new Date()); }
  function onDutyHTML() {
    const awake = DESKS.filter(([, tz]) => { const h = deskHour(tz); return h >= 6 && h < 22; });
    return awake.length
      ? `<span class="pill ok"><i class="ti ti-users-group"></i>Approver on duty: ${awake.map(([n, tz]) => `${n} ${deskTime(tz)}`).join(', ')}</span>`
      : `<span class="pill wait"><i class="ti ti-clock-hour-4"></i>No desk awake. New items wait in yellow</span>`;
  }
  function priorityLabel(level) { const l = (S.data.levels.find(x => x.level === level) || {}).name || ''; return `Priority ${level}: ${l}`; }
  function deskPool(body) {
    const order = { pending: 0, approved: 1, killed: 2 };
    const cards = allCards().filter(c => c.status !== 'earlier').sort((a, b) => (order[cardStatus(a)] ?? 1) - (order[cardStatus(b)] ?? 1) || a.level - b.level);
    body.innerHTML = `<div class="spread"><p class="small muted" style="margin:0">Approve, edit or kill. Executives only ever see approved cards as green.</p><button id="approveAll" class="primary"><i class="ti ti-checks"></i>Approve all proposed</button></div>
      <div style="margin-top:10px">${cards.map(c => {
        const st = cardStatus(c); const sc = scoreCard(c);
        return `<div class="desk-item ${st === 'killed' ? 'killed' : ''}" data-id="${esc(c.id)}">
          <div class="spread"><div class="row">
            <span class="pill ${st === 'approved' ? 'ok' : st === 'pending' ? 'wait' : st === 'killed' ? 'fix' : 'old'}">${st === 'approved' ? 'Approved' : st === 'pending' ? 'Awaiting approval' : st === 'killed' ? 'Killed' : st}</span>
            <span class="pill" title="Priority 1 is highest">${esc(priorityLabel(c.level))}</span><span class="pill">${esc(c.kind)}</span>
            ${c.singleSource ? '<span class="pill">Single source</span>' : ''}${c.edited ? '<span class="pill">Edited</span>' : ''}
          </div>
          <div class="row tiny muted">Score ${sc.score}<div class="scorebar"><span style="width:${sc.score * 100}%"></span></div></div></div>
          <div style="font-weight:600;margin-top:8px">${esc(c.headline)}</div>
          <div class="tiny muted">${esc(c.connected || '')}</div>
          <div class="editor" hidden></div>
          <div class="row" style="margin-top:8px">
            ${st !== 'approved' ? '<button class="small" data-do="approve"><i class="ti ti-check"></i>Approve</button>' : ''}
            <button class="small" data-do="edit"><i class="ti ti-edit"></i>Edit</button>
            ${st !== 'killed' ? '<button class="small" data-do="kill"><i class="ti ti-x"></i>Kill</button>' : '<button class="small" data-do="restore"><i class="ti ti-arrow-back-up"></i>Restore</button>'}
            ${c.threadId ? `<a class="small" href="#/story/${esc(c.threadId)}?card=${esc(c.id)}">Story so far</a>` : ''}
          </div></div>`;
      }).join('')}</div>`;
    $('#approveAll').addEventListener('click', () => { cards.forEach(c => { if (cardStatus(c) === 'pending') { store.approvals[c.id] = 'approved'; } }); save(); toast('All proposed cards approved'); render(); });
    $$('.desk-item', body).forEach(item => {
      const id = item.dataset.id; const card = allCards().find(c => c.id === id);
      $$('[data-do]', item).forEach(b => b.addEventListener('click', () => {
        const d = b.dataset.do;
        if (d === 'approve') { store.approvals[id] = 'approved'; save(); toast('Approved. Now green in the executive feed'); render(); }
        if (d === 'kill') { store.approvals[id] = 'killed'; save(); toast('Killed. Hidden from executives'); render(); }
        if (d === 'restore') { delete store.approvals[id]; save(); render(); }
        if (d === 'edit') {
          const ed = $('.editor', item); ed.hidden = !ed.hidden;
          if (!ed.hidden) {
            ed.innerHTML = `<label class="tiny muted">Headline<input type="text" value="${esc(card.headline)}" data-f="h"></label><label class="tiny muted">Bullets, one per line<textarea data-f="b">${esc((card.bullets || []).join('\n'))}</textarea></label><div class="row" style="margin-top:6px"><button class="small primary" data-f="save">Save</button>${store.edits[id] ? '<button class="small" data-f="reset">Undo edits</button>' : ''}</div>`;
            $('[data-f="save"]', ed).addEventListener('click', () => { store.edits[id] = { headline: $('[data-f="h"]', ed).value.trim(), bullets: $('[data-f="b"]', ed).value.split('\n').map(x => x.trim()).filter(Boolean) }; save(); toast('Saved. Executives see the edited card'); render(); });
            $('[data-f="reset"]', ed)?.addEventListener('click', () => { delete store.edits[id]; save(); render(); });
          }
        }
      }));
    });
  }

  function deskLive(body) {
    const live = S.live;
    const stories = live && !live.error ? live.stories || [] : [];
    const usingSnap = !stories.length;
    const items = usingSnap ? allCards().filter(c => c.status === 'pending').map(c => ({ id: c.id, headline: c.headline, source: c.sources[0].name, url: c.sources[0].url, date: c.firstSeen, score: scoreCard(c).score, entities: (c.entities || []).map(id => (watchlist().find(w => w.id === id) || {}).name), eventType: c.eventType, singleSource: c.singleSource, sourceCount: c.sources.length, tier: 2, summary: '' })) : stories;
    body.innerHTML = `
      <div class="spread"><p class="small muted" style="margin:0">${live && live.ai && live.ai.used ? `An AI judge read all ${esc(live.ai.of)} recent headlines: ${esc(live.ai.mustSee)} must see, ${esc(live.ai.context)} context. Must see comes first.` : 'Watchlist matches only' + (S.aiLoading ? ' while the AI judge reads every headline...' : live && live.aiNote ? ` (${esc(live.aiNote)}).` : '.')} No AI text reaches executives until you approve a draft.</p>
      <div class="row"><button id="refreshLive"><i class="ti ti-refresh"></i>${S.liveLoading ? 'Refreshing...' : 'Refresh live'}</button><button id="loadBatch"><i class="ti ti-download"></i>Load morning batch</button></div></div>
      ${usingSnap ? `<div class="notice" style="margin-top:10px">Showing snapshot items. ${live?.error ? 'Live fetch failed: ' + esc(live.error) + '.' : S.liveLoading ? 'Live fetch running.' : 'No live matches yet.'} On Vercel this lane fills from ${S.sources.filter(s => s.rss).length} RSS feeds and GDELT every 15 minutes.</div>` : `<p class="tiny muted">Generated ${esc(fmtTime(live.generatedAt))}, ${live.counts.feedsOk} of ${live.counts.feedsTried} feeds answered.</p>`}
      <div id="liveList" style="margin-top:10px">${items.map((s, i) => `
        <div class="desk-item" data-i="${i}">
          <div class="spread"><div class="row"><span class="pill wait">Awaiting approval</span>${s.ai === 2 ? '<span class="pill accent">AI: must see</span>' : s.ai === 1 ? '<span class="pill">AI: context</span>' : s.ai === 0 ? '<span class="pill">Rules only</span>' : ''}<span class="pill" title="Watchlist rule score, kept for comparison">Rule score ${esc(s.score)}</span>${s.singleSource ? '<span class="pill">Single source</span>' : `<span class="pill">${esc(s.sourceCount)} sources</span>`}${s.translated ? `<span class="pill">${esc(s.language)}</span>` : ''}<span class="pill">${esc(s.eventType || '')}</span></div>
          <span class="tiny muted">${esc(s.source)}</span></div>
          <div style="font-weight:600;margin-top:8px"><a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.headline)}</a></div>
          <div class="tiny muted">${(s.entities || []).length ? 'Watchlist: ' + esc(s.entities.join(', ')) : 'No watchlist name matched. Picked by the AI judge'}</div>
          <div class="out"></div>
          <div class="row" style="margin-top:8px"><button class="small" data-do="classify"><i class="ti ti-git-compare"></i>New or update?</button><button class="small" data-do="draft"><i class="ti ti-sparkles"></i>Draft card</button></div>
        </div>`).join('')}</div>
      <div id="batchOut" style="margin-top:16px"></div>`;
    $('#refreshLive').addEventListener('click', () => { loadLive(true); render(); });
    $('#loadBatch').addEventListener('click', loadBatch);
    if (S.batch) renderBatch();
    $$('#liveList .desk-item').forEach(el => {
      const s = items[Number(el.dataset.i)]; const out = $('.out', el);
      $('[data-do="classify"]', el).addEventListener('click', async () => {
        out.innerHTML = '<p class="tiny muted">Comparing with known story threads...</p>';
        const res = await api('/api/classify', { method: 'POST', body: JSON.stringify({ item: { title: s.headline, summary: s.summary } }) });
        const d = res.data || {};
        out.innerHTML = res.ok ? `<p class="small" style="margin:8px 0 0"><span class="pill accent">${esc(d.state || 'unknown')}</span> ${esc(d.reason || '')} ${d.threadId ? `Thread: ${esc(S.data.threads[d.threadId]?.title || d.threadId)}.` : ''} <span class="tiny muted">${d.ai ? 'AI: ' + esc(d.provider) : 'Heuristic, no AI'}</span></p>` : `<p class="tiny" style="color:var(--fix-ink)">Could not classify: ${esc(d.error || res.status)}</p>`;
      });
      $('[data-do="draft"]', el).addEventListener('click', async () => {
        out.innerHTML = '<p class="tiny muted">Drafting a card...</p>';
        const res = await api('/api/draft', { method: 'POST', body: JSON.stringify({ item: { title: s.headline, summary: s.summary, source: s.source, url: s.url, language: s.language } }) });
        if (!res.ok) { out.innerHTML = `<p class="tiny" style="color:var(--fix-ink)">Draft failed: ${esc(res.data?.error || res.status)}</p>`; return; }
        const d = res.data.draft;
        out.innerHTML = `<div class="editor" style="margin-top:8px">
          <div class="tiny muted">${res.data.ai ? `Drafted by ${esc(res.data.provider)} (${esc(res.data.model)})` : esc(d.caveat || 'Drafted without AI')}</div>
          <label class="tiny muted">Headline<input type="text" data-f="h" value="${esc(d.headline)}"></label>
          <label class="tiny muted">Bullets<textarea data-f="b">${esc((d.bullets || []).join('\n'))}</textarea></label>
          <label class="tiny muted">Connected to<input type="text" data-f="c" value="${esc(d.connected || '')}"></label>
          <div class="row" style="margin-top:6px"><button class="small primary" data-f="ok"><i class="ti ti-check"></i>Approve to deck</button></div></div>`;
        $('[data-f="ok"]', out).addEventListener('click', () => {
          const card = { id: 'lc-' + Date.now(), status: 'approved', live: true, seenAt: s.date ? fmtTime(s.date) : fmtTime(new Date().toISOString()), kind: d.kind || 'New', level: s.level || 3,
            headline: $('[data-f="h"]', out).value.trim(), bullets: $('[data-f="b"]', out).value.split('\n').map(x => x.trim()).filter(Boolean), connected: $('[data-f="c"]', out).value.trim(),
            functions: d.functions || ['CEO'], entities: [], eventType: s.eventType, sources: [{ name: s.source, url: s.url, date: s.date, tier: s.tier || 2, open: true }], singleSource: s.singleSource, firstSeen: (s.date || '').slice(0, 10) };
          store.liveCards = [card, ...(store.liveCards || [])]; if (!s.id?.startsWith('live-')) store.approvals[s.id] = 'killed';
          if (s.id) store.approvals[s.id] = store.approvals[s.id] || 'killed';
          save(); toast('Approved. It is now a green card for executives'); render();
        });
      });
    });
  }
  async function loadBatch() {
    $('#batchOut').innerHTML = '<p class="small muted">Loading NewsData and GNews (cached for 2 hours to save free credits)...</p>';
    const r = await api('/api/batch?v=3', {}, 30000);
    S.batch = r.ok ? r.data : { error: r.data?.error || r.status };
    renderBatch();
  }
  function renderBatch() {
    const el = $('#batchOut'); if (!el) return;
    const b = S.batch;
    if (b.error) { el.innerHTML = `<div class="notice">Morning batch unavailable: ${esc(b.error)}</div>`; return; }
    const list = (title, part, extra) => `<div class="panel" style="margin-top:10px"><div class="spread"><h3>${title}</h3><span class="tiny muted">${esc(part.note || part.reason || '')}</span></div>
      ${part.items?.length ? part.items.map(i => `<div class="small" style="margin-top:8px"><a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(i.title)}</a> <span class="tiny muted">${esc(i.source || '')}</span> ${extra ? extra(i) : ''}</div>`).join('') : `<p class="small muted">${esc(part.reason || 'No watchlist matches in this batch')}</p>`}</div>`;
    el.innerHTML = list('NewsData.io', b.newsdata) + list('GNews (needs a second source)', b.gnews, i => i.corroborated ? `<span class="pill ok">Confirmed by ${esc(i.corroboratedBy)}</span>` : '<span class="pill old">Single source, stays in Live</span>');
  }

  function deskFlags(body) {
    const flags = [...store.flags].reverse();
    body.innerHTML = flags.length ? flags.map(f => `
      <div class="desk-item" data-id="${esc(f.id)}">
        <div class="spread"><div class="row"><span class="pill ${f.status === 'open' ? 'wait' : f.status === 'corrected' ? 'fix' : 'ok'}">${f.status === 'open' ? 'Open' : f.status === 'corrected' ? 'Correction issued, reader told' : 'Checked, correct, reader told'}</span><span class="pill">${esc(f.reason || 'No reason given')}</span><span class="pill">${esc((personas().find(p => p.id === f.persona) || {}).title || f.persona)}</span></div><span class="tiny muted">${esc(fmtTime(f.ts))}</span></div>
        <div style="font-weight:600;margin-top:8px">${esc(f.headline)}</div>
        ${f.status === 'open' ? `<div class="row" style="margin-top:8px"><button class="small" data-do="ok"><i class="ti ti-check"></i>Checked, it is correct</button><button class="small" data-do="fix"><i class="ti ti-alert-triangle"></i>Issue correction</button></div><div class="fixbox" hidden style="margin-top:8px"><textarea placeholder="What was wrong, and what is right"></textarea><button class="small primary" style="margin-top:6px" data-do="send">Send correction to everyone who saw it</button></div>` : ''}
      </div>`).join('') : '<div class="panel"><h3>No flags yet</h3><p class="small muted">Open the Executive view and swipe a card down. Flags land here with the reason, if one was given.</p></div>';
    $$('.desk-item', body).forEach(el => {
      const f = store.flags.find(x => x.id === el.dataset.id);
      $('[data-do="ok"]', el)?.addEventListener('click', () => {
        f.status = 'checked'; f.reply = 'Comms checked the sources and the card stands. Thank you for flagging.'; f.readByReader = false; save();
        pushUpdate('Comms reviewed your flag: the card is correct'); toast('Reader told: the card is correct'); render();
      });
      $('[data-do="fix"]', el)?.addEventListener('click', () => { $('.fixbox', el).hidden = false; });
      $('[data-do="send"]', el)?.addEventListener('click', () => {
        const text = $('textarea', el).value.trim(); if (!text) { toast('Write the correction first'); return; }
        store.corrections.push({ id: Date.now(), cardId: f.cardId, headline: f.headline, text, ts: new Date().toISOString() });
        pushUpdate('Correction: ' + text);
        f.status = 'corrected'; f.reply = 'Correction sent: ' + text; f.readByReader = false; save(); toast('Correction sent. It leads the feed, and the reader who flagged it is told'); render();
      });
    });
  }

  function deskReport(body) {
    const base = S.data.baseline.byGroup;
    const own = store.swipes.filter(s => ['new', 'knew'].includes(s.dir));
    const rows = base.map(b => {
      const mine = own.filter(s => s.group === b.group);
      const newN = mine.filter(s => s.dir === 'new').length;
      const total = b.n + mine.length;
      const rate = (b.newToMe * b.n + newN) / total;
      return { ...b, mineN: mine.length, rate };
    });
    const byRole = {};
    own.forEach(s => { const k = `${s.persona}|${s.kind}`; byRole[k] = byRole[k] || { persona: s.persona, kind: s.kind, n: 0, knew: 0 }; byRole[k].n++; if (s.dir === 'knew') byRole[k].knew++; });
    const suggestions = Object.values(byRole).filter(x => x.n >= 2 && x.knew / x.n > 0.5);
    body.innerHTML = `
      <div class="grid2">
        <div class="panel"><h3>New to readers, by source group</h3><p class="tiny muted">${esc(S.data.baseline.note)}</p>
          ${rows.map(r => `<div style="margin-top:10px"><div class="spread small"><span>${esc(r.group)}</span><b>${Math.round(r.rate * 100)}%</b></div><div class="bar"><span style="width:${r.rate * 100}%"></span></div><div class="tiny muted">${r.n} seeded + ${r.mineN} of your swipes</div></div>`).join('')}
        </div>
        <div class="panel"><h3>Suggested changes</h3>
          ${suggestions.length ? suggestions.map(s => `<p class="small">The ${esc((personas().find(p => p.id === s.persona) || {}).title)} role marked "Knew it" on ${s.knew} of ${s.n} ${esc(s.kind)} cards. Consider raising the bar for ${esc(s.kind)} cards for this role.</p>`).join('') : '<p class="small muted">No changes suggested yet. When a role marks "Knew it" on more than half of one card type, a suggestion appears here. The analyst decides; nothing changes automatically.</p>'}
          <p class="tiny muted">Main metric: share of cards that are new to the reader. Trade press and primary sources usually beat wires, which repeat what leaders already saw.</p>
        </div>
      </div>
      <div class="panel" style="margin-top:14px"><h3>Reader response by card</h3>
        <p class="tiny muted" style="margin:4px 0 0">Counts, not a running log. Each card gets one row however many people swipe it.</p>
        ${store.swipes.length ? (() => { const by = {}; store.swipes.forEach(s => { const r = by[s.cardId] = by[s.cardId] || { h: s.headline, new: 0, knew: 0, share: 0, flag: 0 }; r[s.dir]++; });
          return `<div class="tablewrap" style="margin-top:8px"><table class="t"><tr><th>Card</th><th>New to me</th><th>Knew it</th><th>Shared</th><th>Flagged</th></tr>${Object.values(by).map(r => `<tr><td>${esc(r.h)}</td><td>${r.new}</td><td>${r.knew}</td><td>${r.share}</td><td>${r.flag}</td></tr>`).join('')}</table></div>`; })() : '<p class="small muted">None yet. Swipe through the Executive app.</p>'}
      </div>`;
  }

  function deskMerged(body) {
    body.innerHTML = `<p class="small muted" style="margin-top:0">Stories the pipeline kept away from executives, and why. Nothing disappears silently.</p>` + S.data.pool.map(p => `
      <div class="desk-item"><div class="spread"><span class="pill old">${esc(p.state)}</span><span class="tiny muted">Score ${esc(p.score)}</span></div>
      <div style="font-weight:600;margin-top:8px">${esc(p.headline)}</div><div class="small muted">${esc(p.detail)}</div></div>`).join('');
  }

  // ---------- enterprise data ----------
  function viewData(app, r) {
    const tab = r.params.tab || 'watchlist';
    app.innerHTML = appFrame('Enterprise data', `
      <div><h1>Set up ${esc(S.data.company.name)} as a customer</h1>
      <p class="small muted" style="max-width:720px">Everything that makes the brief "for us": the company profile, the watchlist, who reads what, connected systems, sources and rules. Edits save in this browser so you can test them.</p></div>
      <div class="subtabs" role="tablist">${[['company', 'Company'], ['watchlist', 'Watchlist'], ['people', 'People and roles'], ['connect', 'Connect data'], ['sources', `Sources (${S.sources.length})`], ['rules', 'Rules']].map(([k, l]) => `<button role="tab" class="${tab === k ? 'on' : ''}" data-tab="${k}">${l}</button>`).join('')}</div>
      <div id="dataBody"></div>`);
    $$('.subtabs [data-tab]').forEach(b => b.addEventListener('click', () => { location.hash = `#/data?tab=${b.dataset.tab}`; }));
    ({ company: dataCompany, watchlist: dataWatchlist, people: dataPeople, connect: dataConnect, sources: dataSources, rules: dataRules })[tab]($('#dataBody'));
  }
  function dataCompany(el) {
    const c = { ...S.data.company, ...(store.company || {}) };
    el.innerHTML = `<div class="panel grid2">
      <label class="small">Company<input type="text" data-k="name" value="${esc(c.name)}"></label>
      <label class="small">Headquarters<input type="text" data-k="hq" value="${esc(c.hq)}"></label>
      <label class="small" style="grid-column:1/-1">Description<input type="text" data-k="description" value="${esc(c.description)}"></label>
      <label class="small">Offices (comma separated)<input type="text" data-k="offices" value="${esc(c.offices.join(', '))}"></label>
      <label class="small">Products (comma separated)<input type="text" data-k="products" value="${esc(c.products.join(', '))}"></label>
      <div style="grid-column:1/-1" class="spread"><span class="tiny muted">In production this is drafted from the company website and confirmed by the analyst in about 15 minutes.</span><button class="primary" id="saveCo">Save</button></div></div>`;
    $('#saveCo').addEventListener('click', () => {
      const v = k => $(`[data-k="${k}"]`, el).value;
      store.company = { name: v('name'), hq: v('hq'), description: v('description'), offices: v('offices').split(',').map(x => x.trim()).filter(Boolean), products: v('products').split(',').map(x => x.trim()).filter(Boolean) };
      save(); toast('Company profile saved');
    });
  }
  function dataWatchlist(el) {
    const wl = watchlist();
    const types = [...new Set(S.data.watchlist.map(w => w.type))];
    el.innerHTML = `<div class="panel">
      <div class="spread"><p class="small muted" style="margin:0">${wl.length} entities. Weight changes re-score cards in "Why this card" and on the Comms desk.</p><button class="small" id="resetWl">Reset to Media.net default</button></div>
      <div class="tablewrap" style="margin-top:10px"><table class="t"><tr><th>Entity</th><th>Type</th><th>Also matches</th><th>Weight</th><th>Matters to</th><th></th></tr>
      ${wl.map((w, i) => `<tr><td><b>${esc(w.name)}</b></td><td>${esc(w.type)}</td><td class="tiny muted">${esc((w.aliases || []).slice(0, 5).join(', '))}</td>
        <td><select data-i="${i}" class="wsel" style="width:auto">${[1, 2, 3].map(n => `<option value="${n}" ${w.weight === n ? 'selected' : ''}>${['Low', 'Medium', 'High'][n - 1]}</option>`).join('')}</select></td>
        <td class="tiny">${esc((w.functions || []).join(', '))}</td><td><button class="small ghost" data-del="${i}" aria-label="Remove ${esc(w.name)}"><i class="ti ti-trash"></i></button></td></tr>`).join('')}
      </table></div>
      <h3 style="margin-top:16px">Add an entity</h3>
      <div class="grid2" style="margin-top:8px">
        <input type="text" id="nwName" placeholder="Name, e.g. Sovrn">
        <select id="nwType">${types.map(t => `<option>${esc(t)}</option>`).join('')}</select>
        <input type="text" id="nwAliases" placeholder="Other names, comma separated">
        <input type="text" id="nwFn" placeholder="Functions, e.g. Strategy, Sales">
      </div>
      <div id="nwErr" class="tiny" style="color:var(--fix-ink);margin-top:4px"></div>
      <button class="primary" id="nwAdd" style="margin-top:8px"><i class="ti ti-plus"></i>Add to watchlist</button></div>`;
    const commit = list => { store.watchlist = list; save(); render(); };
    $$('.wsel', el).forEach(s => s.addEventListener('change', () => { const list = watchlist().map(x => ({ ...x })); list[Number(s.dataset.i)].weight = Number(s.value); store.watchlist = list; save(); toast('Weight saved'); }));
    $$('[data-del]', el).forEach(b => b.addEventListener('click', () => { const list = [...watchlist()]; list.splice(Number(b.dataset.del), 1); commit(list); }));
    $('#resetWl').addEventListener('click', () => { delete store.watchlist; save(); render(); });
    $('#nwName').addEventListener('input', () => { $('#nwErr').textContent = ''; });
    $('#nwAdd').addEventListener('click', () => {
      const name = $('#nwName').value.trim();
      if (!name) { $('#nwErr').textContent = 'Enter a name first'; return; }
      commit([...watchlist(), { id: 'u-' + Date.now(), name, type: $('#nwType').value, aliases: $('#nwAliases').value.split(',').map(x => x.trim().toLowerCase()).filter(Boolean), weight: 2, functions: $('#nwFn').value.split(',').map(x => x.trim()).filter(Boolean) }]);
      toast(`${name} added`);
    });
  }
  function dataPeople(el) {
    el.innerHTML = `<div class="panel"><p class="small muted" style="margin-top:0">Illustrative roles based on Media.net's real offices. No real names. Function tags set default filters in "More"; everyone shares the same approved core.</p>
      <div class="tablewrap"><table class="t"><tr><th>Role</th><th>Region</th><th>Brief lands</th><th>Default filters</th><th>Deck size</th><th></th></tr>
      ${personas().map((p, i) => `<tr><td><b>${esc(p.title)}</b></td><td>${esc(p.region)}</td><td><input type="time" value="${esc(p.time)}" data-i="${i}" class="ptime" style="width:auto"> ${esc(p.tz)}</td><td class="tiny">${esc(p.functions.join(', '))}</td><td>${p.id === 'ceo' ? rules().cap : 5}</td><td><button class="small" data-open="${p.id}">Open brief as ${esc(p.title)}</button></td></tr>`).join('')}
      </table></div></div>`;
    $$('.ptime', el).forEach(inp => inp.addEventListener('change', () => { const list = personas().map(x => ({ ...x })); list[Number(inp.dataset.i)].time = inp.value; store.people = list; save(); toast('Delivery time saved'); }));
    $$('[data-open]', el).forEach(b => b.addEventListener('click', () => { store.persona = b.dataset.open; save(); S.idx = 0; location.hash = '#/exec'; }));
  }
  function dataConnect(el) {
    const sampleCsv = 'name,type,weight,aliases\nSovrn,Competitor,2,sovrn\nEquativ,Competitor,1,equativ;smart adserver\nUK CMA,Regulation,2,cma;competition and markets authority';
    el.innerHTML = `<div class="grid2">
      <div class="panel"><div class="spread"><h3><i class="ti ti-file-upload"></i> Upload CSV</h3><span class="pill ok">Works in demo</span></div>
        <p class="small muted">Add watchlist entities (name, type, weight, aliases) or people (title, region, time). <a href="data:text/csv;charset=utf-8,${encodeURIComponent(sampleCsv)}" download="watchlist-sample.csv">Download a sample CSV</a></p>
        <input type="file" id="csv" accept=".csv,text/csv"><div id="csvOut" style="margin-top:8px"></div></div>
      ${[['ti-building', 'CRM (Salesforce or HubSpot)', 'Keeps top publisher and advertiser accounts on the watchlist automatically.', 'crm'], ['ti-users', 'Staff directory (Okta or Google Workspace)', 'Brings in roles, regions and time zones for delivery and default filters.', 'dir'], ['ti-message', 'Slack or Microsoft Teams', 'Sends the top 3 cards with swipe buttons at 07:30 local time.', 'chat']].map(([ic, t, d, k]) => `
        <div class="panel"><div class="spread"><h3><i class="ti ${ic}"></i> ${t}</h3><span class="pill">Simulated</span></div><p class="small muted">${d}</p><button class="small" data-sim="${k}">Simulate import</button><div class="simout" data-out="${k}"></div></div>`).join('')}
    </div>
    <p class="tiny muted" style="margin-top:12px">Deliberately not connected: internal documents and email. The privacy risk outweighs the value for a news brief.</p>`;
    $('#csv').addEventListener('change', async e => {
      const f = e.target.files[0]; if (!f) return;
      const text = await f.text();
      const lines = text.split(/\r?\n/).filter(Boolean);
      const head = lines[0].toLowerCase().split(',').map(x => x.trim());
      const rows = lines.slice(1).map(l => l.split(',').map(x => x.trim()));
      const isPeople = head.includes('title') || head.includes('region');
      const out = $('#csvOut');
      out.innerHTML = `<p class="small">${rows.length} rows read as <b>${isPeople ? 'people' : 'watchlist entities'}</b>.</p><div class="tablewrap"><table class="t">${[head, ...rows.slice(0, 6)].map((r, i) => `<tr>${r.map(c => i ? `<td>${esc(c)}</td>` : `<th>${esc(c)}</th>`).join('')}</tr>`).join('')}</table></div><button class="small primary" id="csvAdd" style="margin-top:8px">Add ${rows.length} rows</button>`;
      $('#csvAdd').addEventListener('click', () => {
        const idx = k => head.indexOf(k);
        if (isPeople) {
          const add = rows.map((r, i) => ({ id: 'p-' + Date.now() + i, title: r[idx('title')] || 'New role', region: r[idx('region')] || '', tz: '', time: r[idx('time')] || '07:30', functions: ['CEO'], cap: 5 }));
          store.people = [...personas(), ...add];
        } else {
          const add = rows.map((r, i) => ({ id: 'u-' + Date.now() + i, name: r[idx('name')] || r[0], type: r[idx('type')] || 'Competitor', weight: Number(r[idx('weight')]) || 2, aliases: (r[idx('aliases')] || '').split(';').map(x => x.trim().toLowerCase()).filter(Boolean), functions: ['Strategy'] }));
          store.watchlist = [...watchlist(), ...add];
        }
        save(); toast(`${rows.length} rows added`); out.innerHTML = `<p class="small">Added. See the ${isPeople ? 'People and roles' : 'Watchlist'} tab.</p>`;
      });
    });
    $$('[data-sim]', el).forEach(b => b.addEventListener('click', () => {
      const k = b.dataset.sim; const out = $(`[data-out="${k}"]`, el);
      if (k === 'crm') out.innerHTML = '<p class="small">Would import top accounts by revenue, for example 50 publisher groups and 20 advertisers, each as a watchlist entity tagged Sales or Partnerships. Sample only; no real account data is used in this demo.</p>';
      if (k === 'dir') out.innerHTML = `<p class="small">Would import ${personas().length} leadership roles with region and time zone. See People and roles.</p>`;
      if (k === 'chat') out.innerHTML = '<table class="t small"><tr><th>Channel</th><th>Roles</th><th>Time</th></tr><tr><td>#leadership-brief</td><td>CEO, CFO, Strategy</td><td>07:30 GST</td></tr><tr><td>#product-brief</td><td>CTO, VP Product</td><td>07:30 IST</td></tr><tr><td>#revenue-brief</td><td>CRO, Partnerships</td><td>07:30 ET and PT</td></tr></table>';
    }));
  }
  function dataSources(el, filter = 'All', q = '') {
    const groups = ['All', ...new Set(S.sources.map(s => s.group))];
    const list = S.sources.filter(s => (filter === 'All' || s.group === filter) && (!q || s.name.toLowerCase().includes(q.toLowerCase())));
    const on = S.sources.filter(s => !store.sourcesOff[s.name]).length;
    el.innerHTML = `<div class="panel">
      <div class="spread"><p class="small muted" style="margin:0">${on} of ${S.sources.length} sources on. ${S.sources.filter(s => s.rss).length} have RSS feeds the live lane reads; the rest are covered through GDELT site searches.</p></div>
      <div class="row" style="margin-top:10px"><select id="sg" style="width:auto">${groups.map(g => `<option ${g === filter ? 'selected' : ''}>${esc(g)}</option>`).join('')}</select><input type="text" id="sq" placeholder="Search sources" value="${esc(q)}" style="max-width:240px"></div>
      <div class="tablewrap" style="margin-top:10px"><table class="t"><tr><th>On</th><th>Source</th><th>Tier</th><th>Group</th><th>Region</th><th>Access</th></tr>
      ${list.map(s => `<tr><td><input type="checkbox" data-src="${esc(s.name)}" ${store.sourcesOff[s.name] ? '' : 'checked'} style="width:auto" aria-label="${esc(s.name)} on"></td><td><b>${esc(s.name)}</b>${s.paywall ? ' <span class="pill">Paywalled</span>' : ''}</td><td>${s.tier}</td><td class="small">${esc(s.group)}</td><td class="small">${esc(s.region)}</td><td class="small">${s.rss ? 'RSS' : 'GDELT or API'}</td></tr>`).join('')}
      </table></div></div>
      <div class="panel" style="margin-top:14px"><h3>Candidate queue</h3><p class="small muted">Outlets that keep appearing in GDELT for watchlist entities. Never added automatically.</p>
        <table class="t"><tr><th>Outlet</th><th>Seen for</th><th>Appearances (30 days)</th><th></th></tr>
        <tr><td>Sample regional trade site (Hindi)</td><td>DPDP Act</td><td>6</td><td><button class="small">Approve</button> <button class="small">Reject</button></td></tr>
        <tr><td>Sample ad tech newsletter</td><td>Criteo, PubMatic</td><td>4</td><td><button class="small">Approve</button> <button class="small">Reject</button></td></tr></table></div>`;
    $('#sg').addEventListener('change', e => dataSources(el, e.target.value, $('#sq').value));
    $('#sq').addEventListener('input', e => { const v = e.target.value; clearTimeout(S.sqT); S.sqT = setTimeout(() => { dataSources(el, $('#sg').value, v); const i = $('#sq'); i.focus(); i.setSelectionRange(v.length, v.length); }, 250); });
    $$('[data-src]', el).forEach(c => c.addEventListener('change', () => { if (c.checked) delete store.sourcesOff[c.dataset.src]; else store.sourcesOff[c.dataset.src] = true; save(); }));
  }
  function dataRules(el) {
    const r = rules();
    el.innerHTML = `<div class="grid2">
      <div class="panel stack"><h3>Deck</h3>
        <label class="small">CEO deck size (3 to 8)<input type="number" min="3" max="8" step="1" id="rCap" value="${r.cap}" style="max-width:120px"></label>
        <div id="rCapErr" class="tiny" style="color:var(--fix-ink)"></div>
        <label class="small">Flag bar stays open (seconds)<input type="number" min="3" max="10" step="1" id="rFlag" value="${r.flagSeconds}" style="max-width:120px"></label>
        <div class="small"><span class="pill old"><i class="ti ti-lock"></i>Locked</span> Swipes never reorder anyone's feed</div>
        <div class="small"><span class="pill old"><i class="ti ti-lock"></i>Locked</span> A quiet day can be 2 cards plus "Nothing else material today"</div>
      </div>
      <div class="panel stack"><h3>Live lane</h3>
        <div class="small"><span class="pill old"><i class="ti ti-lock"></i>Locked</span> Watchlist match required</div>
        <div class="small"><span class="pill old"><i class="ti ti-lock"></i>Locked</span> No AI text until a human approves</div>
        <label class="small">Highest source tier allowed<select id="rTier" style="max-width:160px">${[1, 2, 3].map(n => `<option value="${n}" ${r.liveTierMax === n ? 'selected' : ''}>Tier ${n}</option>`).join('')}</select></label>
        <h3>Approval rota</h3><p class="tiny muted" style="margin:0">Whichever regional Comms desk is awake approves. If none is, items stay yellow until one is.</p>
        <div class="small">${DESKS.map(([n, tz]) => `${n} (${deskTime(tz)})`).join(', ')}</div>
        <h3>Protected categories</h3><p class="tiny muted" style="margin:0">Always alert the on-call analyst. Feedback can never hide them.</p>
        ${[['protectedBadPress', 'Bad press naming Media.net'], ['protectedRegulatory', 'Regulatory action'], ['protectedPartner', 'Partner contract or policy changes']].map(([k, l]) => `<label class="small row"><input type="checkbox" data-r="${k}" ${r[k] ? 'checked' : ''} style="width:auto"> ${l}</label>`).join('')}
      </div></div>
      <button class="primary" id="saveRules" style="margin-top:12px">Save rules</button>`;
    $('#rCap').addEventListener('input', () => { $('#rCapErr').textContent = ''; });
    $('#saveRules').addEventListener('click', () => {
      const cap = Number($('#rCap').value);
      if (!(cap >= 3 && cap <= 8)) { $('#rCapErr').textContent = 'Enter a number from 3 to 8'; return; }
      const next = { ...r, cap, flagSeconds: Math.min(10, Math.max(3, Number($('#rFlag').value) || 5)), liveTierMax: Number($('#rTier').value) };
      $$('[data-r]', el).forEach(c => { next[c.dataset.r] = c.checked; });
      store.rules = next; save(); toast('Rules saved');
    });
  }

  // ---------- developer ----------
  function viewDev(app) {
    const h = S.health;
    const live = S.live;
    const endpoints = [
      ['GET', '/api/health', 'Which keys are present, AI provider and model', null],
      ['GET', '/api/live', 'RSS + GDELT, matched, grouped and scored (cached 15 min). Add ai=1 to have the AI judge read every headline (cached 30 min)', null],
      ['GET', '/api/batch', 'NewsData + GNews morning batch (cached 2 hours)', null],
      ['GET', '/api/search?q=Criteo%20AppLovin', 'SerpApi Google News lookup for "Learn more"', null],
      ['POST', '/api/ask', 'Story Q&A, grounded and cited', { question: 'What happens next?', thread: { title: 'Criteo and the AppLovin offer', background: S.data.threads['t-criteo'].background, timeline: S.data.threads['t-criteo'].timeline } }],
      ['POST', '/api/draft', 'Draft a card from a live item', { item: { title: 'Magnite agrees to acquire Yospace from RTL Deutschland', summary: 'Yospace adds dynamic ad insertion to Magnite\'s CTV offering. Deal expected to close in early January.', source: 'Digiday' } }],
      ['POST', '/api/classify', 'New, update, repeat or pattern?', { item: { title: 'Criteo shareholders back move to the US ahead of AppLovin offer', summary: '' } }],
    ];
    app.innerHTML = appFrame('Developer', `
      <div><h1>How Need2Knews works</h1>
      <p class="small muted" style="max-width:760px">Static front end plus seven serverless functions on Vercel. No database: the snapshot lives in the repo, live data is cached at the edge, and demo state (swipes, flags, approvals) stays in the browser.</p></div>
      <div class="panel" style="margin-top:14px"><h3>Pipeline</h3>
        <div class="flow" style="margin-top:10px">
          <div class="step"><span class="n">1</span><b>Collect</b>${S.sources.filter(s => s.rss).length} RSS feeds, GDELT (65 languages), NewsData, GNews</div>
          <div class="step"><span class="n">2</span><b>Group</b>Same event, any outlet, becomes one story. Counts only merge, never score</div>
          <div class="step"><span class="n">3</span><b>Select</b>Watchlist x event type x source strength, plus exclusivity bonus</div>
          <div class="step"><span class="n">4</span><b>Write</b>Factual card, every line traceable; "why it matters" is a factual link</div>
          <div class="step"><span class="n">5</span><b>Approve and learn</b>Analyst approves; swipes feed a weekly source report</div>
        </div>
        ${live && !live.error && live.counts?.feedsOk > 0 ? `<p class="small" style="margin-top:10px">Last live run: ${live.counts.articles} articles from ${live.counts.feedsOk} of ${live.counts.feedsTried} feeds, ${live.counts.matched} matched the watchlist, grouped into ${live.counts.stories} stories.</p>` : `<p class="small muted" style="margin-top:10px">${S.liveLoading ? 'Live run in progress...' : 'Live run not available here: ' + esc(live?.error || (live ? 'no feeds answered (the preview cannot reach news sites; Vercel can)' : 'not loaded'))}</p>`}
      </div>
      <div class="grid2" style="margin-top:14px">
        <div class="panel"><h3>Environment</h3>
          ${h ? `<table class="t small" style="margin-top:8px">${Object.entries(h.keys).map(([k, v]) => `<tr><td><code>${k}</code></td><td>${v ? '<span class="pill ok">Set</span>' : '<span class="pill old">Missing</span>'}</td></tr>`).join('')}<tr><td>AI provider</td><td>${esc(h.ai.provider)} (${esc(h.ai.model)}) ${h.ai.ready ? '<span class="pill ok">Ready</span>' : '<span class="pill wait">Fallbacks active</span>'}</td></tr></table>` : '<p class="small muted">Health check not reachable (static preview). On Vercel this shows which keys are set.</p>'}
          <p class="tiny muted">Switch AI provider with <code>AI_PROVIDER</code> = gemini, anthropic or openai. Every AI feature has a no-AI fallback.</p>
        </div>
        <div class="panel"><h3>Story states</h3>
          <table class="t small" style="margin-top:8px"><tr><th>State</th><th>Rule</th><th>What the card says</th></tr>
          <tr><td>New</td><td>First seen, or quiet 30+ days</td><td>Full card</td></tr>
          <tr><td>Update</td><td>Active this week, new facts today</td><td>Previously, then new since then</td></tr>
          <tr><td>Repeat</td><td>Active, no new facts</td><td>No card; thread notes the coverage</td></tr>
          <tr><td>Pattern</td><td>3+ separate events of one type, same entity, 30 days</td><td>"3rd in a month"</td></tr>
          <tr><td>Resurfaced</td><td>Quiet 8 to 30 days, then new facts</td><td>"Back after 2 weeks"</td></tr></table>
        </div>
      </div>
      <div class="panel" style="margin-top:14px"><h3>Scoring, live from this browser's watchlist</h3>
        <p class="small muted" style="margin:4px 0 0">score = min(1, watchlist x event x source + exclusivity). Change weights under Enterprise data and these numbers move.</p>
        <div class="tablewrap" style="margin-top:8px"><table class="t"><tr><th>Card</th><th>Level</th><th>Watchlist</th><th>Event</th><th>Source</th><th>Exclusivity</th><th>Score</th></tr>
        ${allCards().map(c => { const s = scoreCard(c); return `<tr><td style="min-width:220px">${esc(c.headline)}</td><td>${c.level}</td><td>${s.entity}</td><td>${s.event}</td><td>${s.source}</td><td>${s.exclusivity}</td><td><b>${s.score}</b></td></tr>`; }).join('')}</table></div>
      </div>
      <div class="panel" style="margin-top:14px"><h3>API, try it</h3>
        ${endpoints.map(([m, p, d, b], i) => `<div style="margin-top:12px"><div class="spread"><div><code>${m} ${esc(p.split('?')[0])}</code> <span class="small muted">${esc(d)}</span></div><button class="small" data-run="${i}"><i class="ti ti-player-play"></i>Run</button></div><pre class="json" id="out${i}" hidden></pre></div>`).join('')}
      </div>
      <div class="grid2" style="margin-top:14px">
        <div class="panel"><h3>Data model</h3><table class="t small" style="margin-top:8px">
          <tr><td><b>Article</b></td><td>link, source, tier, language, time, text where licensed</td></tr>
          <tr><td><b>Story</b></td><td>articles about one event, grouped within 48 hours</td></tr>
          <tr><td><b>Thread</b></td><td>stories linked over weeks by entity and topic</td></tr>
          <tr><td><b>Fact</b></td><td>one claim, its source line, date first seen</td></tr>
          <tr><td><b>Card</b></td><td>published version, approver, edits</td></tr>
          <tr><td><b>Signal</b></td><td>swipe or flag, role, time</td></tr></table></div>
        <div class="panel"><h3>Storage tiers</h3><table class="t small" style="margin-top:8px">
          <tr><td><b>0 to 7 days</b></td><td>full text, embeddings, everything</td></tr>
          <tr><td><b>8 to 30 days</b></td><td>stories, facts, links; full text dropped</td></tr>
          <tr><td><b>30+ days</b></td><td>thread timeline, facts and links only</td></tr></table>
          <p class="tiny muted">Run locally: <code>npm run dev</code>. Repo: <a href="https://github.com/swarnendu111/medianet-brief" target="_blank" rel="noopener">github.com/swarnendu111/medianet-brief</a></p></div>
      </div>`);
    $$('[data-run]').forEach(b => b.addEventListener('click', async () => {
      const [m, p, , body] = endpoints[Number(b.dataset.run)];
      const out = $(`#out${b.dataset.run}`); out.hidden = false; out.textContent = 'Running...';
      const r = await api(p, m === 'POST' ? { method: 'POST', body: JSON.stringify(body) } : {}, 30000);
      const d = r.data; if (d?.stories) d.stories = d.stories.slice(0, 3); if (d?.feeds) d.feeds = d.feeds.slice(0, 8);
      out.textContent = `HTTP ${r.status}\n` + JSON.stringify(d, null, 2);
    }));
  }

  boot().catch(e => { $('#app').innerHTML = `<div class="panel">Could not load the brief: ${esc(e.message)}</div>`; });
})();
