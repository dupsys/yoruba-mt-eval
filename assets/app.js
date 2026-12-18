// Yorùbá–English MT Evaluation: single-page app (no build step).
import { CONFIG } from "./config.js";
import { makeStore, isComplete } from "./store.js";
import { ADEQ, FLU, ORTH, ORTH_NA, PREF, ERR, EXPORT_COLUMNS, MEANING, MEANING_EXPORT_COLUMNS } from "./scales.js";

const $ = (sel, el = document) => el.querySelector(sel);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const main = () => $("#main");
const state = { store: null, me: null, items: [], ratings: {}, pkg: null, idx: 0, consent: false, mItems: [], mRatings: {} };

// ---------------------------------------------------------------- boot and routing
async function boot() {
  document.title = CONFIG.title;
  $("#brand").innerHTML = `${esc(CONFIG.title)}<small>${esc(CONFIG.subtitle)}</small>`;
  state.store = await makeStore();
  if (state.store.isMock) $("#mode").innerHTML = `<span class="badge warn">Demo mode: synthetic items, saved only in this browser</span>`;
  state.store.onAuth?.(() => refreshUser().then(route));
  await refreshUser();
  window.addEventListener("hashchange", route);
  document.addEventListener("keydown", onKey);
  route();
  setInterval(retryPending, 15000);
}

let refreshing = null;   // one user/data load at a time: start-up and the auth listener share it
function refreshUser() {
  if (!refreshing) refreshing = doRefreshUser().finally(() => { refreshing = null; });
  return refreshing;
}

async function doRefreshUser() {
  try {
    state.me = await state.store.me();
    if (state.me?.rater_code) {
      // consent check and data load run in parallel (raters may read items before consenting)
      const [consent] = await Promise.all([state.store.hasConsent(state.me.rater_code),
        state.items.length ? null : loadData()]);
      state.consent = consent;
    }
  } catch (e) { showError(e); }
  renderSide();
}

async function loadData() {
  const code = state.me.rater_code;
  [state.items, state.ratings, state.mItems, state.mRatings] = await Promise.all([
    state.store.items(), state.store.myRatings(code), state.store.meaningItemIds(), state.store.myMeaningRatings(code)]);
  state.mFull = false;
  const pkgs = [...new Set(state.items.map((i) => i.package))];
  if (!state.pkg || !pkgs.includes(state.pkg)) state.pkg = pkgs[0] || null;
  await retryPending();
}

function pkgItems() { return state.items.filter((i) => i.package === state.pkg); }

function route() {
  const h = location.hash.replace(/^#\/?/, "") || "home";
  const [page, arg] = h.split("/");
  renderSide(page);
  if (state.store.unconfigured) return renderUnconfigured();
  if (!state.me) return renderSignIn();
  if (!state.me.rater_code) return renderNotRegistered();
  if (!state.consent && page !== "guide") return renderConsent();
  ({ home: renderHome, guide: renderGuide, evaluate: () => renderEvaluate(arg), meaning: () => renderMeaning(arg),
     progress: renderProgress, admin: renderAdmin, monitor: () => renderMonitor(arg) }[page] || renderHome)();
  main().focus?.();
}

function renderSide(active) {
  const links = [["home", "Overview"], ["guide", "Guide"], ["evaluate", "Evaluate"]];
  if (state.mItems.length) links.push(["meaning", "Proverb meanings"]);
  links.push(["progress", "My progress"]);
  if (state.me?.is_admin) links.push(["monitor", "Rater progress"], ["admin", "Admin"]);
  const signed = !!state.me;
  $("#menu").innerHTML = signed ? links.map(([k, v]) =>
    `<a href="#/${k}" class="${k === active ? "active" : ""}">${v}</a>`).join("") : "";
  $("#who").innerHTML = signed
    ? `<span>Signed in${state.me.rater_code ? ` as <b>${esc(state.me.rater_code)}</b>` : ""}</span><button id="signout">Sign out</button>`
    : "";
  $("#signout")?.addEventListener("click", async () => { await state.store.signOut(); state.me = null; state.items = []; location.hash = "#/home"; route(); });
  $("#contact").textContent = CONFIG.contact ? `Questions: ${CONFIG.contact}` : "";
}

// ---------------------------------------------------------------- simple pages
function renderUnconfigured() {
  main().innerHTML = `<h1>Not configured yet</h1><p class="lede">This site has no database connection yet. The organiser
  must add the Supabase project URL and anon key to <code>assets/config.js</code>.</p>
  <p><a href="?demo">Open the demo</a> to try the interface with synthetic items.</p>`;
}

function renderSignIn() {
  main().innerHTML = `<h1>${esc(CONFIG.title)}</h1>
  <p class="lede">Thank you for helping evaluate machine translation between English and Yorùbá. Sign in with the
  email address the organisers registered for you.</p>
  <div class="card" style="max-width:30rem"><form id="f"><label class="field" for="email">Email address</label>
  <input id="email" type="email" required autocomplete="email" placeholder="you@example.org">
  <div class="row" style="margin-top:14px"><button class="primary" type="submit" id="send">${state.store.isMock ? "Continue (demo)" : "Send me a sign-in link"}</button></div>
  <p class="status" id="st" role="status"></p></form>
  <form id="fc" hidden style="margin-top:14px"><label class="field" for="code">Sign-in code from the email</label>
  <input id="code" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9 ]{6,12}" maxlength="12" required placeholder="123456">
  <div class="row" style="margin-top:14px"><button class="primary" type="submit">Sign in with code</button></div>
  <p class="status" id="stc" role="status"></p></form></div>`;
  let sentTo = "";
  $("#f").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const st = $("#st"), btn = $("#send"); st.className = "status"; st.textContent = "Sending…"; btn.disabled = true;
    try {
      sentTo = $("#email").value.trim().toLowerCase();
      await state.store.signIn(sentTo);
      if (state.store.isMock) { await refreshUser(); route(); return; }
      st.innerHTML = `We have sent a sign-in email to <b>${esc(sentTo)}</b> from <b>info@dupsys.com</b>.
        It can take a minute or two to arrive. If you do not see it, check your Spam or Junk folder (and, for
        university or Outlook accounts, the Quarantine), and check that the address above is correct.
        Open the link on this device, or type the code from the email below.`;
      $("#fc").hidden = false; $("#code").focus();
      setTimeout(() => { btn.disabled = false; btn.textContent = "Send a new link"; }, 60000);
    } catch (e) {
      btn.disabled = false;
      const msg = String(e.message || e);
      st.className = "status err";
      st.textContent = /rate limit|security purposes|only request this/i.test(msg)
        ? "Too many sign-in emails were requested. Please wait a few minutes and try again, or use the code in an email you already received."
        : e.busy ? msg + " If you already received a sign-in email in the last hour, you can type its code below."
        : "Could not send the link: " + msg;
      if (sentTo) $("#fc").hidden = false;
    }
  });
  $("#fc").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const stc = $("#stc"); stc.className = "status"; stc.textContent = "Checking…";
    try {
      await state.store.verifyCode(sentTo || $("#email").value, $("#code").value);
      await refreshUser(); route();
    } catch (e) {
      stc.className = "status err";
      stc.textContent = "That code did not work: " + (e.message || e) + ". Codes expire after a while and work once; request a new email if needed.";
    }
  });
}

function renderNotRegistered() {
  main().innerHTML = `<h1>Email not registered</h1><p class="lede">You are signed in as <b>${esc(state.me.email)}</b>,
  but this address is not on the list of evaluators. Please contact the organisers${CONFIG.contact ? ` (${esc(CONFIG.contact)})` : ""}
  or sign out and use the address they registered.</p>`;
}

function renderConsent() {
  main().innerHTML = `<h1>Before you start</h1>
  <p class="lede">Please read the <a href="#/guide">guide</a> (about 10 minutes). It explains the task, the rating scales and the rules.</p>
  <div class="card"><h2>Information and consent</h2>
  <ul><li>You will compare machine translations between English and Yorùbá and rate them.</li>
  <li>Your ratings are stored under a code (${esc(state.me.rater_code)}), not your name, and are reported only as anonymous aggregate results in a research paper.</li>
  <li>The sentences come from a research dataset licensed for non-commercial use: please do not copy or share them.</li>
  <li>Do not use machine translation or search for the sentences online, and work on your own.</li>
  <li>You can stop at any time; your ratings are saved as you go.</li></ul>
  <label class="check"><input type="checkbox" id="agree"><span>I have read the guide and agree to take part.</span></label>
  <div class="row" style="margin-top:14px"><button class="primary" id="go" disabled>Start</button></div>
  <p class="status" id="st" role="status"></p></div>`;
  $("#agree").addEventListener("change", (e) => { $("#go").disabled = !e.target.checked; });
  $("#go").addEventListener("click", async () => {
    try { await state.store.giveConsent(state.me.rater_code); state.consent = true; await loadData(); location.hash = "#/evaluate"; route(); }
    catch (e) { $("#st").className = "status err"; $("#st").textContent = "Could not save: " + (e.message || e); }
  });
}

function counts(items = pkgItems()) {
  const done = items.filter((i) => isComplete(state.ratings[i.item_id])).length;
  return { done, total: items.length, pct: items.length ? Math.round(100 * done / items.length) : 0 };
}

function renderHome() {
  const c = counts();
  const pkgs = [...new Set(state.items.map((i) => i.package))];
  main().innerHTML = `<h1>Welcome, ${esc(state.me.rater_code)}</h1>
  <p class="lede">Compare two translations of each sentence and rate them. Your work is saved automatically after every
  change, so you can stop and come back at any time.</p>
  <div class="card"><div class="row" style="justify-content:space-between"><h2 style="margin:0">Your progress</h2>
  <span class="badge ${c.done === c.total && c.total ? "ok" : ""}">${c.done} of ${c.total} items</span></div>
  <div class="progress" style="margin:12px 0" aria-label="progress"><div style="width:${c.pct}%"></div></div>
  ${pkgs.length > 1 ? `<label class="field" for="pkg">Package</label><select id="pkg">${pkgs.map((p) => `<option ${p === state.pkg ? "selected" : ""}>${esc(p)}</option>`).join("")}</select>` : ""}
  <div class="row" style="margin-top:14px"><button class="primary" id="cont">${c.done ? "Continue" : "Start evaluating"}</button>
  <a href="#/guide">Read the guide</a></div></div>
  ${state.mItems.length ? (() => { const m = mCounts(); return `<div class="card"><div class="row" style="justify-content:space-between">
  <h2 style="margin:0">Task 2: proverb meanings</h2><span class="badge ${m.done === m.total ? "ok" : ""}">${m.done} of ${m.total} judged</span></div>
  <p class="small">Read a Yorùbá proverb, its stated meaning and a computer-generated explanation, and judge whether the explanation
  gets the meaning right.</p><div class="progress" style="margin:8px 0 12px"><div style="width:${m.pct}%"></div></div>
  <a class="btn" href="#/meaning/${mFirstOpen() + 1}">${m.done ? "Continue" : "Start"} proverb meanings</a></div>`; })() : ""}
  <div class="grid2"><div class="card soft"><h2>First 20 items: calibration</h2><p class="small">The first 20 items are discussed
  with the team before you continue alone, so that everyone uses the scales in the same way.</p></div>
  <div class="card soft"><h2>Judge against the source</h2><p class="small">There is no reference translation. A translation can be
  correct even if it is worded differently from how you would say it.</p></div></div>`;
  $("#pkg")?.addEventListener("change", (e) => { state.pkg = e.target.value; renderHome(); });
  $("#cont").addEventListener("click", () => { location.hash = `#/evaluate/${firstOpen() + 1}`; });
}

function firstOpen() { const it = pkgItems(); const i = it.findIndex((x) => !isComplete(state.ratings[x.item_id])); return i < 0 ? 0 : i; }

function renderGuide() {
  const rows = (vals) => vals.map((v) => `<li>${esc(v)}</li>`).join("");
  main().innerHTML = `<h1>Guide for evaluators</h1>
  <p class="lede">Each item shows one source sentence and two translations, A and B, produced by two different systems.
  The systems are hidden and their order is random.</p>
  <div class="card"><h2>For each item</h2><ol>
  <li><b>Adequacy A and B</b>: how much of the meaning of the source does the translation keep?<ul>${rows(ADEQ)}</ul></li>
  <li><b>Fluency A and B</b>: how natural is the translation as a sentence of the target language?<ul>${rows(FLU)}</ul></li>
  <li><b>Orthography A and B</b> (Yorùbá output only): <i>Correct</i>; <i>Minor diacritic errors</i> (a few marks wrong, meaning still
  clear); <i>Major diacritic errors</i> (marks missing or wrong enough to change or obscure the meaning). Set automatically to
  <i>Not applicable</i> for English output.</li>
  <li><b>Preference</b>: A better, B better, Equal, or Cannot judge (only if you truly cannot decide).</li>
  <li><b>Main error</b> of the worse translation (or of both, if equal); <i>None</i> if both are fine.</li>
  <li><b>Comment</b> (optional), and tick <b>Display problem</b> if the Yorùbá letters look broken.</li></ol></div>
  <div class="card"><h2>Example</h2><div class="label">Source (English)</div><p class="text-block">Be careful when choosing a profile photo or image.</p>
  <div class="grid2"><div><div class="label">A</div><p class="text-block">Ṣọ́ra bí o bá ń yan àwòrán ìdánimọ̀.</p></div>
  <div><div class="label">B</div><p class="text-block">Sora bi o ba n yan aworan idanimo.</p></div></div>
  <p class="small">Adequacy A 5, B 4 · Fluency A 5, B 4 · Orthography A <i>Correct</i>, B <i>Major diacritic errors</i> ·
  Preference <i>A better</i> · Main error <i>Diacritics / orthography</i>. (A is a MENYO-20k training sentence, CC BY-NC 4.0;
  B is the same text with its diacritics removed.)</p></div>
  <div class="card"><h2>Error types</h2><ul>${ERR.slice(1).map((e) => `<li>${esc(e)}</li>`).join("")}</ul></div>
  ${state.mItems.length ? `<div class="card"><h2>Task 2: proverb meanings</h2><p>Each item shows a Yorùbá proverb, its literal
  English translation, its <b>stated meaning</b> and an <b>explanation</b> written by a computer system. Judge whether the
  explanation conveys what the proverb means. The system is hidden; the same proverb appears several times with different
  explanations, in random order. Judge each explanation on its own.</p><ul>${MEANING.map(([v, d]) => `<li><b>${esc(v)}</b>: ${esc(d)}</li>`).join("")}</ul>
  <p class="small">Use <i>Different but valid</i> only for a meaning the proverb really has in Yorùbá usage, not for any
  sensible-sounding lesson. Ignore spelling and style; judge the meaning.</p></div>` : ""}
  <div class="card"><h2>Rules</h2><ul><li>Work alone; do not discuss items with other evaluators until everyone has finished.</li>
  <li>Do not use machine translation or search for the sentences online.</li>
  <li>Keep the sentences confidential (non-commercial research data).</li>
  <li>Take breaks: ratings made while tired are less reliable.</li></ul>
  <p class="small muted">Keyboard: <b>Alt+→</b> next item, <b>Alt+←</b> previous item.</p></div>`;
}

// ---------------------------------------------------------------- evaluation screen
function choiceGroup(field, values, current, disabled = false) {
  return `<div class="choices" role="group" data-field="${field}">${values.map((v) =>
    `<button type="button" data-v="${esc(v)}" aria-pressed="${v === current}" ${disabled ? "disabled" : ""}>${esc(v)}</button>`).join("")}</div>`;
}

function renderEvaluate(arg) {
  const items = pkgItems();
  if (!items.length) { main().innerHTML = `<h1>No items</h1><p class="lede">No items have been loaded yet.</p>`; return; }
  state.idx = Math.min(Math.max((parseInt(arg, 10) || firstOpen() + 1) - 1, 0), items.length - 1);
  const it = items[state.idx];
  const toEnglish = /→\s*English/.test(it.direction || "");
  const r = { ...(state.ratings[it.item_id] || {}) };
  if (toEnglish) { r.orthography_a = r.orthography_a || ORTH_NA; r.orthography_b = r.orthography_b || ORTH_NA; }
  const c = counts(items);
  const srcLang = toEnglish ? "Yorùbá" : "English", tgtLang = toEnglish ? "English" : "Yorùbá";
  const out = (side, text) => `<div class="card"><div class="label">Translation ${side} (${tgtLang})</div>
    <p class="text-block" lang="${toEnglish ? "en" : "yo"}">${esc(text)}</p>
    <label class="field">Adequacy ${side} <span class="hint">how much meaning is kept</span></label>${choiceGroup(`adequacy_${side.toLowerCase()}`, ADEQ, r[`adequacy_${side.toLowerCase()}`])}
    <label class="field">Fluency ${side} <span class="hint">how natural it reads</span></label>${choiceGroup(`fluency_${side.toLowerCase()}`, FLU, r[`fluency_${side.toLowerCase()}`])}
    <label class="field">Orthography ${side}</label>${choiceGroup(`orthography_${side.toLowerCase()}`, toEnglish ? [ORTH_NA] : ORTH.slice(0, 3), r[`orthography_${side.toLowerCase()}`], toEnglish)}</div>`;
  main().innerHTML = `<div class="row" style="justify-content:space-between">
    <h1 style="margin:0">Item ${state.idx + 1} of ${items.length}</h1>
    <span>${state.idx < 20 ? `<span class="badge warn">Calibration</span> ` : ""}<span class="badge">${esc(it.direction)}</span> <span class="badge">${esc(it.domain || "")}</span></span></div>
    <div class="progress" style="margin:12px 0 20px" aria-label="${c.done} of ${c.total} complete"><div style="width:${c.pct}%"></div></div>
    <div class="card soft"><div class="label">Source (${srcLang})</div><p class="text-block" lang="${toEnglish ? "yo" : "en"}">${esc(it.source)}</p></div>
    <div class="grid2">${out("A", it.output_a)}${out("B", it.output_b)}</div>
    <div class="card"><label class="field" style="margin-top:0">Which translation is better?</label>${choiceGroup("preference", PREF, r.preference)}
    <label class="field" for="err">Main error of the worse translation</label>
    <select id="err"><option value="">Choose…</option>${ERR.map((e) => `<option ${e === r.main_error ? "selected" : ""}>${esc(e)}</option>`).join("")}</select>
    <label class="field" for="cmt">Comment <span class="hint">optional</span></label>
    <textarea id="cmt" maxlength="2000">${esc(r.comment || "")}</textarea>
    <label class="check small"><input type="checkbox" id="disp" ${r.display_problem ? "checked" : ""}><span>Display problem: the text looks broken or unreadable</span></label></div>
    <div class="sticky-nav row" style="justify-content:space-between">
    <div class="row"><button id="prev" ${state.idx === 0 ? "disabled" : ""}>← Previous</button>
    <button class="primary" id="next">${state.idx === items.length - 1 ? "Finish" : "Next →"}</button>
    <button id="open">Next unrated</button></div>
    <span class="status" id="st" role="status">${isComplete(state.ratings[it.item_id]) ? "Complete · saved" : "Not complete yet"}</span></div>`;

  const save = debounce(async (fields) => {
    const st = $("#st"); if (!st) return;
    st.className = "status"; st.textContent = "Saving…";
    state.ratings[it.item_id] = { ...(state.ratings[it.item_id] || {}), ...fields, item_id: it.item_id };
    try {
      await state.store.save(state.me.rater_code, it.item_id, state.ratings[it.item_id]);
      st.textContent = (isComplete(state.ratings[it.item_id]) ? "Complete · saved " : "Saved ") + new Date().toLocaleTimeString();
    } catch (e) { st.className = "status err"; st.textContent = "Not saved yet (kept in this browser, will retry): " + (e.message || e); }
  }, 350);
  if (toEnglish && !(state.ratings[it.item_id]?.orthography_a)) save({ orthography_a: ORTH_NA, orthography_b: ORTH_NA });
  main().querySelectorAll(".choices").forEach((g) => g.addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b || b.disabled) return;
    g.querySelectorAll("button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    save({ [g.dataset.field]: b.dataset.v });
  }));
  $("#err").addEventListener("change", (e) => save({ main_error: e.target.value }));
  $("#cmt").addEventListener("input", (e) => save({ comment: e.target.value }));
  $("#disp").addEventListener("change", (e) => save({ display_problem: e.target.checked }));
  $("#prev").addEventListener("click", () => go(state.idx));
  $("#next").addEventListener("click", () => state.idx === items.length - 1 ? (location.hash = "#/progress") : go(state.idx + 2));
  $("#open").addEventListener("click", () => go(firstOpen() + 1));
}

function go(n) { location.hash = `#/evaluate/${n}`; }
function onKey(e) {
  if (!(location.hash.startsWith("#/evaluate") || location.hash.startsWith("#/meaning")) || !e.altKey) return;
  if (e.key === "ArrowRight") { e.preventDefault(); $("#next")?.click(); }
  if (e.key === "ArrowLeft") { e.preventDefault(); $("#prev")?.click(); }
}
function debounce(fn, ms) {
  let t, acc = {};
  return (fields) => { acc = { ...acc, ...fields }; clearTimeout(t); t = setTimeout(() => { const a = acc; acc = {}; fn(a); }, ms); };
}
async function retryPending() {
  if (!state.me?.rater_code || state.store.isMock) return;
  try { await state.store.flushPending(state.me.rater_code); } catch { /* still offline; try again later */ }
}

// ---------------------------------------------------------------- Task 2: proverb meanings
function mCounts() {
  const done = state.mItems.filter((i) => state.mRatings[i.item_id]?.judgement).length;
  return { done, total: state.mItems.length, pct: state.mItems.length ? Math.round(100 * done / state.mItems.length) : 0 };
}
function mFirstOpen() { const i = state.mItems.findIndex((x) => !state.mRatings[x.item_id]?.judgement); return i < 0 ? 0 : i; }

async function ensureMeaningTexts() {
  if (state.mFull || !state.mItems.length) return;
  state.mItems = await state.store.meaningItems();
  state.mFull = true;
}

async function renderMeaning(arg) {
  if (!state.mFull && state.mItems.length) {
    main().innerHTML = `<h1>Proverb meanings</h1><p class="lede">Loading the proverbs…</p>`;
    try { await ensureMeaningTexts(); } catch (e) { return showError(e); }
    if (!location.hash.startsWith("#/meaning")) return;      // the rater navigated away meanwhile
  }
  const items = state.mItems;
  if (!items.length) { main().innerHTML = `<h1>No proverb items</h1><p class="lede">No proverb items have been loaded yet.</p>`; return; }
  const idx = Math.min(Math.max((parseInt(arg, 10) || mFirstOpen() + 1) - 1, 0), items.length - 1);
  const it = items[idx], r = state.mRatings[it.item_id] || {}, c = mCounts();
  main().innerHTML = `<div class="row" style="justify-content:space-between"><h1 style="margin:0">Proverb ${idx + 1} of ${items.length}</h1>
    <span class="badge">Proverb meanings</span></div>
    <div class="progress" style="margin:12px 0 20px" aria-label="${c.done} of ${c.total} judged"><div style="width:${c.pct}%"></div></div>
    <div class="card soft"><div class="label">Proverb (Yorùbá)</div><p class="text-block" lang="yo">${esc(it.proverb)}</p>
    <div class="label">Literal translation</div><p class="text-block" lang="en">${esc(it.literal)}</p>
    <div class="label">Stated meaning</div><p class="text-block" lang="en">${esc(it.stated_meaning)}</p></div>
    <div class="card"><div class="label">Explanation to judge</div><p class="text-block" lang="en">${esc(it.explanation)}</p>
    <label class="field">Does the explanation convey the proverb's meaning?</label>
    <div class="choices vertical" role="group" data-field="judgement">${MEANING.map(([v, d]) =>
      `<button type="button" data-v="${esc(v)}" aria-pressed="${v === r.judgement}"><b>${esc(v)}</b> <span class="hint">${esc(d)}</span></button>`).join("")}</div>
    <label class="field" for="mcmt">Comment <span class="hint">optional</span></label>
    <textarea id="mcmt" maxlength="2000">${esc(r.comment || "")}</textarea></div>
    <div class="sticky-nav row" style="justify-content:space-between">
    <div class="row"><button id="prev" ${idx === 0 ? "disabled" : ""}>← Previous</button>
    <button class="primary" id="next">${idx === items.length - 1 ? "Finish" : "Next →"}</button>
    <button id="open">Next unjudged</button></div>
    <span class="status" id="st" role="status">${r.judgement ? "Judged · saved" : "Not judged yet"}</span></div>`;
  const save = debounce(async (fields) => {
    const st = $("#st"); if (!st) return;
    st.className = "status"; st.textContent = "Saving…";
    state.mRatings[it.item_id] = { ...(state.mRatings[it.item_id] || {}), ...fields, item_id: it.item_id };
    try {
      await state.store.saveMeaning(state.me.rater_code, it.item_id, fields);
      st.textContent = (state.mRatings[it.item_id].judgement ? "Judged · saved " : "Saved ") + new Date().toLocaleTimeString();
    } catch (e) { st.className = "status err"; st.textContent = "Not saved: " + (e.message || e) + " (please try again)"; }
  }, 350);
  main().querySelector(".choices").addEventListener("click", (e) => {
    const b = e.target.closest("button"); if (!b) return;
    main().querySelectorAll(".choices button").forEach((x) => x.setAttribute("aria-pressed", String(x === b)));
    save({ judgement: b.dataset.v });
  });
  $("#mcmt").addEventListener("input", (e) => save({ comment: e.target.value }));
  const goM = (n) => { location.hash = `#/meaning/${n}`; };
  $("#prev").addEventListener("click", () => goM(idx));
  $("#next").addEventListener("click", () => idx === items.length - 1 ? (location.hash = "#/progress") : goM(idx + 2));
  $("#open").addEventListener("click", () => goM(mFirstOpen() + 1));
}

function downloadMeaningTsv(code, ratings) {
  const byId = Object.fromEntries(ratings.map((r) => [r.item_id, r]));
  const lines = [MEANING_EXPORT_COLUMNS.map(([h]) => h).join("\t")];
  for (const it of state.mItems) {
    const row = { ...it, ...(byId[it.item_id] || {}) };
    lines.push(MEANING_EXPORT_COLUMNS.map(([, k]) => String(row[k] ?? "").replace(/[\t\r\n]+/g, " ")).join("\t"));
  }
  const blob = new Blob(["﻿" + lines.join("\n") + "\n"], { type: "text/tab-separated-values;charset=utf-8" });
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob);
  a.download = `${code}_meaning_judgements.tsv`; a.click(); URL.revokeObjectURL(a.href);
}

// ---------------------------------------------------------------- progress and admin
function renderProgress() {
  const items = pkgItems(), c = counts(items);
  main().innerHTML = `<h1>My progress</h1><p class="lede">${c.done} of ${c.total} items complete. Click a number to open that item.
  Green: complete; orange: started but incomplete.</p>
  <div class="card"><div class="cells">${items.map((it, i) => {
    const r = state.ratings[it.item_id];
    return `<a href="#/evaluate/${i + 1}" class="${isComplete(r) ? "done" : r ? "partial" : ""}" title="${esc(it.item_id)}">${i + 1}</a>`; }).join("")}</div></div>
  ${state.mItems.length ? `<div class="card"><h2>Proverb meanings: ${mCounts().done} of ${mCounts().total} judged</h2><div class="cells">${state.mItems.map((it, i) =>
    `<a href="#/meaning/${i + 1}" class="${state.mRatings[it.item_id]?.judgement ? "done" : ""}" title="${esc(it.item_id)}">${i + 1}</a>`).join("")}</div></div>` : ""}
  ${c.done === c.total && c.total ? `<div class="card soft"><h2>All done, thank you!</h2><p>Your ratings are saved. You can still
  revise any item. Please let the organisers know that you have finished.</p></div>` : ""}`;
}

async function renderAdmin() {
  if (!state.me.is_admin) return renderHome();
  main().innerHTML = `<h1>Admin</h1><p class="lede">Manage evaluators, follow their progress and export ratings for the
    analysis script.</p><div id="raters">Loading…</div><div id="adm"></div>`;
  renderRaters();
  try {
    const [ratings, raters] = await Promise.all([state.store.allRatings(), state.store.allRaters()]);
    const byRater = {}; for (const r of ratings) (byRater[r.rater_code] ||= []).push(r);
    const pkgs = [...new Set(state.items.map((i) => i.package))];
    const rows = raters.filter((x) => !x.is_admin || byRater[x.rater_code]).map((x) => {
      const rs = byRater[x.rater_code] || [];
      const per = pkgs.map((p) => { const ids = new Set(state.items.filter((i) => i.package === p).map((i) => i.item_id));
        return `${p}: ${rs.filter((r) => ids.has(r.item_id) && isComplete(r)).length}/${ids.size}`; }).join("<br>");
      const last = rs.map((r) => r.updated_at).sort().pop();
      const flags = rs.filter((r) => r.display_problem).length;
      return `<tr><td><b>${esc(x.rater_code)}</b>${x.active ? "" : " (inactive)"}</td><td>${per}</td>
        <td>${last ? new Date(last).toLocaleString() : "—"}</td><td>${flags || ""}</td>
        <td>${pkgs.map((p) => `<button data-r="${esc(x.rater_code)}" data-p="${esc(p)}">TSV ${esc(p)}</button>`).join(" ")}</td></tr>`;
    }).join("");
    const flagged = ratings.filter((r) => r.display_problem || (r.comment && r.comment.trim()));
    $("#adm").innerHTML = `<div class="card"><h2>Progress and exports</h2><table class="data"><thead><tr><th>Rater</th><th>Complete</th><th>Last activity</th>
      <th>Display problems</th><th>Export</th></tr></thead><tbody>${rows || `<tr><td colspan="5">No evaluators yet.</td></tr>`}</tbody></table>
      <p class="small muted">Each TSV matches the workbook columns. Save them in <code>reports/human_eval/filled_focus/</code> (or <code>filled/</code>)
      and run <code>analyze_human_eval.py --key …_KEY.xlsx …/*_evaluation.tsv</code>.</p></div>
      <div class="card"><h2>Comments and display problems (${flagged.length})</h2><table class="data"><thead><tr><th>Rater</th><th>Item</th>
      <th>Display</th><th>Comment</th></tr></thead><tbody>${flagged.map((r) => `<tr><td>${esc(r.rater_code)}</td><td>${esc(r.item_id)}</td>
      <td>${r.display_problem ? "yes" : ""}</td><td>${esc(r.comment || "")}</td></tr>`).join("")}</tbody></table></div>`;
    $("#adm").querySelectorAll("button[data-r]").forEach((b) => b.addEventListener("click", () =>
      downloadTsv(b.dataset.r, b.dataset.p, byRater[b.dataset.r] || [])));
    if (state.mItems.length) {
      const [mr] = await Promise.all([state.store.allMeaningRatings(), ensureMeaningTexts()]);
      const mBy = {}; for (const r of mr) (mBy[r.rater_code] ||= []).push(r);
      const mRows = raters.filter((x) => !x.is_admin || mBy[x.rater_code]).map((x) => {
        const rs = mBy[x.rater_code] || [];
        const last = rs.map((r) => r.updated_at).sort().pop();
        return `<tr><td><b>${esc(x.rater_code)}</b>${x.active ? "" : " (inactive)"}</td><td>${rs.filter((r) => r.judgement).length}/${state.mItems.length}</td>
          <td>${last ? new Date(last).toLocaleString() : "—"}</td><td><button data-m="${esc(x.rater_code)}">TSV meanings</button></td></tr>`; }).join("");
      $("#adm").insertAdjacentHTML("beforeend", `<div class="card"><h2>Proverb meanings: progress and exports</h2><table class="data">
        <thead><tr><th>Rater</th><th>Judged</th><th>Last activity</th><th>Export</th></tr></thead><tbody>${mRows ||
        `<tr><td colspan="4">No judgements yet.</td></tr>`}</tbody></table><p class="small muted">Save the files in
        <code>reports/proverbs/human_meaning/</code>; the answer key (which model and condition wrote each explanation) is kept offline.</p></div>`);
      $("#adm").querySelectorAll("button[data-m]").forEach((b) => b.addEventListener("click", () =>
        downloadMeaningTsv(b.dataset.m, mBy[b.dataset.m] || [])));
    }
  } catch (e) { $("#adm").innerHTML = `<p class="status err">Could not load: ${esc(e.message || e)}</p>`; }
}


// ---------------------------------------------------------------- admin: rater progress (monitoring)
// Estimated active time: the gaps between a rater's successive saves, counting only gaps of at most 15 minutes
// (longer gaps are breaks). Only the latest save per item is stored, so this is a lower bound.
function activeMinutes(times) {
  const t = times.filter(Boolean).map((x) => new Date(x).getTime()).sort((a, b) => a - b);
  let m = 0; for (let i = 1; i < t.length; i++) { const g = (t[i] - t[i - 1]) / 60000; if (g <= 15) m += g; }
  return m;
}
const fmtMin = (m) => m < 1 ? "—" : m < 90 ? `${Math.round(m)} min` : `${(m / 60).toFixed(1)} h`;
const ago = (t) => { if (!t) return "never"; const m = (Date.now() - new Date(t).getTime()) / 60000;
  return m < 2 ? "just now" : m < 120 ? `${Math.round(m)} min ago` : m < 2880 ? `${Math.round(m / 60)} h ago` : new Date(t).toLocaleDateString(); };
const bar = (done, total) => `<div class="progress" style="min-width:90px" title="${done}/${total}"><div style="width:${total ? Math.round(100 * done / total) : 0}%"></div></div>`;
const count = (arr, key) => arr.reduce((o, r) => (r[key] ? (o[r[key]] = (o[r[key]] || 0) + 1) : 0, o), {});
let monitorTimer = null;
// Progress-page cache: every row once, then only rows saved since the newest one seen (2-minute overlap for saves in
// flight). A full reload happens every 15 minutes or when "Refresh" is clicked, so deleted rows also disappear.
const mon = { r: new Map(), m: new Map(), since: null, full: 0, busy: false };
const MON_OVERLAP_MS = 120000, MON_FULL_MS = 900000;
async function monitorData(forceFull) {
  const key = (x) => x.rater_code + "|" + x.item_id;
  const full = forceFull || !mon.since || Date.now() - mon.full > MON_FULL_MS;
  const since = full ? null : new Date(new Date(mon.since).getTime() - MON_OVERLAP_MS).toISOString();
  const [raters, ratings, mratings, consents] = await Promise.all([state.store.allRaters(), state.store.allRatings(since),
    state.mItems.length ? state.store.allMeaningRatings(since) : [], state.store.allConsents()]);
  if (full) { mon.r.clear(); mon.m.clear(); mon.full = Date.now(); }
  for (const x of ratings) mon.r.set(key(x), x);
  for (const x of mratings) mon.m.set(key(x), x);
  const newest = [...ratings, ...mratings].map((x) => x.updated_at).filter(Boolean).sort().pop();
  if (newest && (!mon.since || newest > mon.since)) mon.since = newest;
  return [raters, [...mon.r.values()], [...mon.m.values()], consents];
}

async function renderMonitor(code, forceFull = false) {
  if (!state.me.is_admin) return renderHome();
  if (mon.busy) { mon.again = [code, forceFull]; return; }   // a refresh is running: redo once it finishes
  clearInterval(monitorTimer);
  if (!$("#mon")) main().innerHTML = `<div class="row" style="justify-content:space-between"><h1 style="margin:0">Rater progress</h1>
    <span class="row"><span class="small muted" id="mon-time"></span><button id="mon-refresh">Refresh</button></span></div>
    <p class="lede">What each evaluator has done so far. Refreshes every minute while this page is open, fetching only answers saved since the last refresh.</p><div id="mon">Loading…</div>`;
  $("#mon-refresh").onclick = () => renderMonitor(code, true);
  mon.busy = true;
  try {
    const [raters, ratings, mratings, consents] = await monitorData(forceFull);
    const t1 = state.items.filter((i) => i.package === (state.pkg || "focus"));
    const t1ids = new Set(t1.map((i) => i.item_id)), t2n = state.mItems.length;
    const consented = Object.fromEntries(consents.map((c) => [c.rater_code, c.consented_at]));
    const by = (arr) => { const o = {}; for (const r of arr) (o[r.rater_code] ||= []).push(r); return o; };
    const r1 = by(ratings.filter((r) => t1ids.has(r.item_id))), r2 = by(mratings);
    const people = raters.filter((x) => x.active || r1[x.rater_code] || r2[x.rater_code]).map((x) => {
      const a = r1[x.rater_code] || [], m = r2[x.rater_code] || [];
      const done1 = a.filter(isComplete).length, done2 = m.filter((r) => r.judgement).length;
      const times = [...a, ...m].map((r) => r.updated_at), act = activeMinutes(times);
      const status = (done, total, started) => !total ? "—" : done >= total ? "Finished" : started ? "In progress" : "Not started";
      return { ...x, consent: consented[x.rater_code], a, m, done1, done2, started1: a.length,
        s1: status(done1, t1.length, a.length), s2: status(done2, t2n, m.length),
        last: times.filter(Boolean).sort().pop(), act, pace: act >= 5 ? Math.round((done1 + done2) / (act / 60)) : null };
    });
    const tally = (k) => ({ fin: people.filter((p) => p[k] === "Finished").length, prog: people.filter((p) => p[k] === "In progress").length,
      none: people.filter((p) => p[k] === "Not started").length });
    const c1 = tally("s1"), c2 = tally("s2"), nocon = people.filter((p) => !p.consent && p.active).length;
    const badge = (st) => `<span class="badge ${st === "Finished" ? "ok" : st === "In progress" ? "warn" : ""}">${st}</span>`;
    let html = `<div class="grid2"><div class="card"><h2>Task 1: compare translations (${t1.length} items)</h2>
      <p><b>${c1.fin}</b> finished · <b>${c1.prog}</b> in progress · <b>${c1.none}</b> not started</p></div>
      <div class="card"><h2>Task 2: proverb meanings (${t2n} items)</h2>
      <p><b>${c2.fin}</b> finished · <b>${c2.prog}</b> in progress · <b>${c2.none}</b> not started</p></div></div>
      ${nocon ? `<p class="status warn">${nocon} active evaluator(s) have not yet signed in and accepted the consent.</p>` : ""}
      <div class="card" style="overflow-x:auto"><table class="data"><thead><tr><th>Rater</th><th>Consent</th><th>Task 1</th><th></th>
      <th>Task 2</th><th></th><th>Last activity</th><th>Active time*</th><th>Pace*</th><th></th></tr></thead><tbody>
      ${people.map((p) => `<tr><td><b>${esc(p.rater_code)}</b><br><span class="small muted">${esc(p.email)}${p.is_admin ? " · admin" : ""}${p.active ? "" : " · inactive"}</span></td>
        <td>${p.consent ? "✓ " + new Date(p.consent).toLocaleDateString() : "<span class='muted'>not yet</span>"}</td>
        <td>${p.done1}/${t1.length}${p.started1 > p.done1 ? `<br><span class="small muted">${p.started1 - p.done1} incomplete</span>` : ""}<br>${bar(p.done1, t1.length)}</td><td>${badge(p.s1)}</td>
        <td>${t2n ? `${p.done2}/${t2n}<br>${bar(p.done2, t2n)}` : "—"}</td><td>${t2n ? badge(p.s2) : ""}</td>
        <td>${ago(p.last)}</td><td>${fmtMin(p.act)}</td><td>${p.pace ? p.pace + " items/h" : "—"}</td>
        <td><a href="#/monitor/${encodeURIComponent(p.rater_code)}">Details</a></td></tr>`).join("") ||
        `<tr><td colspan="10">No evaluators yet. Add them in Admin → Evaluators.</td></tr>`}</tbody></table>
      <p class="small muted">* Estimated from the times of saved answers (gaps over 15 minutes count as breaks); a rough
      lower bound. "Incomplete" items have some but not all fields filled in. Exports are on the Admin page.</p></div>`;
    const sel = people.find((p) => p.rater_code === code);
    if (sel) {
      const pref = count(sel.a, "preference"), judg = count(sel.m, "judgement");
      const open1 = t1.map((it, i) => [it, i]).filter(([it]) => !sel.a.some((r) => r.item_id === it.item_id && isComplete(r))).map(([, i]) => i + 1);
      const doneIds2 = new Set(sel.m.filter((r) => r.judgement).map((r) => r.item_id));
      const open2 = state.mItems.map((it, i) => [it, i]).filter(([it]) => !doneIds2.has(it.item_id)).map(([, i]) => i + 1);
      const list = (xs) => xs.length ? (xs.length > 60 ? xs.slice(0, 60).join(", ") + ` … (+${xs.length - 60} more)` : xs.join(", ")) : "none";
      const dist = (o) => Object.keys(o).length ? Object.entries(o).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${esc(k)}: <b>${v}</b>`).join(" · ") : "no answers yet";
      const comments = [...sel.a, ...sel.m].filter((r) => r.comment && r.comment.trim());
      html += `<div class="card" id="detail"><h2>Details: ${esc(sel.rater_code)}</h2>
        <p><b>Task 1 preferences:</b> ${dist(pref)}</p><p><b>Task 1 items not yet complete:</b> ${list(open1)}</p>
        ${t2n ? `<p><b>Task 2 judgements:</b> ${dist(judg)}</p><p><b>Task 2 items not yet judged:</b> ${list(open2)}</p>` : ""}
        <p><b>Display problems reported:</b> ${sel.a.filter((r) => r.display_problem).length} · <b>Comments:</b> ${comments.length}</p>
        ${comments.length ? `<table class="data"><thead><tr><th>Item</th><th>Comment</th></tr></thead><tbody>${comments.map((r) =>
          `<tr><td>${esc(r.item_id)}</td><td>${esc(r.comment)}</td></tr>`).join("")}</tbody></table>` : ""}
        <p class="small muted">Answer distributions are shown to admins only; they are for monitoring, not analysis.</p></div>`;
    }
    $("#mon").innerHTML = html;
    $("#mon-time").textContent = "Updated " + new Date().toLocaleTimeString();
    if (sel) $("#detail")?.scrollIntoView({ block: "nearest" });
  } catch (e) { $("#mon").innerHTML = `<p class="status err">Could not load progress: ${esc(e.message || e)}</p>`; }
  finally { mon.busy = false; }
  if (mon.again) { const [c, f] = mon.again; mon.again = null; return renderMonitor(c, f); }
  clearInterval(monitorTimer);
  monitorTimer = setInterval(() => {
    if (!location.hash.startsWith("#/monitor")) return clearInterval(monitorTimer);
    if (!document.hidden) renderMonitor(code);   // no requests while the tab is in the background
  }, 60000);
}

// ---------------------------------------------------------------- admin: manage evaluators
async function renderRaters(message) {
  const box = $("#raters"); if (!box) return;
  let raters;
  try { raters = await state.store.allRaters(); }
  catch (e) { box.innerHTML = `<p class="status err">Could not load evaluators: ${esc(e.message || e)}</p>`; return; }
  const meCode = state.me.rater_code;
  box.innerHTML = `<div class="card"><h2>Evaluators</h2>
    <form id="addr" class="grid-add" autocomplete="off">
      <div><label class="field" for="nr-email">Email</label><input id="nr-email" type="email" required placeholder="name@example.org"></div>
      <div><label class="field" for="nr-code">Rater code</label><input id="nr-code" type="text" required maxlength="20"
        pattern="[A-Za-z0-9_\\-]{1,20}" placeholder="R04" value="${esc(nextCode(raters))}"></div>
      <div><label class="field" for="nr-role">Role</label><select id="nr-role"><option value="rater">Rater</option>
        <option value="admin">Admin</option></select></div>
      <div class="add-btn"><button class="primary" type="submit">Add evaluator</button></div>
    </form>
    <p class="status ${message && message.err ? "err" : ""}" id="rst" role="status">${esc(message ? message.text : "")}</p>
    <p class="small muted">Added evaluators can sign in straight away with that email and see the items. Rater codes
    appear in exports instead of names. To end someone's access, deactivate them (evaluators are never deleted, so their
    ratings are kept).</p>
    <table class="data"><thead><tr><th>Code</th><th>Email</th><th>Role</th><th>Access</th><th></th></tr></thead><tbody>
    ${raters.map((r) => {
      const self = r.rater_code === meCode;
      return `<tr><td><b>${esc(r.rater_code)}</b>${self ? ' <span class="badge">you</span>' : ""}</td><td>${esc(r.email || "")}</td>
      <td><select data-role="${esc(r.rater_code)}" ${self ? "disabled" : ""} aria-label="Role of ${esc(r.rater_code)}">
        <option value="rater" ${r.is_admin ? "" : "selected"}>Rater</option><option value="admin" ${r.is_admin ? "selected" : ""}>Admin</option></select></td>
      <td>${r.active ? '<span class="badge ok">Active</span>' : '<span class="badge warn">Deactivated</span>'}</td>
      <td>${self ? "" : `<button data-act="${esc(r.rater_code)}" data-on="${r.active ? "0" : "1"}">${r.active ? "Deactivate" : "Reactivate"}</button>`}</td></tr>`;
    }).join("")}</tbody></table></div>`;
  $("#addr").addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const email = $("#nr-email").value, code = $("#nr-code").value, admin = $("#nr-role").value === "admin";
    $("#rst").className = "status"; $("#rst").textContent = "Adding…";
    try { await state.store.addRater(email, code, admin);
      renderRaters({ text: `Added ${code.trim()} (${email.trim().toLowerCase()}) as ${admin ? "admin" : "rater"}.` }); }
    catch (e) { $("#rst").className = "status err"; $("#rst").textContent = "Not added: " + (e.message || e); }
  });
  box.querySelectorAll("select[data-role]").forEach((sel) => sel.addEventListener("change", async () => {
    const code = sel.dataset.role, admin = sel.value === "admin";
    try { await state.store.updateRater(code, { is_admin: admin }); renderRaters({ text: `${code} is now ${admin ? "an admin" : "a rater"}.` }); }
    catch (e) { renderRaters({ err: true, text: "Not changed: " + (e.message || e) }); }
  }));
  box.querySelectorAll("button[data-act]").forEach((b) => b.addEventListener("click", async () => {
    const code = b.dataset.act, on = b.dataset.on === "1";
    if (!on && !confirm(`Deactivate ${code}? They will lose access immediately; their ratings are kept.`)) return;
    try { await state.store.updateRater(code, { active: on }); renderRaters({ text: `${code} ${on ? "reactivated" : "deactivated"}.` }); }
    catch (e) { renderRaters({ err: true, text: "Not changed: " + (e.message || e) }); }
  }));
}

function nextCode(raters) {
  const n = raters.map((r) => /^R(\d+)$/.exec(r.rater_code)).filter(Boolean).map((m) => +m[1]);
  return "R" + String((n.length ? Math.max(...n) : 0) + 1).padStart(2, "0");
}

function downloadTsv(code, pkg, ratings) {
  const byItem = Object.fromEntries(ratings.map((r) => [r.item_id, r]));
  const clean = (v) => String(v ?? "").replace(/[\t\r\n]+/g, " ");
  const lines = [EXPORT_COLUMNS.map(([h]) => h).join("\t")];
  for (const it of state.items.filter((i) => i.package === pkg)) {
    const row = { ...it, ...(byItem[it.item_id] || {}) };
    lines.push(EXPORT_COLUMNS.map(([, k]) => clean(row[k])).join("\t"));
  }
  const blob = new Blob(["﻿" + lines.join("\n") + "\n"], { type: "text/tab-separated-values;charset=utf-8" });
  const a = Object.assign(document.createElement("a"), { href: URL.createObjectURL(blob), download: `${code}_${pkg}_evaluation.tsv` });
  document.body.appendChild(a); a.click(); a.remove();
}

function showError(e) { console.error(e); const m = main(); if (m) m.innerHTML = `<p class="status err">Something went wrong: ${esc(e.message || e)}</p>`; }

boot().catch(showError);
