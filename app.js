/* Landed prototype. The real AI steps go through the local backend (backend/ai.js); everything else is simulated from simulated_responses.json. */
const KEY = 'landed_proto_v1';
let D, S;
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fill = (t, v) => String(t ?? '').replace(/\{(\w+)\}/g, (_, k) => v[k] ?? '');

const fresh = () => ({
  screen: 'welcome', tab: 'recs', view: null,
  profile: { studyMode: '', program: '', targetRoles: '', industries: '', locations: '', gradDate: '', workAuth: '', resumeName: '' },
  prefill: null, prefillStatus: null, prefillError: null, fileError: null, gradConflict: null, matchError: null, matchStale: false, prefDraft: null,
  facts: [], journal: [], draft: { date: '2026-11-10', type: 'project', text: '' },
  shortlist: null, rs: {}, penalties: {}, newRolesFound: false,
  docs: {}, forms: {}, apps: [], interview: null, offer: null,
  paused: false, emailConnected: false, twoWeeks: false, askInterview: null,
  journalPrompt: false, goalNote: '', log: [], editText: '', skipReason: '', skipping: null, editing: null, editFact: null, editJournal: null,
  practice: null, practiceText: '', practiceFb: {}, reflectText: '', rating: 0
});
function save() { localStorage.setItem(KEY, JSON.stringify(S)); }
/* Feedback clicks (accept / reject / correct) are also sent to the backend log (logs/ai_log.jsonl), linked to the AI request. */
const PREFILL_FEEDBACK = ['prefill_review', 'resume_rejected'];
const PARSE_FEEDBACK = ['fact_confirmed', 'fact_edited', 'fact_deleted', 'fact_undo', 'facts_confirmed_all', 'profile_verified', 'grad_conflict_resolved'];
const FEEDBACK_TYPES = [...PREFILL_FEEDBACK, ...PARSE_FEEDBACK, 'eligibility_label', 'eligibility_override', 'eligibility_reset', 'skip', 'approve', 'role_restored', 'relevance_override', 'high_chance_kept',
  'filter_override', 'exploration_declined', 'line_accept', 'line_edit', 'line_revert', 'line_undo_revert', 'claim_removed', 'claim_confirmed', 'feedback_rating', 'shortlist_generated',
  'preferences_changed', 'matches_update_requested', 'ai_error_shown', 'form_prefilled', 'form_submitted', 'tailoring_requested', 'documents_saved', 'resume_pdf_downloaded', 'cover_letter_regenerated'];
const TAILOR_FEEDBACK = ['tailoring_requested', 'line_accept', 'line_edit', 'line_revert', 'line_undo_revert', 'claim_removed', 'claim_confirmed', 'documents_saved', 'resume_pdf_downloaded', 'cover_letter_regenerated'];
function log(type, data = {}) {
  const e = { t: new Date().toISOString(), type, ...data };
  S.log.push(e);
  const [step, src] = PREFILL_FEEDBACK.includes(type) ? ['profile_prefill', S.prefill] : PARSE_FEEDBACK.includes(type) ? ['resume_parsing', S.parse]
    : TAILOR_FEEDBACK.includes(type) ? ['resume_tailoring', data.doc === 'letter' ? null : S.docs?.[data.role || S.view?.roleId]?.ai] : ['job_matching', S.ai];
  if (FEEDBACK_TYPES.includes(type)) fetch('/api/feedback', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ event: type, ai_step: data.step || step, ai_request_id: src?.request_id || null, ai_model: src?.model || null, ...data }) }).catch(() => {});
}

/* ---------- real AI: job matching (see backend/ai.js) ---------- */
const RESUME_KEY = 'landed_resume_pdf';
function getResume() {
  try { const r = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null'); if (r) return r; } catch {}
  return window._resume || { kind: 'sample' };
}
function setResume(r) { window._resume = r; try { r ? localStorage.setItem(RESUME_KEY, JSON.stringify(r)) : localStorage.removeItem(RESUME_KEY); } catch {} }
async function postAI(url, body) {
  let r;
  try { r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); }
  catch { throw new Error("Can't reach the Landed server. Check that the Terminal window running npm start is still open, then try again."); }
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(j.error || `Server error ${r.status}`), { code: j.code || null, status: r.status, request_id: j.request_id || null });
  return j;
}
/* Errors about the file itself: the file is rejected and the student is asked for a different one. */
const FILE_CODES = ['empty_file', 'too_large', 'not_pdf', 'damaged', 'too_many_pages', 'password_protected', 'not_resume', 'no_file'];
const MAX_MB = 4;
const userName = () => S.profile.name || D.sample_profile.name;
/* Job matching only sees the facts the student confirmed (with their edits). Deleted and unconfirmed facts are never sent. */
const matchFacts = () => S.facts.filter(f => f.status === 'confirmed').map(f => ({ id: f.id, category: f.category, text: f.text, ...(f.edited ? { edited_by_candidate: true } : {}) }));
async function fetchMatch() {
  const p = S.profile, preferences = { studyMode: STUDY_LABEL[p.studyMode] || '', program: p.program, targetRoles: p.targetRoles, industries: p.industries, locations: p.locations, gradDate: p.gradDate, workAuth: p.workAuth };
  return postAI('/api/match-jobs', { facts: matchFacts(), preferences });
}
function aiEval(role, req) {
  const q = S.ai?.roles?.[role.id]?.requirements.find(x => x.requirement_id === req.id);
  return q ? { s: { match: 'meets', gap: 'not', unsure: 'unsure' }[q.status] || 'unsure', r: q.evidence, ai: true } : null;
}
const landedEval = (role, req) => aiEval(role, req) || autoEval(req);
/* A role the AI found on the web becomes a role object the rest of the prototype can use. */
function webRole(a) {
  let host = ''; try { host = new URL(a.url).hostname.replace(/^www\./, ''); } catch {}
  return { id: a.role_id, company: a.company, title: a.title, shortTitle: a.title, location: a.location, deadline: a.deadline || 'Not stated',
    source: host || 'Web search', url: a.url, interviewChance: +a.interview_chance || 0, tags: [], offerTerms: a.start || a.employment_type,
    employmentType: a.employment_type, start: a.start, urlStatus: a.url_status, urlMentionsCompany: a.url_mentions_company, requirements: a.requirements.map(q => ({ id: q.requirement_id, kind: 'judgment', text: q.text })) };
}
const LINK_STATUS = {
  live: ['b-eligible', '✓ Link works', 'We opened this link and the page loaded.'],
  closed: ['b-input', 'Posting may be closed', 'The page loads but says the role is closed or filled.'],
  dead: ['b-not', '✕ Link broken (404)', 'This link returns "not found". The job may not exist or has been taken down.'],
  unreachable: ['b-not', '✕ Link unreachable', 'We could not open this link. It may be invalid or the site is down.'],
  invalid: ['b-not', '✕ Invalid link', 'This is not a usable public web link.'],
  blocked: ['b-gray', 'Could not auto-check', 'The site blocks automated checks (common for LinkedIn and job boards). Click the link to check by hand.']
};
const postingLink = role => {
  if (!role.url) return ` · <span class="badge b-gray" title="This role comes from the built-in sample list, so there is no real posting to open. Switch job_matching.role_source to web_search in config.json for real postings.">Sample role: no real posting</span>`;
  const st = LINK_STATUS[role.urlStatus], warn = role.urlStatus === 'live' && role.urlMentionsCompany === false ? ' (page does not mention the company)' : '';
  return ` · <a href="${esc(role.url)}" target="_blank" rel="noopener noreferrer">View real posting ↗</a>${st ? ` <span class="badge ${st[0]}" title="${esc(st[2] + warn)}">${st[1]}${warn ? ' ⚠' : ''}</span>` : ''}`;
};
const pct = x => Math.round((+x || 0) * 100) + '%';
function aiBox(role) {
  const a = S.ai?.roles?.[role.id]; if (!a) return '';
  const li = xs => xs.map(x => `<li>${esc(x)}</li>`).join(''), [bl, bc] = band(role);
  return `<div class="ai-box small"><div><span class="badge b-blue">AI match</span> Interview chance <span class="badge ${bc}">${bl}</span></div>
  ${a.chance_band === 'not_enough_information' ? '<div class="small mute" style="margin-top:4px">Landed doesn\'t have enough confirmed information about you to estimate this. Answer the flagged requirements to get an estimate.</div>' : ''}
  ${a.relevant === false ? `<div class="notice small" style="margin:6px 0 0"><b>Shown because your chances look strong.</b> The AI flagged a possible mismatch: ${esc(a.relevance_reason)}</div>` : ''}
  <div style="margin-top:4px">${esc(a.why)}</div>
  <div class="grid2" style="margin-top:4px">${a.strengths.length ? `<div><b>Where you match</b><ul>${li(a.strengths)}</ul></div>` : ''}${a.gaps.length ? `<div><b>Gaps</b><ul>${li(a.gaps)}</ul></div>` : ''}</div></div>`;
}
function go(patch) { Object.assign(S, patch); save(); render(); window.scrollTo(0, 0); }
function upd() { save(); render(); }
function toast(m) { const d = document.createElement('div'); d.textContent = m; $('#toast').appendChild(d); setTimeout(() => d.remove(), 3200); }

/* ---------- data helpers ---------- */
const allRoles = () => D.roles.concat(D.new_roles, D.backup_roles || [], D.fulltime_roles || [], S?.webRoles || []);
const roleById = id => allRoles().find(r => r.id === id);
const rs = id => (S.rs[id] ||= { status: 'new', labels: {} });
const fact = id => S.facts.find(f => f.id === id && f.status === 'confirmed');
const fmtD = iso => iso ? `${iso.slice(5, 7)}/${iso.slice(8, 10)}/${iso.slice(2, 4)}` : '';
const fmtLong = iso => new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
const fmtTime = iso => new Date(iso).toLocaleString('en-US', { weekday: 'short', hour: 'numeric', minute: '2-digit' }).replace('PM', 'pm').replace('AM', 'am');
function jFind(spec) {
  const c = S.journal.filter(j => j.confirmed).sort((a, b) => b.date.localeCompare(a.date));
  if (spec === 'type:goal') return c.find(j => j.type === 'goal');
  return c.find(j => new RegExp(spec, 'i').test(j.text));
}
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
function parseYM(t) { const m = /(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{4})/i.exec(t || ''); return m ? +m[2] * 12 + MONTHS.indexOf(m[1].toLowerCase()) + 1 : null; }
const ymNum = s => +s.slice(0, 4) * 12 + +s.slice(5, 7);
function lev(a, b) { const m = a.length, n = b.length; if (!m) return n; if (!n) return m; let p = Array.from({ length: n + 1 }, (_, i) => i); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; }

/* ---------- simulated eligibility (rules for dates/GPA/work auth, keyword matching, vague => unsure) ---------- */
function autoEval(req) {
  const T = D.eligibility_templates;
  switch (req.kind) {
    case 'gradRange': {
      const f = fact('grad'); const ym = f && parseYM(f.text);
      if (!ym) return { s: 'unsure', r: T.gradRange.missing };
      const ok = ym >= ymNum(req.from) && ym <= ymNum(req.to);
      return { s: ok ? 'meets' : 'not', r: fill(T.gradRange[ok ? 'meets' : 'not'], { value: f.text, from: req.fromLabel, to: req.toLabel }) };
    }
    case 'workAuth': {
      const f = fact('auth');
      if (!f) return { s: 'unsure', r: T.workAuth.missing };
      const ok = /citizen|permanent resident|green card|authorized/i.test(f.text) && !/\bnot\b|need|require|sponsor/i.test(f.text);
      return { s: ok ? 'meets' : 'not', r: fill(T.workAuth[ok ? 'meets' : 'not'], { value: f.text }) };
    }
    case 'minYears': {
      const f = fact('exp1'); const m = f && /(\d+)\s*years?/i.exec(f.text);
      if (!m) return { s: 'unsure', r: T.minYears.missing };
      const years = +m[1], ok = years >= req.years;
      const emp = (/,\s*([^(]+?)\s*\(/.exec(f.text) || [])[1] || 'your last role';
      return { s: ok ? 'meets' : 'not', r: fill(T.minYears[ok ? 'meets' : 'not'], { years, need: req.years, employer: emp }) };
    }
    case 'keyword': {
      const j = jFind(req.keyword);
      if (j) return { s: 'meets', r: fill(T.keyword.journal, { keyword: req.keyword, date: fmtD(j.date), snippet: j.text }) };
      const f = S.facts.find(x => x.status === 'confirmed' && new RegExp('\\b' + req.keyword + '\\b', 'i').test(x.text));
      if (f) return { s: 'meets', r: fill(T.keyword.resume, { keyword: req.keyword, category: f.category }) };
      return { s: 'unsure', r: fill(T.keyword.missing, { keyword: req.keyword }) };
    }
    default: return { s: 'unsure', r: T.judgment.unsure };
  }
}
function evalReq(role, req) {
  const a = landedEval(role, req), L = rs(role.id).labels[req.id];
  if (!L) return { ...a, user: false, auto: a };
  if (L.v === 'meets') return { s: 'meets', r: 'You confirmed that you meet this requirement.', user: true, auto: a };
  if (L.v === 'not') return { s: 'not', r: "You said you don't meet this requirement.", user: true, auto: a };
  return { s: 'unsure', r: "You said you're not sure. It stays flagged and is never silently included or dropped.", user: true, auto: a };
}
function overall(role) {
  const res = role.requirements.map(q => evalReq(role, q).s);
  return res.includes('not') ? 'not' : res.includes('unsure') ? 'input' : 'eligible';
}
const BADGE = { eligible: ['Eligible', 'b-eligible'], input: ['Needs your input', 'b-input'], not: ['Not eligible', 'b-not'] };
function score(role) {
  const ai = S.ai?.roles?.[role.id];
  let s = ai ? (ai.chance_band === 'not_enough_information' ? -1 : +ai.interview_chance) : role.interviewChance; const g = jFind('type:goal');
  if (g && !ai) {
    if (/fintech/i.test(g.text) && role.tags.includes('fintech')) s += .05;
    if (/\bSF\b|San Francisco/i.test(g.text) && role.tags.includes('sf')) s += .03;
    if (/NYC|New York/i.test(g.text) && role.tags.includes('nyc')) s += .03;
  }
  role.tags.forEach(t => s -= (S.penalties[t] || 0));
  return s;
}
const LIVE = ['new', 'approved', 'applied'];
const listed = () => (S.shortlist || []).map(roleById);
function ranked() {
  return listed().filter(r => LIVE.includes(rs(r.id).status) && !r.stretch && overall(r) !== 'not').sort((a, b) => score(b) - score(a));
}
const stretchRoles = () => listed().filter(r => r.stretch && LIVE.includes(rs(r.id).status) && overall(r) !== 'not');
/* Filtered out = Landed's own eligibility check failed a hard requirement (not something the student said). */
const filteredOut = () => listed().filter(r => rs(r.id).status === 'new' && overall(r) === 'not');
/* Confidence band instead of a falsely precise %; "early estimate" while few outcomes exist for this employer. */
const BANDS = { high: ['High chance', 'b-eligible'], medium: ['Medium chance', 'b-input'], low: ['Low chance', 'b-gray'], not_enough_information: ['Not enough information', 'b-gray'] };
function band(role) {
  const a = S.ai?.roles?.[role.id]; if (a) return BANDS[a.chance_band] || BANDS.low;
  const s = score(role);
  return s >= .55 ? BANDS.high : s >= .4 ? BANDS.medium : BANDS.low;
}
const isEarly = role => (role.outcomes ?? 0) < (D.search.earlyThreshold || 20);
const EARLY_TIP = 'Early estimate: Landed has fewer than 20 known outcomes for roles like this, so this ranking is based mostly on how well your profile fits the posting. It gets more accurate as students report results.';
function chanceLine(role) {
  const [l, c] = band(role);
  return `<div class="row small" style="margin-top:8px"><span class="mute">Interview chance:</span> <span class="badge ${c}">${l}</span>
  ${isEarly(role) ? `<span class="badge b-early">Early estimate</span> <span class="info" tabindex="0" role="img" aria-label="${esc(EARLY_TIP)}" data-tip="${esc(EARLY_TIP)}">i</span>` : `<span class="mute">based on ${role.outcomes} past outcomes</span>`}</div>`;
}
function whyList(role) {
  if (!role.drivers?.length) return '';
  return `<div class="why"><div class="cat">Why this role</div><ul>${role.drivers.map(d => `<li>${esc(d)}</li>`).join('')}</ul></div>`;
}

/* ---------- render ---------- */
function render() {
  if (window._ov) { clearInterval(window._ov); window._ov = null; }
  const el = $('#app');
  if (S.screen === 'welcome') el.innerHTML = vWelcome();
  else if (S.screen === 'onboarding') el.innerHTML = vOnboarding();
  else if (S.screen === 'parsing') el.innerHTML = S.parseError
    ? `<div class="center card"><h2>Landed couldn't read your resume</h2><div class="bad">${esc(S.parseError)}</div><p class="small mute">No facts are shown, so you never see information that isn't yours.</p>
      <div class="row"><button class="btn pri" data-act="runParse">Try again</button><button class="btn" data-act="backToSetup">Back to setup</button></div></div>`
    : `<div class="center card"><h2>Reading your resume…</h2><p class="mute">Parsing ${esc(S.profile.resumeName)} into structured facts. With the real AI this takes 10 to 30 seconds.</p><div class="spin"></div></div>`;
  else if (S.screen === 'verify') el.innerHTML = vVerify();
  else el.innerHTML = vApp();
  $('#demobar').innerHTML = vDemo();
  if (S.screen === 'app' && S.view?.name === 'overnight' && S.view.phase === 'run') runOvernight();
}
const vDemo = () => `<b>Demo controls</b>
  <button class="btn" data-act="startOvernight" ${S.screen !== 'app' || S.shortlist ? 'disabled' : ''}>⏩ Overnight search → 7:00 am</button>
  <button class="btn" data-act="checkInbox" data-v="verified" ${S.apps.some(a => vstate(a) === 'pending') ? '' : 'disabled'}>✉️ Confirmation found</button>
  <button class="btn" data-act="checkInbox" data-v="notfound" ${S.apps.some(a => vstate(a) === 'pending') ? '' : 'disabled'}>✉️ No confirmation</button>
  <button class="btn" data-act="ffTwoWeeks" ${S.twoWeeks || !S.apps.length ? 'disabled' : ''}>⏩ Fast-forward 2 weeks</button>
  <button class="btn" data-act="reset">Reset demo</button>`;

function vWelcome() {
  return `<div class="center card" style="text-align:center"><div class="logo">Landed<i></i></div>
  <p class="mute small" style="margin:2px 0 18px">An AI job application agent, offered by</p>
  <h2>${esc(D.school.office)}</h2><p>${esc(D.school.name)}</p>
  <p class="mute">Find the roles you actually qualify for, send honest tailored applications, and get better at interviews.</p>
  <button class="btn pri" data-act="signin">Sign in with school account</button></div>`;
}
/* Each field the AI filled in says where the value came from, so the student knows what to double-check. */
function prefillTag(k) {
  const a = S.prefill?.fields?.[k]; if (!a) return '';
  if (!a.value) return a.source === 'not_found' ? '<span class="small mute">Not found on your resume: please fill in</span>' : '';
  if (String(S.profile[k] ?? '').trim() !== a.value) return '<span class="badge b-blue">Edited by you</span>';
  return a.source === 'resume' ? '<span class="badge b-eligible">Read from your resume</span>' : '<span class="badge b-guess">Guessed from your experience: check this</span>';
}
function prefillStatus() {
  if (S.fileError) return `<div class="bad"><b>Please upload a different file.</b> ${esc(S.fileError)}</div>`;
  if (S.prefillStatus === 'reading') return '<div class="prefill-status mute">⏳ Checking your file and reading your resume to fill in the form (about 5 to 15 seconds)…</div>';
  if (S.prefillStatus === 'done') { const n = Object.values(S.prefill.fields).filter(a => a.value).length;
    return `<div class="prefill-status">✓ Landed filled in ${n} field${n === 1 ? '' : 's'} from your resume. Each one says whether it was read or guessed: check anything marked <i>Guessed</i>. You can edit everything.</div>`; }
  if (S.prefillStatus === 'off') return '<div class="prefill-status mute">Automatic form filling is switched off (simulated mode), so please fill in the form yourself.</div>';
  if (S.prefillStatus === 'error') return `<div class="notice small" style="margin-top:8px"><b>Landed couldn't read your resume to fill in the form.</b> ${esc(S.prefillError)} You can fill it in yourself, or <button class="btn sm" data-act="retryPrefill">Try again</button></div>`;
  return '';
}
const STUDY_LABEL = { 'full-time': 'Full-time student: wants INTERNSHIPS only', 'part-time': 'Part-time student: open to BOTH internships and full-time jobs' };
const studySelect = bind => `<select data-bind="${bind}"><option value="">Choose one…</option><option value="full-time" ${(bind.startsWith('prefDraft') ? ({ ...S.profile, ...(S.prefDraft || {}) }) : S.profile).studyMode === 'full-time' ? 'selected' : ''}>Full-time student: looking for internships</option><option value="part-time" ${(bind.startsWith('prefDraft') ? ({ ...S.profile, ...(S.prefDraft || {}) }) : S.profile).studyMode === 'part-time' ? 'selected' : ''}>Part-time student: open to internships and full-time jobs</option></select>`;
function vOnboarding() {
  const p = S.profile, busy = S.prefillStatus === 'reading';
  const inp = (k, label, ph) => `<div><label>${label} <span id="tag-${k}">${prefillTag(k)}</span></label><input type="text" data-bind="profile.${k}" value="${esc(p[k] ?? '')}" placeholder="${ph}" ${busy ? 'disabled' : ''}></div>`;
  return `<div class="wrap"><div class="logo">Landed<i></i></div><div class="card" style="margin-top:14px"><h2>Set up your profile</h2>
  <p class="mute small">Signed in as ${esc(userName())} · ${esc(D.school.office)}</p>
  <label>Are you a full-time or part-time student?</label>${studySelect('profile.studyMode')}
  <p class="small mute" style="margin:4px 0 12px">Full-time students are shown internships. Part-time students are shown a mix of internships and full-time jobs.</p>
  <label>Resume (PDF, under ${MAX_MB} MB, up to 3 pages)</label>
  <div class="card flat" style="border-style:dashed;text-align:center">${p.resumeName ? `📄 <b>${esc(p.resumeName)}</b>` : 'Drop your resume here, or choose a file'}<br>
  <input type="file" id="resume" accept="application/pdf,.pdf" style="margin-top:8px" ${busy ? 'disabled' : ''}>${p.resumeName || S.fileError ? '' : '<div class="small mute" style="margin-top:6px">Landed reads it and fills in the form below for you.</div>'}</div>
  ${prefillStatus()}
  <div class="grid2">${inp('program', 'Program', 'e.g. MBA, MS Finance, BA Economics')}${inp('gradDate', 'Graduation date', 'e.g. June 2028')}
  ${inp('workAuth', 'Work authorization', 'e.g. US citizen, F-1 visa')}${inp('targetRoles', 'Target roles', 'e.g. Product Management')}
  ${inp('industries', 'Industries <span class="small mute">(optional, blank = any)</span>', 'e.g. Fintech')}${inp('locations', 'Locations <span class="small mute">(optional, blank = any)</span>', 'e.g. San Francisco or NYC')}</div>
  <div class="row" style="margin-top:16px"><button class="btn pri" data-act="submitProfile" ${busy ? 'disabled' : ''}>Continue</button><button class="btn ghost" data-act="fillExample">Fill with example (Priya Shah)</button></div></div></div>`;
}
/* Facts the AI wasn't sure about (under 80% confidence) must be confirmed one by one. */
const lowConf = f => f.confidence != null && f.confidence < 0.8;
const needsCheck = f => f.status === 'pending' && (lowConf(f) || (f.id === 'grad' && S.gradConflict));
/* The resume's graduation date vs the one typed in the form. Different month or year = ask the student. */
function gradConflict() {
  const g = S.facts.find(f => f.id === 'grad'), form = String(S.profile.gradDate || '').trim();
  if (!g || g.source !== 'resume' || !form) return null;
  const a = parseYM(g.text), b = parseYM(form);
  const differ = a && b ? a !== b : g.text.trim().toLowerCase() !== form.toLowerCase();
  return differ ? { resume: g.text.trim(), form } : null;
}
function vVerify() {
  let last = '', h = '';
  S.facts.forEach(f => {
    if (f.category !== last) { h += `<div class="cat" style="margin-top:14px">${esc(f.category.replace(/ \(.*\)/, ''))}</div>`; last = f.category; }
    const ed = S.editFact === f.id, chk = needsCheck(f);
    const meta = f.confidence != null ? ` <span class="small mute">${f.source === 'profile form' ? 'from your profile form · ' : ''}AI confidence ${pct(f.confidence)}</span>` : '';
    h += `<div class="fact ${f.status === 'deleted' ? 'del' : ''} ${chk ? 'check' : ''}"><div style="flex:1;min-width:240px">${ed ? `<input type="text" data-bind="editText" value="${esc(S.editText)}">` : esc(f.text) + meta}
    ${f.status === 'confirmed' ? ` <span class="badge b-eligible">Confirmed</span>${f.edited ? ' <span class="badge b-blue">Edited by you</span>' : ''}` : f.status === 'deleted' ? ' <span class="badge b-gray">Deleted</span>' : chk ? ' <span class="badge b-check">Check this</span>' : ' <span class="badge b-input">Pending</span>'}</div>
    <div class="row">${ed ? `<button class="btn sm pri" data-act="saveFact" data-id="${f.id}">Save</button><button class="btn sm" data-act="cancelFact">Cancel</button>`
      : f.status === 'deleted' ? `<button class="btn sm" data-act="undoFact" data-id="${f.id}">Undo</button>`
      : `<button class="btn sm go" data-act="confirmFact" data-id="${f.id}">Confirm</button><button class="btn sm" data-act="editFact" data-id="${f.id}">Edit</button><button class="btn sm" data-act="deleteFact" data-id="${f.id}">Delete</button>`}</div></div>`;
  });
  const pending = S.facts.filter(f => f.status === 'pending').length, checks = S.facts.filter(needsCheck).length, gc = S.gradConflict;
  return `<div class="wrap"><div class="logo">Landed<i></i></div><div class="card" style="margin-top:14px"><h2>Verify your profile</h2>
  ${S.parse ? `<div class="ai-box small"><span class="badge b-blue">AI read your resume</span> ${esc(S.parse.model)} pulled these facts from ${esc(S.profile.resumeName)}. Check each one: AI can misread.</div>` : ''}
  ${gc ? `<div class="notice"><b>Which graduation date is right?</b> Your resume says <b>${esc(gc.resume)}</b>, but you entered <b>${esc(gc.form)}</b> in the form. Landed uses this to decide between internships and full-time roles, so it won't guess.
    <div class="row" style="margin-top:8px"><button class="btn sm" data-act="resolveGrad" data-v="resume">${esc(gc.resume)} (my resume is right)</button><button class="btn sm" data-act="resolveGrad" data-v="form">${esc(gc.form)} (the form is right)</button></div></div>` : ''}
  <div class="notice">Landed only uses facts you confirm, and job matching uses nothing else. Confirm, edit, or delete each one below.${checks ? ` <b>${checks} fact${checks > 1 ? 's are' : ' is'} marked "Check this":</b> the AI wasn't sure about ${checks > 1 ? 'them' : 'it'}, so confirm ${checks > 1 ? 'them' : 'it'} one by one.` : ''}</div>${h}
  <div class="row" style="margin-top:16px"><button class="btn pri" data-act="finishVerify" ${pending ? 'disabled' : ''}>Save verified profile</button>
  <button class="btn ghost" data-act="confirmAll" ${pending > checks ? '' : 'disabled'}>Confirm all remaining${checks ? ' (except "Check this")' : ''}</button><span class="mute small">${pending ? pending + ' fact(s) still pending' : 'All facts reviewed'}</span></div></div></div>`;
}

function vApp() {
  const tabs = [['recs', 'Job recs'], ['tracker', 'Applications'], ['journal', 'Career journal'], ['settings', 'Settings']];
  let body;
  const v = S.view;
  if (v && v.name === 'overnight') body = vOvernight();
  else if (v && v.name === 'role') body = vRole(roleById(v.roleId));
  else if (v && v.name === 'tailor') body = vTailor(roleById(v.roleId));
  else if (v && v.name === 'form') body = vForm(roleById(v.roleId));
  else if (v && v.name === 'submitted') body = vSubmitted(roleById(v.roleId));
  else if (v && v.name === 'prep') body = vPrep();
  else if (v && v.name === 'offer') body = vOffer();
  else body = { recs: vRecs, tracker: vTracker, journal: vJournal, settings: vSettings }[S.tab]();
  return `<div class="top"><div class="logo" style="font-size:24px">Landed<i></i></div><small>${esc(D.school.office)} · ${esc(userName())}</small></div>
  <div class="tabs">${tabs.map(([k, l]) => `<button class="tab ${S.tab === k && !S.view ? 'on' : ''}" data-act="tab" data-id="${k}">${l}</button>`).join('')}</div>
  <div class="wrap">${body}</div>`;
}
const back = (l = '← Back to shortlist') => `<p><button class="btn sm ghost" data-act="home">${l}</button></p>`;

/* ----- Job recs ----- */
function reqList(role, interactive) {
  return role.requirements.map(q => {
    const e = evalReq(role, q), icon = { meets: ['✓', 'meets'], not: ['✗', 'not'], unsure: ['?', 'unsure'] }[e.s];
    let extra = '';
    if (interactive) {
      const btn = (v, l) => `<button class="btn sm" data-act="label" data-role="${role.id}" data-req="${q.id}" data-v="${v}" data-kind="label">${l}</button>`;
      if (e.s === 'unsure') extra = `<div class="unsure-box">${q.postingText ? `<div class="small mute">Exact posting text</div><div class="quote">${esc(q.postingText)}</div>` : ''}
        <div class="small"><b>What Landed compared it to:</b> ${esc(e.auto?.ai ? e.auto.r : (q.comparedTo || e.r))}</div><div style="margin:8px 0 6px"><b>Do you meet this requirement?</b></div>
        <div class="row">${btn('meets', 'I qualify')}${btn('not', "I don't qualify")}${btn('notsure', 'Not sure')}</div></div>`;
      else extra = `<details class="small"><summary class="mute" style="cursor:pointer">${e.user ? 'You labeled this' : 'Disagree?'} Override</summary><div class="row" style="margin-top:4px">
        <button class="btn sm" data-act="label" data-role="${role.id}" data-req="${q.id}" data-v="meets" data-kind="override">I do meet this</button>
        <button class="btn sm" data-act="label" data-role="${role.id}" data-req="${q.id}" data-v="not" data-kind="override">I don't meet this</button>
        ${e.user ? `<button class="btn sm ghost" data-act="clearLabel" data-role="${role.id}" data-req="${q.id}">Reset to Landed's result</button>` : ''}</div></details>`;
    }
    return `<div class="req"><div class="ic ${icon[1]}">${icon[0]}</div><div style="flex:1"><b>${esc(q.text)}</b><div class="small mute">${esc(e.r)}</div>${extra}</div></div>`;
  }).join('');
}
function roleCard(role, rank) {
  const o = overall(role), st = rs(role.id).status, b = BADGE[o], stretch = role.stretch;
  return `<div class="card ${stretch ? 'stretch' : ''}">${stretch ? `<div class="row sp" style="margin-bottom:8px"><span class="badge b-stretch">★ Stretch pick</span><span class="small mute">1 of your 5 daily picks</span></div>
  <div class="small" style="margin-bottom:10px">${esc(role.stretchNote)}</div>` : ''}<div class="row sp"><div class="row"><div class="rank">${stretch ? '★' : rank}</div><div><b style="font-size:17px">${esc(role.shortTitle)}, ${esc(role.company)}</b>
  <div class="small mute">${esc(role.title)} · ${esc(role.employmentType || '')}${role.start ? ', starts ' + esc(role.start) : ''} · ${esc(role.location)} · Deadline ${esc(role.deadline)} · ${esc(role.source)}${postingLink(role)}</div></div></div>
  <span class="badge ${st === 'applied' ? 'b-blue' : b[1]}">${st === 'applied' ? 'Applied' : b[0]}</span></div>
  ${S.ai?.roles?.[role.id] ? aiBox(role) : chanceLine(role) + whyList(role)}
  <details class="small" style="margin-top:6px"><summary class="mute" style="cursor:pointer">Requirements (${role.requirements.length})</summary>${reqList(role, false)}</details>
  ${S.skipping === role.id ? `<div class="unsure-box"><b>Skip this role?</b> <span class="small mute">Reason is optional and helps adjust future rankings.</span>
    <select data-bind="skipReason"><option value="">No reason</option><option>Not interested in this company</option><option>Wrong location</option><option>Wrong type of role</option><option>Timing doesn't work</option></select>
    <div class="row" style="margin-top:8px"><button class="btn sm pri" data-act="confirmSkip" data-id="${role.id}">Confirm skip</button><button class="btn sm" data-act="cancelSkip">Cancel</button></div></div>`
  : `<div class="row" style="margin-top:8px"><button class="btn sm" data-act="openRole" data-id="${role.id}">Open</button>
    ${st === 'applied' ? '' : `<button class="btn sm pri" data-act="prepare" data-id="${role.id}" ${o === 'not' ? 'disabled' : ''}>Prepare application</button>${stretch && !S.ai ? `<button class="btn sm" data-act="swapStretch" data-id="${role.id}">Swap for a safer role</button>` : `<button class="btn sm" data-act="skip" data-id="${role.id}">Skip</button>`}`}</div>`}</div>`;
}
function vRecs() {
  if (S.paused) return `<div class="good"><b>Your search is paused.</b> Daily shortlists are off. <button class="btn sm" data-act="resumeSearch">Resume search</button></div>`;
  if (!S.shortlist && S.matchError) return `<div class="card"><h2>Top roles for you</h2><div class="bad"><b>Landed couldn't rank roles for you.</b> ${esc(S.matchError)}</div>
    <p class="small mute">No roles or scores are shown, so you never see results that aren't yours.</p><button class="btn pri" data-act="updateMatches">Try again</button></div>`;
  if (!S.shortlist) return `<div class="card"><h2>Top roles for you</h2><p class="mute">No shortlist yet. Landed checks new postings overnight and has your shortlist ready by 7:00 am.</p>
    <button class="btn pri" data-act="startOvernight">Simulate the overnight search</button></div>`;
  const list = ranked(), st = stretchRoles(), filt = filteredOut(), skipped = listed().filter(r => ['skipped', 'swapped'].includes(rs(r.id).status)), removed = listed().filter(r => rs(r.id).status === 'removed');
  const WHY5 = 'Landed shows a few roles it thinks are worth a tailored application, not an endless feed. It checked ' + D.search.totalRoles + ' postings overnight. You can always search again or open the roles it filtered out below.';
  const src = S.ai ? `${S.ai.source === 'web_search' ? `found by AI web search (${S.ai.search_steps} search steps) and ` : ''}ranked by AI (${esc(S.ai.model)}) by relevance and predicted chance of an interview${S.ai.dropped_links ? ` · ${S.ai.dropped_links} job${S.ai.dropped_links === 1 ? '' : 's'} hidden because the link did not work` : ''}` : `ranked by predicted chance of an interview · ${list.length + st.length} picks from ${D.search.totalRoles} postings`;
  return `${S.matchStale ? '<div class="notice"><b>Your preferences changed.</b> These matches are from before the change. <button class="btn sm pri" data-act="updateMatches">Update my matches</button></div>' : ''}
  ${S.ai?.summary ? `<div class="ai-box small"><span class="badge b-blue">AI read your resume</span> ${esc(S.ai.summary)}${S.ai.stage ? `<div style="margin-top:4px"><b>Career stage:</b> ${esc(S.ai.stage)}</div>` : ''}</div>` : ''}
  <div class="row sp"><div><h2>Top roles for you</h2><div class="mute small">${esc(D.search.shortlistDate)} · ${src} <span class="info" tabindex="0" role="img" aria-label="${esc(WHY5)}" data-tip="${esc(WHY5)}">i</span></div></div>
  <button class="btn pri" data-act="findNow" ${S.searching ? 'disabled' : ''}>${S.searching ? 'Searching…' : 'Find new roles now'}</button></div><div style="height:12px"></div>
  ${S.ai?.source === 'web_search' && Object.values(S.ai.roles).filter(r => r.relevant).length < 5 ? `<div class="notice"><b>Only ${Object.values(S.ai.roles).filter(r => r.relevant).length} relevant role${Object.values(S.ai.roles).filter(r => r.relevant).length === 1 ? '' : 's'} found.</b> The live search came back thin, even after a wider second pass. Click <b>Find new roles now</b> to search again. Nothing here is sample data.</div>` : ''}
  ${S.searching ? '<div class="card"><div class="spin"></div><p style="text-align:center" class="mute">Searching the career portal and company sites…</p></div>' : ''}
  ${list.map((r, i) => roleCard(r, i + 1)).join('') || (S.ai ? '<div class="card mute">The AI found no relevant roles in this batch. See the hidden roles below.</div>' : '')}
  ${st.map(r => roleCard(r, 0)).join('')}
  ${hiddenRoles()}
  ${filt.length ? `<details class="card flat" ${S.filtOpen ? 'open' : ''}><summary data-act="toggleFilt" style="cursor:pointer"><b>Filtered out by Landed (${filt.length})</b> <span class="small mute">· close matches that failed a hard requirement. Think Landed got one wrong?</span></summary>
    ${filt.map(r => { const fails = r.requirements.map(q => [q, evalReq(r, q)]).filter(([, e]) => e.s === 'not');
      return `<div class="filt"><div style="flex:1"><b>${esc(r.shortTitle)}, ${esc(r.company)}</b> <span class="small mute">· ${esc(r.location)}</span>${fails.map(([q, e]) => `<div class="small"><span style="color:var(--red);font-weight:700">✗</span> ${esc(q.text)} <span class="mute">· ${esc(e.r)}</span></div>`).join('')}</div>
      <button class="btn sm" data-act="qualifyFiltered" data-id="${r.id}">I do qualify</button></div>`; }).join('')}
    <div class="small mute" style="margin-top:8px">If you say you qualify, the role comes back to your shortlist and Landed learns from your answer.</div></details>` : ''}
  ${removed.length ? `<div class="card flat"><b>Removed (${removed.length})</b>${removed.map(r => `<div class="small" style="margin-top:6px">${esc(r.shortTitle)}, ${esc(r.company)}: ${esc(rs(r.id).removedReason)} <button class="btn sm ghost" data-act="restore" data-id="${r.id}">Restore</button></div>`).join('')}</div>` : ''}
  ${skipped.length ? `<div class="card flat"><b>Skipped (${skipped.length})</b>${skipped.map(r => `<div class="small mute" style="margin-top:6px">${esc(r.shortTitle)}, ${esc(r.company)}${rs(r.id).status === 'swapped' ? ' · stretch pick swapped for a safer role' : (rs(r.id).skipReason ? ' · ' + esc(rs(r.id).skipReason) : '') + ' (similar roles will rank lower)'}</div>`).join('')}</div>` : ''}`;
}
function hiddenRoles() {
  if (!S.ai) return '';
  const h = Object.values(S.ai.roles).filter(r => !r.relevant && !S.shortlist.includes(r.role_id)); // strong-chance roles are already on the list
  if (!h.length) return '';
  return `<details class="card flat"><summary style="cursor:pointer"><b>Hidden: not relevant for you (${h.length})</b> <span class="small mute">The AI filtered these out. Disagree? Add one back.</span></summary>
  ${h.map(a => { const r = roleById(a.role_id); return `<div class="small" style="margin-top:8px;border-top:1px dashed var(--line);padding-top:6px"><b>${esc(r.shortTitle)}, ${esc(r.company)}</b> <span class="mute">${esc(r.employmentType || '')}${r.start ? ', starts ' + esc(r.start) : ''} · ${esc(r.location)}</span><div>${esc(a.relevance_reason)}</div>
  <button class="btn sm ghost" data-act="markRelevant" data-id="${r.id}">It's relevant to me, show it</button></div>`; }).join('')}</details>`;
}
function vRole(role) {
  const o = overall(role), b = BADGE[o], st = rs(role.id).status;
  return `${back()}<div class="card"><div class="row sp"><div><h2>${esc(role.title)}</h2><div class="mute">${esc(role.company)} · ${esc(role.employmentType || '')}${role.start ? ', starts ' + esc(role.start) : ''} · ${esc(role.location)} · Deadline ${esc(role.deadline)} · ${esc(role.source)}${postingLink(role)}</div></div><span class="badge ${b[1]}">${b[0]}</span></div>
  ${aiBox(role)}<h3 style="margin-top:14px">Requirements</h3>${reqList(role, true)}
  <div class="row" style="margin-top:12px">${st === 'applied' ? '' : `<button class="btn pri" data-act="prepare" data-id="${role.id}" ${o === 'not' ? 'disabled' : ''}>Prepare application</button><button class="btn" data-act="skip" data-id="${role.id}">Skip</button>`}
  ${o === 'input' ? '<span class="small mute">Resolve the flagged requirement first. Landed never silently includes or drops unsure roles.</span>' : ''}
  ${o === 'not' ? '<span class="small mute">You can still override a result above if Landed got it wrong.</span>' : ''}</div></div>`;
}
function vOvernight() {
  if (S.view.phase === 'waiting') return `<div class="night"><h2 style="color:#fff">Almost there 🌙</h2><div class="panel"><b>The AI is reading your resume and finding open roles that fit you…</b>
    <div class="spin"></div><div class="small">With the web search on, this takes about 2 to 4 minutes. With the sample list, 20 to 60 seconds.</div></div></div>`;
  const done = S.view.phase === 'done';
  return `<div class="night"><h2 style="color:#fff">${done ? 'Good morning ☀️' : 'Landed is working while you sleep 🌙'}</h2>
  <div class="panel"><b>Checking <span id="ovn">${done ? D.search.totalRoles : 0}</span> of ${D.search.totalRoles} roles</b><div class="bar" style="margin:8px 0"><div id="ovbar" style="width:${done ? 100 : 0}%"></div></div>
  <div id="ovlist">${done ? D.search.scan.map(s => scanRow(s)).join('') : ''}</div>
  ${done ? '' : '<button class="btn sm" style="margin-top:10px" data-act="skipOvernight">Skip ahead to 7:00 am</button>'}</div>
  ${done ? `<div class="notif" data-act="openShortlist"><div class="small mute">Landed · 7:00 am</div><b>Your shortlist is ready</b><div class="small">${ranked().length} ranked roles${stretchRoles().length ? ' and 1 stretch pick' : ''} are waiting. Tap to open.</div></div>` : ''}</div>`;
}
const scanRow = s => `<div class="scan"><span>${esc(s.label)}</span><b style="color:${s.ok ? 'var(--green)' : 'var(--red)'}">${s.ok ? '✓' : '✗'}</b></div>`;
function runOvernight() {
  let n = 0, shown = 0; const total = D.search.totalRoles, scan = D.search.scan;
  window._ov = setInterval(() => {
    const bar = $('#ovbar'); if (!bar) { clearInterval(window._ov); window._ov = null; return; }
    n = Math.min(total, n + Math.ceil(total / 40)); const pct = n / total;
    bar.style.width = pct * 100 + '%'; $('#ovn').textContent = n;
    const want = Math.floor(pct * scan.length); while (shown < want) { $('#ovlist').insertAdjacentHTML('beforeend', scanRow(scan[shown])); shown++; }
    if (n >= total) { clearInterval(window._ov); window._ov = null; finishOvernight(); }
  }, 200);
}
async function finishOvernight(direct) {
  if (S.view?.phase === 'waiting') return;
  const pending = window._match || fetchMatch(); window._match = null;
  go({ view: { name: 'overnight', phase: 'waiting' } });
  let m;
  try { m = await pending; }
  catch (err) {
    // No fake data: if the AI fails, show the error and Try again, never someone else's shortlist.
    S.ai = null; S.shortlist = null; S.matchError = err.message;
    log('ai_error_shown', { step: 'job_matching', error: err.message, failed_request_id: err.request_id || null });
    return go({ view: null, tab: 'recs' });
  }
  S.matchError = null; S.matchStale = false;
  if (m.mode === 'real' && m.role_source === 'web_search') {
    m.roles.forEach(r => { r.role_id = 'web_' + r.role_id.replace(/[^a-z0-9_-]/gi, '').toLowerCase(); });
    S.webRoles = m.roles.map(webRole);
  } else S.webRoles = [];
  S.ai = m.mode === 'real' ? { request_id: m.request_id, model: m.model, summary: m.candidate_summary, stage: m.candidate_stage, source: m.role_source, search_request_id: m.search_request_id, search_steps: m.search_steps, dropped_links: m.dropped_broken_links || 0, roles: Object.fromEntries(m.roles.filter(r => roleById(r.role_id)).map(r => [r.role_id, r])) } : null;
  if (S.ai) {
    // A role with strong chances is never hidden: it stays on the list with a note explaining the AI's doubt.
    const shown = Object.values(S.ai.roles).filter(r => r.relevant || r.chance_band === 'high').sort((a, b) => a.rank - b.rank);
    const kept = shown.filter(r => !r.relevant);
    if (kept.length) log('high_chance_kept', { roles: kept.map(r => ({ id: r.role_id, ai_reason: r.relevance_reason })) });
    S.shortlist = shown.map(r => r.role_id);
    // Top 4 are the ranked picks; the next one is the wild card (a reach worth trying). Needs at least 5 roles.
    const wild = shown[4] && S.webRoles.find(w => w.id === shown[4].role_id);
    if (wild) { wild.stretch = true; wild.stretchNote = 'Wild card: ' + (shown[4].why || shown[4].relevance_reason || 'a reach worth trying.'); }
  } else S.shortlist = D.roles.map(r => r.id); // simulated mode: the demo's sample shortlist
  log('shortlist_generated', { source: S.ai ? 'ai' : 'simulated', not_relevant: S.ai ? Object.values(S.ai.roles).filter(r => !r.relevant).map(r => ({ id: r.role_id, reason: r.relevance_reason })) : [],
    roles: ranked().map((r, i) => ({ id: r.id, rank: i + 1, eligibility: overall(r), band: band(r)[0], early: isEarly(r), requirements: r.requirements.map(q => ({ id: q.id, result: evalReq(r, q).s })) })),
    stretch: stretchRoles().map(r => r.id), filteredOut: filteredOut().map(r => r.id) });
  go(direct ? { view: null, tab: 'recs' } : { view: { name: 'overnight', phase: 'done' }, tab: 'recs' });
}

/* ----- Tailoring ----- */
function resolveSources(srcs) {
  return srcs.map(s => {
    if (s.fact) { const f = fact(s.fact); return f ? { label: s.label, text: f.text } : null; }
    if (s.journal) { const j = jFind(s.journal); return j ? { label: `Journal, ${fmtD(j.date)}`, text: j.text } : null; }
    return { label: s.label, text: s.text };
  }).filter(Boolean);
}
function buildLetter(role, v) {
  const cl = D.tailoring.cover_letter, ov = v > 0 ? cl.variants[(v - 1) % cl.variants.length] : {};
  return cl.base.map(l => { const sources = resolveSources(l.sources); if (!sources.length) return null; const t = fill(ov[l.id] || l.text, { company: role.company, role: role.title }); return { id: l.id, original: null, gen: t, text: t, state: 'pending', sources }; }).filter(Boolean);
}
/* Simulated tailoring (resume_tailoring "simulated" in config.json): canned example lines written for Priya. */
function ensureDocs(role) {
  if (S.docs[role.id]?.resume) return;
  const resume = D.tailoring.resume.map(l => { const sources = resolveSources(l.sources); if (!sources.length) return null; const t = fill(l.tailored, { company: role.company }); const same = l.original && t === l.original;
    return { id: l.id, section: l.section, original: l.original, gen: t, text: t, state: same ? 'accepted' : 'pending', auto: !!same, claim: l.newClaim || null, sources }; }).filter(Boolean);
  S.docs[role.id] = { status: 'ready', example: true, resume, letter: buildLetter(role, 0), variant: 0, tab: 'resume' };
  log('documents_generated', { role: role.id, resumeLines: resume.length, source: 'simulated' });
}
/* The job description as Landed has it, sent to the AI with the student's real evidence. */
const jdOf = role => ({ company: role.company, title: role.title, location: role.location, employmentType: role.employmentType, start: role.start, deadline: role.deadline, url: role.url,
  requirements: role.requirements.map(q => ({ text: q.text, ...(q.postingText ? { postingText: q.postingText } : {}) })) });
function evidenceSources(ids) {
  return ids.map(id => {
    const f = S.facts.find(x => x.id === id && x.status === 'confirmed'); if (f) return { label: `Resume: ${f.category}${f.edited ? ' (your edit)' : ''}`, text: f.text };
    const j = S.journal.find(x => x.id === id && x.confirmed); return j ? { label: `Journal, ${fmtD(j.date)}`, text: j.text } : null;
  }).filter(Boolean);
}
/* Approved lines -> the PDF template's sections (Education, Experience, Additional). Older/simulated drafts
   have headings like "Experience: Deloitte, Strategy Consultant"; those are split into organization + role. */
function pdfSections(lines) {
  const out = [], sec = name => { let s = out.find(x => x.section === name); if (!s) out.push(s = { section: name, items: [] }); return s; };
  lines.forEach(l => {
    const text = l.state === 'removed' ? '' : String(l.text || '').trim(); if (!text) return;
    if (l.kind) return sec(l.section).items.push({ kind: l.kind, text, location: l.location, dates: l.dates });
    const m = /^(Experience|Education)\s*:\s*([^,]+),?\s*(.*)$/.exec(l.section || '');
    if (m) { const s = sec(m[1]), key = m[2] + '|' + m[3];
      if (s._last !== key) { s._last = key; s.items.push({ kind: 'organization', text: m[2] }); if (m[3]) s.items.push({ kind: 'role', text: m[3] }); }
      return s.items.push({ kind: 'bullet', text }); }
    if (/^education$/i.test(l.section)) return sec('Education').items.push({ kind: 'bullet', text });
    sec('Additional').items.push({ kind: 'bullet', text: /^(skills|additional)$/i.test(l.section) ? text : `${l.section}: ${text}` });
  });
  return out.map(({ _last, ...s }) => s);
}
/* AI line -> the review screen's line. Unchanged lines are accepted automatically; everything else needs a decision. */
function aiLine(l) {
  const same = l.change !== 'removed' && l.original && l.tailored === l.original;
  return { id: l.id, section: l.section, kind: l.kind || 'bullet', location: l.location || '', dates: l.dates || '', original: l.original || null, gen: l.tailored, text: l.tailored, state: same ? 'accepted' : 'pending', auto: !!same,
    claim: l.unsupported_text || null, sources: evidenceSources(l.source_ids), why: l.why, confidence: l.confidence, change: l.change, guard: l.guard || null };
}
function hl(orig, text) {
  const set = new Set((orig || '').toLowerCase().split(/\s+/).map(w => w.replace(/\W/g, '')));
  return text.split(/\s+/).map(w => !orig || set.has(w.toLowerCase().replace(/\W/g, '')) ? esc(w) : `<mark>${esc(w)}</mark>`).join(' ');
}
function editStats(docs) {
  let ch = 0, base = 0;
  ['resume', 'letter'].forEach(k => docs[k].forEach(l => {
    base += l.gen.length;
    if (l.state === 'removed') ch += l.gen.length; else if (l.text !== l.gen) ch += lev(l.gen, l.text);
  }));
  return { editedChars: ch, totalChars: base, pct: base ? Math.round(ch / base * 100) : 0 };
}
const hasClaim = l => l.claim && !l.claimOk && l.text.includes(l.claim);
function hlClaim(l) {
  if (!hasClaim(l)) return hl(l.original, l.text);
  const i = l.text.indexOf(l.claim);
  const after = l.text.slice(i + l.claim.length);
  return hl(l.original, l.text.slice(0, i).trimEnd()) + ` <mark class="claim">${esc(l.claim)}</mark>` + (/^\s/.test(after) ? ' ' : '') + hl(l.original, after.trim());
}
function lineHtml(kind, l) {
  const key = kind + ':' + l.id, ed = S.editing === key, side = kind === 'resume', d = `data-doc="${kind}" data-lid="${l.id}"`;
  const meta = l.location || l.dates ? ` <span class="mute">· ${esc(l.location || l.dates)}</span>` : '';
  const styled = t => l.kind === 'organization' ? `<b>${t}</b>` : l.kind === 'role' ? `<i>${t}</i>` : t;
  if (l.auto && l.state === 'accepted' && !ed) return `<div class="line auto"><div class="row sp"><div class="small"><span class="badge b-gray">Unchanged</span> ${styled(esc(l.text))}${meta}</div>
    <button class="btn sm ghost" data-act="lineEdit" ${d}>Edit</button></div></div>`;
  const claim = hasClaim(l) && !ed, dropped = side && !l.text && l.state !== 'reverted';
  const txt = ed ? `<textarea data-bind="editText">${esc(S.editText)}</textarea>` : dropped ? '<div class="txt mute"><i>Landed suggests leaving this line out for this role. Accept to leave it out, or Revert to keep it.</i></div>' : `<div class="txt">${side ? styled(hlClaim(l)) + meta : esc(l.text)}</div>`;
  const aiNote = side && (l.why || l.confidence != null) && l.state === 'pending' ? `<div class="small" style="margin-top:4px">${l.confidence != null && l.confidence < 0.8 ? '<span class="badge b-check">Check this</span> ' : ''}${l.why ? `<span class="mute">Why: ${esc(l.why)}</span>` : ''}${l.confidence != null ? ` <span class="small mute">· AI confidence ${pct(l.confidence)}</span>` : ''}</div>` : '';
  const stateB = { pending: '', accepted: '<span class="badge b-eligible">Accepted</span>', edited: '<span class="badge b-blue">Edited by you</span>', reverted: '<span class="badge b-gray">Reverted to original</span>', removed: '<span class="badge b-gray">Removed</span>' }[l.state]
    + (l.claimFix ? ` <span class="badge b-gray">${l.claimFix}</span>` : '');
  const claimBox = claim ? `<div class="claimbox"><b>⚠ New claim: not in your resume or journal.</b> <span class="small">Landed added “${esc(l.claim)}”, but none of the sources below say this. Remove it, or confirm it's true and Landed will save it to your journal.</span>
    <div class="row" style="margin-top:6px"><button class="btn sm pri" data-act="claimRemove" ${d}>Remove claim</button><button class="btn sm" data-act="claimConfirm" ${d}>It's true, add to journal</button></div></div>` : '';
  const btns = ed ? `<button class="btn sm pri" data-act="lineSave" ${d}>Save</button><button class="btn sm" data-act="lineCancel">Cancel</button>`
    : ['reverted', 'removed'].includes(l.state) ? `<button class="btn sm" data-act="lineUndo" ${d}>Undo</button>`
    : `<button class="btn sm go" data-act="lineAccept" ${d} ${claim ? 'disabled title="Resolve the new claim first"' : ''}>Accept</button><button class="btn sm" data-act="lineEdit" ${d}>Edit</button><button class="btn sm" data-act="lineRevert" ${d}>Revert</button>`;
  return `<div class="line ${l.state === 'removed' ? 'removed' : ''} ${claim ? 'hasclaim' : ''}">${side ? `<div class="cols"><div><div class="cat">Original</div>${l.original ? esc(l.original) : '<span class="mute">(not on your resume)</span>'}</div><div><div class="cat">Tailored${l.text !== l.original ? ' · changed' : ''}</div>${txt}</div></div>` : txt}
  ${aiNote}<div class="row small" style="margin-top:6px">${l.sources.map((s, i) => `<span class="tag" data-act="src" data-key="${key}" data-i="${i}">Source: ${esc(s.label)}</span>`).join('')} ${stateB}</div>
  ${(S.srcOpen || {})[key] != null ? `<div class="srctext">${esc(l.sources[S.srcOpen[key]].text)}</div>` : ''}${claimBox}
  <div class="row" style="margin-top:6px">${btns}</div></div>`;
}
function vTailor(role) {
  const d = S.docs[role.id];
  if (!d) return `${back()}<div class="card"><h2>Tailor your resume for ${esc(role.title)}, ${esc(role.company)}</h2><button class="btn pri" data-act="retryTailor" data-id="${role.id}">Tailor my resume</button></div>`;
  if (d.status === 'loading') return `${back()}<div class="card" style="text-align:center"><h2>Tailoring your resume for ${esc(role.title)}, ${esc(role.company)}…</h2>
    <p class="mute">The AI is reading the job description and your resume, and using only your confirmed facts and journal entries. This takes about 20 to 60 seconds.</p><div class="spin"></div></div>`;
  if (d.status === 'error') return `${back()}<div class="card"><h2>Landed couldn't tailor your resume</h2><div class="bad">${esc(d.error)}</div>
    <p class="small mute">No draft is shown, so you never see lines that aren't based on your own information.</p><button class="btn pri" data-act="retryTailor" data-id="${role.id}">Try again</button></div>`;
  const tab = d.tab;
  let h = '';
  if (tab === 'resume') { let sec = ''; d.resume.forEach(l => { if (l.section !== sec) { h += `<h3 style="margin-top:12px">${esc(l.section)}</h3>`; sec = l.section; } h += lineHtml('resume', l); });
    if (!d.example) h += `<div class="row" style="margin-top:12px"><button class="btn" data-act="retryTailor" data-id="${role.id}" data-again="1">↻ Tailor again</button><span class="small mute">Starts a new draft; your review of this one is discarded.</span></div>`; }
  else h = d.letter.map(l => lineHtml('letter', l)).join('') + `<div class="row" style="margin-top:12px"><button class="btn" data-act="regen">↻ Regenerate cover letter</button><span class="small mute">Draft ${d.variant + 1}</span></div>`;
  const resumePend = d.resume.filter(l => l.state === 'pending').length, letterPend = d.letter.filter(l => l.state === 'pending').length;
  const claims = d.resume.filter(hasClaim).length, auto = d.resume.filter(l => l.auto).length;
  const status = resumePend ? `<span class="badge b-input">${resumePend} resume change${resumePend > 1 ? 's' : ''} to review</span>${claims ? ` <span class="badge b-not">${claims} new claim${claims > 1 ? 's' : ''}</span>` : ''}` : '<span class="badge b-eligible">Resume reviewed</span>';
  const aiInfo = d.ai ? `<div class="ai-box small"><span class="badge b-blue">AI tailored your resume</span> ${esc(d.ai.model)} for this role. ${esc(d.ai.summary)}
    ${d.ai.not_addressed?.length ? `<div style="margin-top:6px"><b>What this role asks for that your real experience doesn't show</b> (Landed did not add these):<ul>${d.ai.not_addressed.map(x => `<li>${esc(x)}</li>`).join('')}</ul></div>` : ''}</div>` : '';
  const example = d.example || tab === 'letter' ? `<div class="notice small"><b>Example draft${tab === 'letter' ? ': cover letter' : 's'}.</b> ${tab === 'letter' ? 'Cover letters aren\'t connected to the AI yet: these' : 'Resume tailoring is switched to simulated, so these'} lines are canned examples written for the demo student (Priya Shah), not generated from your profile. Check every line before using any of it.</div>` : '';
  return `${back()}<div class="card"><div class="row sp"><h2>Tailored documents for ${esc(role.title)}, ${esc(role.company)}</h2><div>${status}</div></div>
  ${aiInfo}${example}<div class="small mute">Landed used only your confirmed resume facts and journal entries. Only lines Landed changed need your review; ${auto} unchanged line${auto === 1 ? ' was' : 's were'} accepted automatically. Click a Source tag to see the exact source.</div>
  <div class="row" style="margin:12px 0"><button class="tab ${tab === 'resume' ? 'on' : ''}" data-act="docTab" data-id="resume">Resume${resumePend ? ` (${resumePend} to review)` : ' ✓'}</button><button class="tab ${tab === 'letter' ? 'on' : ''}" data-act="docTab" data-id="letter">Cover letter (example, optional)${letterPend ? ` · ${letterPend} lines` : ' ✓'}</button></div>${h}
  <div class="row" style="margin-top:16px"><button class="btn" data-act="downloadPdf" ${resumePend ? 'disabled' : ''}>⬇ Download tailored resume (PDF)</button><button class="btn pri" data-act="saveDocs" ${resumePend ? 'disabled' : ''}>Save and continue to application form</button>
  <span class="small mute">${resumePend ? `Review the ${resumePend} remaining resume change${resumePend > 1 ? 's' : ''} to unlock the PDF and continue.` : letterPend ? 'The example cover letter is optional: its unreviewed lines won\'t be used.' : ''}</span></div></div>`;
}

/* ----- Form ----- */
const titleCase = s => s === s.toUpperCase() ? s.toLowerCase().replace(/(^|[\s'-])\p{L}/gu, c => c.toUpperCase()) : s;
/* The application form, filled from the student's OWN information. Each value says where it came from;
   anything Landed can't know is left empty and flagged, never guessed. */
function studentForm(role) {
  const P = S.profile, det = P.details || {}, name = titleCase(String(P.name || '').trim()), parts = name.split(/\s+/).filter(Boolean);
  const edu = fact('edu1')?.text || '', exps = S.facts.filter(f => /^exp\d+$/.test(f.id) && f.status === 'confirmed');
  const job = /^(.+),\s*([^,(]+?)\s*\(([^)]*)\)/.exec(exps[0]?.text || '') || [];
  const fullTime = exps.filter(f => !/intern/i.test(f.text)).map(f => +((/(\d+)\s*years?/i.exec(f.text) || [])[1] || 0));
  const auth = fact('auth')?.text || P.workAuth || '';
  const sponsor = /citizen|permanent resident|green card|no sponsorship|not require/i.test(auth) ? 'No' : /requires? sponsorship|needs? sponsorship|h-?1b/i.test(auth) ? 'Yes' : '';
  const d = S.docs[role.id], file = kind => `${name || 'Resume'}_${kind}_${role.company}`.replace(/[^\w-]+/g, '_') + '.pdf';
  const letterDone = d?.letter?.length && !d.letter.some(l => l.state === 'pending');
  const RES = 'from your resume', FACT = 'from your confirmed facts';
  const v = {
    first: [parts.slice(0, -1).join(' ') || parts[0] || '', RES], last: [parts.length > 1 ? parts[parts.length - 1] : '', RES],
    email: [det.email, RES], phone: [det.phone, RES], city: [det.city, RES], linkedin: [det.linkedin, RES],
    school: [det.school || edu.split(',')[0], det.school ? RES : FACT], degree: [det.degree || (edu.split(',')[1] || '').trim(), det.degree ? RES : FACT],
    grad: [fact('grad')?.text || P.gradDate, FACT], gpa: [fact('gpa')?.text, FACT], auth: [auth, FACT],
    sponsor: [sponsor, 'based on your work authorization'],
    employer: [job[2], FACT], title: [job[1], FACT], years: [fullTime.length ? String(fullTime.reduce((a, b) => a + b, 0)) : '', 'full-time roles in your confirmed facts'],
    resume: [d?.resume ? file('Resume') : '', 'your tailored resume'], cover: [letterDone ? file('CoverLetter') : 'Not attached', letterDone ? 'the example cover letter' : 'cover letter not reviewed'],
    loc: [role.location, 'from this role'],
  };
  const notes = { sponsor: auth && !sponsor ? `Landed can't tell from "${auth}" whether you'll need sponsorship, so it won't guess.` : '' };
  return { v, notes };
}
function ensureForm(role) {
  if (S.forms[role.id]) return;
  const slug = role.company.replace(/\W+/g, ''), values = {}, flagged = [], src = {}, own = getResume().kind === 'pdf' ? studentForm(role) : null;
  D.form.fields.forEach(f => {
    let v;
    if (f.flagged) v = '';
    else if (own) { const [val, from] = own.v[f.id] || ['', '']; v = String(val ?? '').trim(); if (v) src[f.id] = from; }
    else v = f.fact ? (fact(f.fact)?.text ?? '') : fill(f.value, { slug, location: role.location }); // the example student (Priya)
    values[f.id] = v; if (!v) flagged.push(f.id);
  });
  S.forms[role.id] = { values, orig: { ...values }, flagged, src, notes: own?.notes || {}, total: D.form.fields.length, filled: D.form.fields.length - flagged.length };
  log('form_prefilled', { step: 'application_form', role: role.id, for: own ? 'student' : 'example', filled: Object.keys(src).length || D.form.fields.length - flagged.length, flagged });
}
function vForm(role) {
  ensureForm(role); const F = S.forms[role.id];
  const fields = D.form.fields.map(f => {
    const v = F.values[f.id], need = F.flagged.includes(f.id) && !v;
    const bind = `data-bind="forms.${role.id}.values.${f.id}"`;
    const input = f.input === 'select' ? `<select ${bind}><option value="">Select…</option>${f.options.map(o => `<option ${v === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}</select>`
      : f.input === 'date' ? `<input type="date" ${bind} value="${esc(v)}">` : `<input type="text" ${bind} value="${esc(v)}">`;
    const from = !F.flagged.includes(f.id) && F.src?.[f.id] ? ` <span class="small mute">${v === F.orig[f.id] ? esc(F.src[f.id]) : 'edited by you'}</span>` : '';
    return `<div class="${need ? 'flag' : ''}"><label style="margin-top:0">${esc(f.label)} ${need ? '<span class="badge b-input">Needs your input</span>' : F.flagged.includes(f.id) ? '<span class="badge b-blue">Completed by you</span>' : ''}${from}</label>${input}${need && F.notes?.[f.id] ? `<div class="small mute" style="margin-top:4px">${esc(F.notes[f.id])}</div>` : ''}</div>`;
  }).join('');
  return `${back()}<div class="card"><div class="row sp"><h2>${esc(role.company)} application form</h2><span class="badge b-gray">${F.filled} of ${F.total} fields filled by Landed</span></div>
  <p class="mute small">Landed flags fields it's unsure about instead of guessing. Nothing is sent until you click Approve &amp; Submit.</p><div class="grid2">${fields}</div>
  <div class="row" style="margin-top:16px"><button class="btn go" data-act="submitApp" data-id="${role.id}">Approve &amp; Submit</button><button class="btn" data-act="cancelApp" data-id="${role.id}">Cancel</button></div></div>`;
}
function vSubmitted(role) {
  return `<div class="card" style="text-align:center"><h2>✅ Application submitted to ${esc(role.company)}</h2><p class="mute">It's been added to your tracker.</p>
  <div class="row" style="justify-content:center"><button class="btn pri" data-act="tab" data-id="tracker">View tracker</button><button class="btn" data-act="home">Back to shortlist</button></div></div>`;
}

/* ----- Tracker ----- */
const VERIFY = {
  replied: ['b-eligible', '✓ Verified', 'Verified: the employer replied about this role, so the application was received.'],
  verified: ['b-eligible', '✓ Verified', 'Verified: we found the confirmation email from the employer in your inbox, so this application was received.'],
  pending: ['b-input', '… In progress', 'In progress: email is connected and we are still waiting for the employer\'s confirmation message. This can take a few minutes to a day.'],
  notfound: ['b-not', '✕ Not verified', 'Not verified: we checked your inbox and found no confirmation. The application may not have gone through (site down, integration error). Check the employer\'s portal or resubmit.'],
  unverified: ['b-gray', '✕ Not verified', 'Not verified: email is not connected, so we cannot check for a confirmation. Connect email to verify.']
};
/* An employer reply (interview, rejection, offer) proves the application was received. */
const vstate = a => ['Interview', 'Rejected', 'Offer'].includes(a.status) ? 'replied' : a.verification && a.verification !== 'unverified' ? a.verification : (S.emailConnected ? 'pending' : 'unverified');
function verifyCell(a) {
  const [c, label, tip] = VERIFY[vstate(a)];
  return `<span class="badge ${c}">${label}</span> <span class="info" tabindex="0" role="img" aria-label="${esc(tip)}" data-tip="${esc(tip)}">i</span>`;
}

function vTracker() {
  const due = S.twoWeeks ? S.apps.filter(a => a.status === 'Submitted') : [];
  const prompts = due.map(a => `<div class="notice"><b>Did you hear back from ${esc(a.company)}?</b> It's been two weeks.
    <div class="row" style="margin-top:6px"><button class="btn sm" data-act="mark" data-id="${a.id}" data-v="Interview" data-via="prompt">Yes, interview</button><button class="btn sm" data-act="mark" data-id="${a.id}" data-v="Rejected" data-via="prompt">Rejected</button><button class="btn sm" data-act="mark" data-id="${a.id}" data-v="No reply" data-via="prompt">No reply</button></div></div>`).join('');
  const ask = S.askInterview ? `<div class="card"><h3>When is your ${esc(S.apps.find(a => a.id === S.askInterview).company)} interview?</h3><input type="datetime-local" data-bind="interviewDT" value="${esc(S.interviewDT || '2026-12-03T14:00')}" style="max-width:260px">
    <div class="row" style="margin-top:8px"><button class="btn pri" data-act="saveInterview">Save and create interview prep</button><button class="btn" data-act="cancelInterview">Cancel</button></div></div>` : '';
  const cls = { Submitted: 'b-blue', Interview: 'b-input', Rejected: 'b-not', 'No reply': 'b-gray', Offer: 'b-eligible' };
  return `<div class="row sp"><h2>Applications</h2>${S.emailConnected ? '<span class="badge b-eligible">Email connected (simulated)</span>' : '<button class="btn" data-act="connectEmail">Connect email</button>'}</div>
  <p class="small mute">${S.emailConnected ? 'Landed will detect replies automatically. You can still mark outcomes yourself.' : 'Optional: connect email so Landed can detect outcomes automatically.'}</p>${prompts}${ask}
  <div class="card">${S.apps.length ? `<table><tr><th>Company</th><th>Role</th><th>Submitted</th><th>Verified</th><th>Status</th><th>Update</th></tr>${S.apps.map(a => `<tr><td><b>${esc(a.company)}</b></td><td>${esc(a.title)}${roleById(a.roleId)?.stretch ? ' <span class="badge b-stretch">★ Stretch</span>' : ''}</td><td>${fmtLong(a.submittedAt)}</td><td>${verifyCell(a)}</td>
  <td><span class="badge ${cls[a.status]}">${a.status}</span>${a.status === 'Offer' && S.offer?.decision === 'accepted' ? ' <span class="badge b-eligible">Accepted</span>' : ''}</td>
  <td>${a.status === 'Interview' ? `<button class="btn sm" data-act="openPrep">Interview prep</button> ` : ''}${a.status === 'Offer' ? `<button class="btn sm" data-act="openOffer">View offer</button> ` : ''}
  <select data-change="mark" data-id="${a.id}" style="width:auto"><option value="">Mark outcome…</option>${['Interview', 'Offer', 'Rejected', 'No reply'].map(o => `<option>${o}</option>`).join('')}</select></td></tr>`).join('')}</table>` : '<p class="mute">No applications yet. Prepare and approve one from your shortlist.</p>'}</div>`;
}

/* ----- Interview prep ----- */
function storyFor(q) {
  for (const s of q.stories) {
    if (s.journal) { const j = jFind(s.journal); if (j) return { label: s.label, detail: j.text, source: `Journal, ${fmtD(j.date)}` }; }
    else if (!s.fact || fact(s.fact)) return s;
  }
  return null;
}
function vPrep() {
  const iv = S.interview, app = S.apps.find(a => a.id === iv.appId), I = D.interview;
  const qs = I.questions.map((q, i) => {
    const st = storyFor(q), open = S.practice === i, fb = S.practiceFb[i];
    return `<div class="line"><b>${esc(q.q)}</b><div class="small" style="margin:3px 0">${st ? `💡 Suggested story: <b>${esc(st.label)}</b> <span class="tag">Source: ${esc(st.source)}</span><div class="mute">${esc(st.detail)}</div>` : '<span class="mute">No matching story yet. Add one to your career journal.</span>'}</div>
    ${open ? `<textarea data-bind="practiceText" placeholder="Type your answer…">${esc(S.practiceText)}</textarea><div class="row" style="margin-top:6px"><button class="btn sm pri" data-act="getPractice" data-i="${i}">Get feedback</button><button class="btn sm" data-act="closePractice">Close</button></div>`
      : `<button class="btn sm pri" data-act="practice" data-i="${i}">Practice answer</button>`}
    ${fb ? `<div class="good small"><b>Feedback:</b> ${esc(fb.text)}<div class="row" style="margin-top:4px">${fb.rating ? `<span class="mute">You rated this: ${fb.rating}</span>` : `<button class="btn sm" data-act="rateFb" data-i="${i}" data-v="Helpful">Helpful</button><button class="btn sm" data-act="rateFb" data-i="${i}" data-v="Not helpful">Not helpful</button>`}</div></div>` : ''}</div>`;
  }).join('');
  const r = iv.reflection;
  const reflect = iv.stage === 'before' ? `<div class="card flat"><b>After the interview</b><p class="small mute">Once your interview is over, come back and reflect.</p><button class="btn" data-act="interviewDone">Simulate: interview finished</button></div>`
    : `<div class="card"><h3>My reflection</h3>${r ? `<div class="line">${esc(r.text)}<div class="small mute">Felt: ${r.rating}/5</div></div><div class="good"><b>Feedback (saved for your next interview):</b> ${esc(r.feedback)}
      <div class="row" style="margin-top:6px">${r.fbRating ? `<span class="mute">You rated this: ${r.fbRating}</span>` : `<button class="btn sm" data-act="rateRefl" data-v="Helpful">Helpful</button><button class="btn sm" data-act="rateRefl" data-v="Not helpful">Not helpful</button>`}</div></div>
      <p class="small mute">When you hear back, mark the outcome in the Applications tab.</p><button class="btn" data-act="tab" data-id="tracker">Go to Applications</button>`
      : `<p class="mute">How did it go? What would you do differently?</p><textarea data-bind="reflectText" placeholder="e.g. I think the case part went well, but I rambled on the metrics question and didn't give a clear number.">${esc(S.reflectText)}</textarea>
      <label>How did the interview feel?</label><div class="stars row">${[1, 2, 3, 4, 5].map(n => `<button class="${S.rating >= n ? 'on' : ''}" data-act="rate" data-v="${n}">${n}</button>`).join('')}</div>
      <div style="margin-top:10px"><button class="btn pri" data-act="submitReflection">Get feedback</button></div>`}</div>`;
  return `<p><button class="btn sm ghost" data-act="tab" data-id="tracker">← Back to Applications</button></p><div class="card"><h2>Interview prep</h2><div class="mute" style="margin-bottom:8px">${esc(app.company)}, ${fmtTime(iv.dt)}</div>
  <h3>Likely questions</h3>${qs}</div>${reflect}`;
}

/* ----- Offer ----- */
function vOffer() {
  const app = S.apps.find(a => a.id === S.offer.appId), role = roleById(app.roleId), acc = S.offer.decision === 'accepted';
  return `<div class="offer"><h2>🎉 ${acc ? 'Offer accepted' : 'Offer received'}</h2><div class="oc"><b>${esc(role.company)}</b><div class="mute small">Offer received</div><hr style="border:0;border-top:1px dashed var(--line)">
  <div><b>${esc(role.shortTitle)}</b></div><div>${esc(role.offerTerms)}, ${esc(role.location)}</div></div>
  ${acc ? `<h3>${esc(D.messages.congrats)}</h3><button class="btn" data-act="tab" data-id="recs">See Job recs</button>`
    : `<div class="row" style="justify-content:center"><button class="btn go" data-act="acceptOffer">Accept offer</button><button class="btn" data-act="stillDeciding">Still deciding</button><button class="btn ghost" data-act="pauseSearch">Pause search</button></div>
    ${S.offer.decision === 'pending' ? '<p class="small mute">Marked as pending. Your shortlists keep running while you decide.</p>' : ''}`}</div>`;
}

/* ----- Career journal ----- */
const TYPES = { project: 'Project', win: 'Win', club: 'Club role', skill: 'Skill', goal: 'Career goal' };
function vJournal() {
  const e = [...S.journal].sort((a, b) => b.date.localeCompare(a.date)), dr = S.draft;
  return `${S.journalPrompt ? '<div class="notice"><b>Add anything your resume doesn\'t show.</b> Projects, wins, club roles, skills, and goals. Confirm each entry so Landed can use it.</div>' : ''}
  <div class="card"><h2>Career journal</h2>
  <div class="grid2"><div><label>Date</label><input type="date" data-bind="draft.date" value="${esc(dr.date)}"></div><div><label>Type</label><select data-bind="draft.type">${Object.entries(TYPES).map(([k, v]) => `<option value="${k}" ${dr.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></div></div>
  <label>Entry</label><textarea data-bind="draft.text" placeholder="What did you do or what do you want?">${esc(dr.text)}</textarea>
  <div class="row" style="margin-top:8px"><button class="btn pri" data-act="addEntry">+ Add entry</button><span class="small mute">Quick examples:</span>
  ${D.journal_examples.map((x, i) => `<button class="btn sm ghost" data-act="example" data-i="${i}">${fmtD(x.date)}</button>`).join('')}</div></div>
  <div class="timeline">${e.length ? e.map(x => `<div class="entry ${x.confirmed ? '' : 'unconf'}"><b>${fmtD(x.date)}</b> <span class="cat">${TYPES[x.type]}</span> ${x.confirmed ? '<span class="badge b-eligible">Confirmed true</span>' : '<span class="badge b-gray">Unconfirmed, not used yet</span>'}
    ${S.editJournal === x.id ? `<textarea data-bind="editText">${esc(S.editText)}</textarea><div class="row"><button class="btn sm pri" data-act="saveEntry" data-id="${x.id}">Save</button><button class="btn sm" data-act="cancelEntry">Cancel</button></div>`
    : `<div>${esc(x.text)}</div><div class="row" style="margin-top:4px">${x.confirmed ? '' : `<button class="btn sm go" data-act="confirmEntry" data-id="${x.id}">Confirm as true</button>`}<button class="btn sm" data-act="editEntry" data-id="${x.id}">Edit</button><button class="btn sm" data-act="deleteEntry" data-id="${x.id}">Delete</button></div>`}</div>`).join('') : '<p class="mute">No entries yet.</p>'}</div>`;
}

/* ----- Settings ----- */
function vSettings() {
  const p = { ...S.profile, ...(S.prefDraft || {}) };
  const inp = (k, label, ph) => `<div><label>${label}</label><input type="text" data-bind="prefDraft.${k}" value="${esc(p[k] ?? '')}" placeholder="${ph}"></div>`;
  return `<h2>Settings</h2><div class="card"><h3>Preferences</h3><p class="small mute">Change anything, save, then update your matches. Blank industries or locations mean any.</p>
  <label>Full-time or part-time student</label>${studySelect('prefDraft.studyMode')}
  <div class="grid2">${inp('program', 'Program', 'e.g. MBA')}${inp('gradDate', 'Graduation date', 'e.g. June 2028')}${inp('workAuth', 'Work authorization', 'e.g. US citizen')}${inp('targetRoles', 'Target roles', 'e.g. Product Management')}
  ${inp('industries', 'Industries <span class="small mute">(optional)</span>', 'blank = any')}${inp('locations', 'Locations <span class="small mute">(optional)</span>', 'blank = any')}</div>
  <div class="row" style="margin-top:10px"><button class="btn pri" data-act="savePrefs">Save preferences</button>${S.shortlist || S.matchError ? `<button class="btn ${S.matchStale ? 'go' : ''}" data-act="updateMatches">Update my matches</button>` : ''}
  ${S.matchStale ? '<span class="small"><b>Your matches are from before this change.</b></span>' : ''}</div>
  ${S.goalNote ? `<div class="small" style="margin-top:6px">Updated from your journal goal: <i>${esc(S.goalNote)}</i></div>` : ''}
  <div class="small" style="margin-top:6px">Search: <b>${S.paused ? 'Paused' : 'Active'}</b> ${S.paused ? '<button class="btn sm" data-act="resumeSearch">Resume search</button>' : ''}</div></div>
  <div class="card"><h3>Activity log (data Landed captures)</h3><div class="row"><button class="btn sm" data-act="download">Download as JSON</button><span class="small mute">${S.log.length} events</span></div>
  <div style="max-height:260px;overflow:auto;margin-top:8px">${[...S.log].reverse().slice(0, 80).map(l => `<div class="small" style="border-top:1px dashed var(--line);padding:3px 0"><b>${esc(l.type)}</b> <span class="mute">${esc(l.t.slice(11, 19))}</span> ${esc(JSON.stringify(Object.fromEntries(Object.entries(l).filter(([k]) => k !== 't' && k !== 'type')))).slice(0, 220)}</div>`).join('') || '<span class="mute small">Nothing yet.</span>'}</div></div>`;
}

/* ---------- actions ---------- */
const A = {
  signin() { log('sign_in'); go({ screen: 'onboarding' }); },
  // Fill with example works as before: Priya's preferences, and the sample resume in backend/sample_resume.txt.
  fillExample() { setResume(null); Object.assign(S, { prefill: null, prefillStatus: null, prefillError: null, fileError: null }); S.profile = { studyMode: 'full-time', program: 'MBA, Chicago Booth', ...D.sample_profile.prefs, resumeName: 'Priya_Shah_Resume.pdf' }; upd(); },
  // 1. Upload fills in the form. 2. Bad files are stopped first (here for type and size, on the server for everything else).
  uploadResume(f) {
    const reject = (msg, code) => { setResume(null); S.profile.resumeName = ''; S.fileError = msg; S.prefill = null; S.prefillStatus = null; log('resume_rejected', { file: f.name, size_kb: Math.round(f.size / 1024), code, checked_by: 'browser' }); upd(); };
    if (!/\.pdf$/i.test(f.name) && f.type !== 'application/pdf') return reject('That file isn\'t a PDF. Please export your resume as a PDF and upload that.', 'not_pdf');
    if (f.size > MAX_MB * 1048576) return reject(`This file is ${(f.size / 1048576).toFixed(1)} MB. Please upload a resume PDF under ${MAX_MB} MB.`, 'too_large');
    if (!f.size) return reject('This file is empty. Please upload your resume as a PDF.', 'empty_file');
    const rd = new FileReader();
    rd.onload = () => { setResume({ kind: 'pdf', name: f.name, data: String(rd.result).split(',')[1] }); S.profile.resumeName = f.name; A.retryPrefill(); };
    rd.readAsDataURL(f);
  },
  retryPrefill() {
    const resume = getResume(); if (resume.kind !== 'pdf') return;
    Object.assign(S, { fileError: null, prefill: null, prefillError: null, prefillStatus: 'reading' }); upd();
    postAI('/api/read-profile', { resume }).then(m => {
      if (m.mode !== 'real') { S.prefillStatus = 'off'; return upd(); }
      S.prefill = { request_id: m.request_id, model: m.model, fields: m.fields };
      Object.entries(m.fields).forEach(([k, a]) => { S.profile[k] = a.value; }); // a fresh resume replaces what an earlier one filled in
      if (m.candidate_name) S.profile.name = m.candidate_name;
      S.profile.details = m.details || null; // email, phone, city, LinkedIn, school, degree: used for application forms
      S.prefillStatus = 'done'; upd();
    }).catch(err => {
      if (FILE_CODES.includes(err.code)) { setResume(null); S.profile.resumeName = ''; S.fileError = err.message; S.prefillStatus = null; log('resume_rejected', { code: err.code, checked_by: err.code === 'not_resume' ? 'ai' : 'server', request_id: err.request_id }); }
      else { S.prefillStatus = 'error'; S.prefillError = err.message; log('ai_error_shown', { step: 'profile_prefill', error: err.message, failed_request_id: err.request_id || null }); }
      upd();
    });
  },
  submitProfile() {
    const p = S.profile;
    if (S.prefillStatus === 'reading') return toast('Landed is still reading your resume. One moment.');
    if (!p.resumeName) return toast(S.fileError ? 'Please upload a different file first.' : 'Please upload your resume (PDF).');
    const missing = [['studyMode', 'Full-time or part-time student'], ['program', 'Program'], ['gradDate', 'Graduation date'], ['workAuth', 'Work authorization'], ['targetRoles', 'Target roles']].filter(([k]) => !String(p[k] ?? '').trim()).map(([, l]) => l);
    if (missing.length) return toast(`Please fill in: ${missing.join(', ')}. Industries and locations are optional.`);
    // How accurate was the form filling? Every field: what the AI said, where from, and what the student kept.
    if (S.prefill) log('prefill_review', { fields: Object.fromEntries(Object.entries(S.prefill.fields).map(([k, a]) => [k, { ai_value: a.value, ai_source: a.source, final_value: String(p[k] ?? '').trim(), changed: a.value !== String(p[k] ?? '').trim() }])) });
    log('profile_submitted', { ...p }); A.runParse();
  },
  backToSetup() { S.parseError = null; go({ screen: 'onboarding' }); },
  runParse() {
    const p = S.profile, resume = getResume(); S.screen = 'parsing'; S.parseError = null; save(); render();
    const simulated = () => D.parsed_resume_facts.map(f => ({ ...f, status: 'pending', text: f.id === 'grad' ? p.gradDate : f.id === 'auth' ? p.workAuth : f.text }));
    const profileForm = { program: p.program, targetRoles: p.targetRoles, industries: p.industries, locations: p.locations, gradDate: p.gradDate, workAuth: p.workAuth };
    const started = Date.now();
    postAI('/api/parse-resume', { resume, profileForm }).then(m => {
      if (m.mode === 'real') {
        S.parse = { request_id: m.request_id, model: m.model }; S.parseError = null;
        S.facts = m.facts.map(f => ({ ...f, status: 'pending' }));
        if (m.candidate_name) S.profile.name = m.candidate_name;
        S.gradConflict = gradConflict();
        go({ screen: 'verify' });
      } else if (resume.kind !== 'pdf') setTimeout(() => { S.parse = null; S.facts = simulated(); S.gradConflict = null; go({ screen: 'verify' }); }, Math.max(0, 1600 - (Date.now() - started)));
      // No fake data: with resume reading switched off, a real student's file can't be read, so don't show Priya's facts as theirs.
      else { S.parseError = 'Resume reading is switched off (simulated mode in config.json), so Landed can\'t read your file. Switch it to "real", or use "Fill with example (Priya Shah)".'; render(); }
    }).catch(err => {
      if (FILE_CODES.includes(err.code)) { setResume(null); S.profile.resumeName = ''; S.fileError = err.message; S.parseError = null; log('resume_rejected', { code: err.code, checked_by: err.code === 'not_resume' ? 'ai' : 'server', request_id: err.request_id }); return go({ screen: 'onboarding' }); }
      S.parseError = err.message; log('ai_error_shown', { step: 'resume_parsing', error: err.message, failed_request_id: err.request_id || null }); render();
    });
  },
  confirmFact(d) {
    const f = S.facts.find(x => x.id === d.id);
    if (f.id === 'grad' && S.gradConflict) return toast('First choose which graduation date is right (above).');
    f.status = 'confirmed'; log('fact_confirmed', { id: d.id, text: f.text, ai_confidence: f.confidence ?? null, flagged_check_this: lowConf(f) }); upd();
  },
  editFact(d) { S.editFact = d.id; S.editText = S.facts.find(x => x.id === d.id).text; upd(); },
  saveFact(d) {
    const f = S.facts.find(x => x.id === d.id), to = S.editText.trim(); if (!to) { toast('A fact cannot be empty.'); return false; }
    log('fact_edited', { id: d.id, from: f.text, to, ai_original: f.original ?? f.text, ai_confidence: f.confidence ?? null });
    if (f.original === undefined) f.original = f.text;
    f.text = to; f.edited = f.text !== f.original; f.status = 'confirmed'; S.editFact = null;
    if (f.id === 'grad' && S.gradConflict) { log('grad_conflict_resolved', { resume_said: S.gradConflict.resume, form_said: S.gradConflict.form, chosen: 'edited', value: to }); S.profile.gradDate = to; S.gradConflict = null; }
    upd(); return true;
  },
  cancelFact() { S.editFact = null; upd(); },
  deleteFact(d) { S.facts.find(x => x.id === d.id).status = 'deleted'; log('fact_deleted', { id: d.id, text: S.facts.find(x => x.id === d.id).text }); upd(); },
  undoFact(d) { S.facts.find(x => x.id === d.id).status = 'pending'; log('fact_undo', { id: d.id }); upd(); },
  // 3. If the resume and the form disagree on graduation date, ask instead of guessing.
  resolveGrad(d) {
    const c = S.gradConflict, f = S.facts.find(x => x.id === 'grad'), value = d.v === 'resume' ? c.resume : c.form;
    if (d.v === 'form') { f.original ??= f.text; f.edited = true; }
    f.text = value; f.status = 'confirmed'; S.profile.gradDate = value; S.gradConflict = null;
    log('grad_conflict_resolved', { resume_said: c.resume, form_said: c.form, chosen: d.v, value }); upd();
  },
  // 4. Confirm all keeps an edit in progress, and leaves "Check this" facts for one-by-one review.
  confirmAll() {
    if (S.editFact && !A.saveFact({ id: S.editFact })) return;
    const left = S.facts.filter(needsCheck), done = [];
    S.facts.forEach(f => { if (f.status === 'pending' && !needsCheck(f)) { f.status = 'confirmed'; done.push(f.id); } });
    log('facts_confirmed_all', { ids: done, left_for_review: left.map(f => f.id) });
    if (left.length) toast(`${left.length} fact${left.length > 1 ? 's' : ''} marked "Check this" still need${left.length > 1 ? '' : 's'} you to confirm ${left.length > 1 ? 'them' : 'it'} one by one.`);
    upd();
  },
  finishVerify() {
    if (S.editFact && !A.saveFact({ id: S.editFact })) return;
    if (S.gradConflict) return toast('First choose which graduation date is right.');
    if (S.facts.some(f => f.status === 'pending')) return toast('Some facts are still pending.');
    log('profile_verified', { facts: S.facts.filter(f => f.status === 'confirmed').length, edited: S.facts.filter(f => f.edited).map(f => f.id), deleted: S.facts.filter(f => f.status === 'deleted').map(f => f.id) });
    go({ screen: 'app', tab: 'journal', view: null, journalPrompt: true });
  },

  tab(d) { go({ tab: d.id, view: null }); },
  home() { go({ tab: 'recs', view: null }); },

  /* journal */
  example(d) { S.draft = { ...D.journal_examples[+d.i] }; upd(); },
  addEntry() {
    const dr = S.draft; if (!dr.text.trim() || !dr.date) return toast('Add a date and some text.');
    S.journal.push({ id: 'j' + Date.now(), date: dr.date, type: dr.type, text: dr.text.trim(), confirmed: false });
    log('journal_added', { type: dr.type, date: dr.date }); S.draft = { date: dr.date, type: 'project', text: '' }; S.journalPrompt = false; toast('Entry added. Confirm it as true so Landed can use it.'); upd();
  },
  confirmEntry(d) {
    const j = S.journal.find(x => x.id === d.id); j.confirmed = true; log('journal_confirmed', { id: d.id });
    if (j.type === 'goal') { S.goalNote = j.text; toast('Goal saved. Your job preferences and rankings are updated.'); } else toast('Confirmed. Landed can now use this fact.');
    upd();
  },
  editEntry(d) { S.editJournal = d.id; S.editText = S.journal.find(x => x.id === d.id).text; upd(); },
  saveEntry(d) { const j = S.journal.find(x => x.id === d.id); j.text = S.editText.trim(); j.confirmed = false; S.editJournal = null; log('journal_edited', { id: d.id }); toast('Saved. Please confirm the edited entry is true.'); upd(); },
  cancelEntry() { S.editJournal = null; upd(); },
  deleteEntry(d) { S.journal = S.journal.filter(x => x.id !== d.id); log('journal_deleted', { id: d.id }); upd(); },

  /* search */
  startOvernight() {
    if (S.paused) return toast('Your search is paused.'); if (S.shortlist) return A.home();
    window._match = fetchMatch(); window._match.catch(() => {}); // start the AI call while the animation plays
    go({ tab: 'recs', view: { name: 'overnight', phase: 'run' } });
  },
  skipOvernight() { if (window._ov) { clearInterval(window._ov); window._ov = null; } finishOvernight(); },
  openShortlist() { log('shortlist_opened'); go({ view: null, tab: 'recs' }); },
  findNow() {
    // With the live AI search on, search again for real. The canned "new role" below is only for the simulated demo.
    if (S.ai) { log('on_demand_search', { found: 'rerun_live_search' }); Object.assign(S, { shortlist: null, ai: null, webRoles: [], matchError: null, matchStale: false }); return A.startOvernight(); }
    S.searching = true; upd();
    setTimeout(() => {
      S.searching = false;
      if (!S.newRolesFound) { S.newRolesFound = true; S.shortlist.push(...D.new_roles.map(r => r.id)); log('on_demand_search', { found: D.new_roles.map(r => r.id) }); toast(`Found ${D.new_roles.length} new role: ${D.new_roles[0].company}`); }
      else { log('on_demand_search', { found: [] }); toast(D.search.onDemandNone); }
      upd();
    }, 1500);
  },
  openRole(d) { log('role_opened', { id: d.id }); go({ view: { name: 'role', roleId: d.id } }); },
  label(d) {
    const role = roleById(d.role), req = role.requirements.find(q => q.id === d.req);
    rs(d.role).labels[d.req] = { v: d.v, kind: d.kind };
    log(d.kind === 'override' ? 'eligibility_override' : 'eligibility_label', { role: d.role, req: d.req, req_text: req.text, answer: d.v, landed_said: landedEval(role, req).s, landed_source: aiEval(role, req) ? 'ai' : 'rules' });
    if (d.v === 'not' && landedEval(role, req).s !== 'not') {
      Object.assign(rs(d.role), { status: 'removed', removedReason: `You said you don't qualify for "${req.text}", so Landed removed it.` });
      toast('Role removed from your shortlist.'); return go({ view: null, tab: 'recs' });
    }
    toast(d.v === 'meets' ? 'Updated. Eligibility recalculated.' : 'Saved.'); upd();
  },
  clearLabel(d) { delete rs(d.role).labels[d.req]; log('eligibility_reset', { role: d.role, req: d.req }); upd(); },
  markRelevant(d) { const a = S.ai.roles[d.id]; S.shortlist.push(d.id); log('relevance_override', { role: d.id, ai_said_relevant: false, ai_reason: a.relevance_reason, user_said: 'relevant' }); toast('Added to your shortlist.'); upd(); },
  toggleFilt() { S.filtOpen = !S.filtOpen; save(); },
  qualifyFiltered(d) {
    const role = roleById(d.id), fails = role.requirements.filter(q => autoEval(q).s === 'not');
    fails.forEach(q => rs(d.id).labels[q.id] = { v: 'meets', kind: 'override' });
    log('filter_override', { role: d.id, reqs: fails.map(q => q.id), landed_said: 'not' });
    toast(`${role.company} is back on your shortlist. Landed will learn from your answer.`); upd();
  },
  swapStretch(d) {
    rs(d.id).status = 'swapped'; const add = (D.backup_roles || []).map(r => r.id).filter(id => !S.shortlist.includes(id)); S.shortlist.push(...add);
    log('exploration_declined', { role: d.id, replacedWith: add }); toast(add.length ? `Swapped for a safer role: ${roleById(add[0]).company}` : 'Stretch pick removed.'); upd();
  },
  restore(d) { Object.assign(rs(d.id), { status: 'new', labels: {} }); log('role_restored', { role: d.id }); upd(); },
  skip(d) { S.skipping = d.id; S.skipReason = ''; go({ view: null, tab: 'recs' }); },
  cancelSkip() { S.skipping = null; upd(); },
  confirmSkip(d) {
    const role = roleById(d.id); Object.assign(rs(d.id), { status: 'skipped', skipReason: S.skipReason }); role.tags.forEach(t => S.penalties[t] = (S.penalties[t] || 0) + .05);
    log('skip', { role: d.id, reason: S.skipReason || null }); S.skipping = null; toast('Skipped. Landed will rank similar roles lower for you.'); upd();
  },
  prepare(d) {
    const role = roleById(d.id), o = overall(role);
    if (o === 'not') return toast("You don't meet a requirement for this role.");
    if (o === 'input') { toast('Please resolve the flagged requirement first.'); return go({ view: { name: 'role', roleId: d.id } }); }
    rs(d.id).status = rs(d.id).status === 'applied' ? 'applied' : 'approved'; log('approve', { role: d.id, rank: ranked().findIndex(r => r.id === d.id) + 1, stretch: !!role.stretch, band: band(role)[0] });
    S.tab = 'recs'; S.view = { name: 'tailor', roleId: d.id }; window.scrollTo(0, 0);
    if (S.docs[d.id]?.resume) upd(); else A.tailor(d.id); // one request only: tailor() shows the loading screen itself
  },
  /* Resume tailoring with the real AI: the uploaded resume + this role's job description + ONLY confirmed facts and journal entries. */
  tailor(roleId, again) {
    const role = roleById(roleId), prev = S.docs[roleId] || {};
    if (prev.status === 'loading') return; // already running
    S.docs[roleId] = { status: 'loading', tab: 'resume', letter: prev.letter || buildLetter(role, 0), variant: prev.variant || 0 }; upd();
    log('tailoring_requested', { role: roleId, again: !!again });
    const journal = S.journal.filter(j => j.confirmed).map(j => ({ id: j.id, date: j.date, type: j.type, text: j.text }));
    const excluded = S.facts.filter(f => f.status === 'deleted').map(f => ({ id: f.id, category: f.category, text: f.text }));
    postAI('/api/tailor-resume', { resume: getResume(), role: jdOf(role), facts: matchFacts(), journal, excluded }).then(m => {
      const keep = S.docs[roleId];
      if (m.mode !== 'real') { delete S.docs[roleId]; ensureDocs(role); Object.assign(S.docs[roleId], { letter: keep.letter, variant: keep.variant }); return upd(); }
      S.docs[roleId] = { ...keep, status: 'ready', example: false, resume: m.lines.map(aiLine),
        ai: { request_id: m.request_id, model: m.model, summary: m.summary, not_addressed: m.not_addressed, guard_flags: m.guard_flags, name: m.candidate_name, contact: m.contact_line } };
      log('documents_generated', { role: roleId, source: 'ai', request_id: m.request_id, resumeLines: m.lines.length, changed: m.lines.filter(l => l.change !== 'unchanged').length, new_claims: m.lines.filter(l => l.unsupported_text).length });
      upd();
    }).catch(err => {
      S.docs[roleId] = { ...S.docs[roleId], status: 'error', error: err.message };
      log('ai_error_shown', { step: 'resume_tailoring', role: roleId, error: err.message, failed_request_id: err.request_id || null }); upd();
    });
  },
  retryTailor(d) { if (d.again && !confirm('Start a new tailored draft? Your review of this draft will be discarded.')) return; A.tailor(d.id, !!d.again); },
  /* The final PDF is built only from the lines the student reviewed: accepted, edited or reverted. */
  async downloadPdf() {
    const id = S.view.roleId, role = roleById(id), d = S.docs[id];
    if (d.resume.some(l => l.state === 'pending')) return toast('Review every resume line first.');
    const sections = pdfSections(d.resume);
    const name = S.profile.name || d.ai?.name || userName(), contact = d.ai ? d.ai.contact || '' : D.sample_profile.email;
    try {
      const r = await fetch('/api/resume-pdf', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name, contact, role: { company: role.company, title: role.title, ai_request_id: d.ai?.request_id || null }, sections }) });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `Server error ${r.status}`);
      const pages = +r.headers.get('X-Resume-Pages') || 1;
      const a = document.createElement('a'); a.href = URL.createObjectURL(await r.blob());
      a.download = `${name}_Resume_${role.company}`.replace(/[^\w-]+/g, '_') + '.pdf'; a.click();
      const st = { accepted: 0, edited: 0, reverted: 0, removed: 0 }; d.resume.forEach(l => { if (!l.auto) st[l.text ? l.state : 'removed'] = (st[l.text ? l.state : 'removed'] || 0) + 1; });
      log('resume_pdf_downloaded', { role: id, lines: sections.reduce((n, s) => n + s.items.length, 0), pages, reviewed: st, ...editStats({ resume: d.resume, letter: [] }) });
      toast(pages > 1 ? `Your PDF is downloading, but it runs to ${pages} pages. Revert or leave out a few lines to fit one page.` : 'Your tailored resume PDF is downloading (one page).');
    } catch (err) { toast(`Couldn't make the PDF: ${err.message}`); }
  },

  /* tailoring */
  docTab(d) { S.docs[S.view.roleId].tab = d.id; S.editing = null; upd(); },
  src(d) { S.srcOpen ||= {}; S.srcOpen[d.key] = S.srcOpen[d.key] === +d.i ? null : +d.i; upd(); },
  _line(d) { return S.docs[S.view.roleId][d.doc].find(l => l.id === d.lid); },
  lineAccept(d) { const l = A._line(d); l.state = 'accepted'; log('line_accept', { doc: d.doc, line: d.lid, role: S.view.roleId, text: l.text, change: l.change ?? null, ai_confidence: l.confidence ?? null }); upd(); },
  lineEdit(d) { S.editing = d.doc + ':' + d.lid; S.editText = A._line(d).text; upd(); },
  lineSave(d) { const l = A._line(d); l.text = S.editText.trim(); l.state = 'edited'; S.editing = null; log('line_edit', { doc: d.doc, line: d.lid, role: S.view.roleId, ai_text: l.gen, user_text: l.text, chars: lev(l.gen, l.text), ai_confidence: l.confidence ?? null }); upd(); },
  lineCancel() { S.editing = null; upd(); },
  lineUndo(d) { const l = A._line(d); l.text = l.gen; l.state = 'pending'; log('line_undo_revert', { doc: d.doc, line: d.lid }); upd(); },
  claimRemove(d) {
    const l = A._line(d), re = new RegExp('[,;]?\\s*' + l.claim.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    l.text = l.text.replace(re, ''); l.state = 'accepted'; l.claimFix = 'Claim removed'; log('claim_removed', { doc: d.doc, line: d.lid, role: S.view.roleId, claim: l.claim, flagged_by: l.guard ? 'code check' : 'ai', text_after: l.text }); upd();
  },
  claimConfirm(d) {
    const l = A._line(d); l.claimOk = true; l.state = 'accepted'; l.claimFix = 'Claim confirmed by you';
    S.journal.push({ id: 'j' + Date.now(), date: '2026-11-10', type: 'win', text: l.text, confirmed: true });
    log('claim_confirmed', { doc: d.doc, line: d.lid, role: S.view.roleId, claim: l.claim, flagged_by: l.guard ? 'code check' : 'ai' }); toast('Saved to your journal as a confirmed fact.'); upd();
  },
  lineRevert(d) {
    const l = A._line(d);
    if (d.doc === 'resume' && !l.original) { l.state = 'removed'; } else { l.text = d.doc === 'resume' ? l.original : l.gen; l.state = 'reverted'; }
    log('line_revert', { doc: d.doc, line: d.lid, role: S.view.roleId, ai_text: l.gen, kept: l.state === 'removed' ? null : l.text, ai_confidence: l.confidence ?? null }); upd();
  },
  regen() { const dd = S.docs[S.view.roleId]; dd.variant++; dd.letter = buildLetter(roleById(S.view.roleId), dd.variant); log('cover_letter_regenerated', { variant: dd.variant }); toast('New cover letter draft generated.'); upd(); },
  saveDocs() {
    const id = S.view.roleId; if (S.docs[id].resume.some(l => l.state === 'pending')) return toast('Review every resume line first.');
    const st = editStats(S.docs[id]), letterSkipped = S.docs[id].letter.filter(l => l.state === 'pending').map(l => l.id);
    log('documents_saved', { role: id, ...st, cover_letter_lines_not_reviewed: letterSkipped });
    toast(`Saved. You edited ${st.pct}% of the generated text.`);
    const open = () => { ensureForm(roleById(id)); go({ view: { name: 'form', roleId: id } }); };
    if (getResume().kind !== 'pdf' || S.profile.details || S.forms[id]) return open();
    toast('Reading your contact details from your resume…');
    postAI('/api/read-profile', { resume: getResume() }).then(m => { if (m.mode === 'real') S.profile.details = m.details || null; }).catch(() => {}).finally(open);
  },

  /* form */
  cancelApp(d) { log('submission_cancelled', { role: d.id }); go({ view: { name: 'role', roleId: d.id }, tab: 'recs' }); },
  submitApp(d) {
    const role = roleById(d.id), F = S.forms[d.id];
    if (D.form.fields.some(f => !String(F.values[f.id] ?? '').trim())) { toast('Please complete the fields marked "Needs your input".'); return upd(); }
    const corr = D.form.fields.filter(f => !F.flagged.includes(f.id) && F.values[f.id] !== F.orig[f.id]).map(f => ({ field: f.id, from: F.orig[f.id], to: F.values[f.id] }));
    log('form_submitted', { step: 'application_form', role: d.id, corrections: corr.map(c => ({ ...c, source: F.src?.[c.field] || null })), completedFlagged: F.flagged, fieldsPrefilled: F.filled, fieldsTotal: F.total });
    rs(d.id).status = 'applied'; S.apps.push({ id: 'app_' + d.id, roleId: d.id, company: role.company, title: role.shortTitle, status: 'Submitted', verification: S.emailConnected ? 'pending' : 'unverified', submittedAt: new Date().toISOString() });
    go({ view: { name: 'submitted', roleId: d.id } });
  },

  /* tracker */
  checkInbox(d) {
    S.apps.forEach(a => { if (vstate(a) === 'pending') { a.verification = d.v; log('verification_result', { app: a.id, result: d.v }); } });
    toast(d.v === 'verified' ? 'Confirmation emails found.' : 'No confirmation found.'); upd();
  },
  connectEmail() { S.apps.forEach(a => { if (!a.verification || a.verification === 'unverified') a.verification = 'pending'; }); S.emailConnected = true; log('email_connected'); toast('Email connected (simulated).'); upd(); },
  ffTwoWeeks() { S.twoWeeks = true; go({ tab: 'tracker', view: null }); toast('Two weeks later…'); },
  mark(d) {
    if (!d.v) return; const a = S.apps.find(x => x.id === d.id);
    log('outcome_reported', { app: d.id, outcome: d.v, via: d.via || 'manual' });
    if (d.v === 'Interview') { S.askInterview = d.id; return go({ tab: 'tracker', view: null }); }
    a.status = d.v; if (d.v === 'Offer') { S.offer = { appId: d.id, decision: 'none' }; return go({ view: { name: 'offer' } }); } upd();
  },
  saveInterview() {
    const dt = S.interviewDT || '2026-12-03T14:00', a = S.apps.find(x => x.id === S.askInterview); a.status = 'Interview';
    S.interview = { appId: a.id, dt, stage: 'before', reflection: null }; S.askInterview = null; log('interview_scheduled', { app: a.id, dt }); go({ view: { name: 'prep' } });
  },
  cancelInterview() { S.askInterview = null; upd(); },
  openPrep() { go({ view: { name: 'prep' } }); },
  openOffer() { go({ view: { name: 'offer' } }); },

  /* interview prep */
  practice(d) { S.practice = +d.i; S.practiceText = ''; upd(); },
  closePractice() { S.practice = null; upd(); },
  getPractice(d) {
    const t = S.practiceText.trim(), P = D.interview.practice_feedback;
    const text = t.length < 40 ? P.tooShort : /\d/.test(t) ? P.withNumber : P.withoutNumber;
    S.practiceFb[d.i] = { text, rating: null }; log('practice_answer', { q: +d.i, chars: t.length }); S.practice = null; upd();
  },
  rateFb(d) { S.practiceFb[d.i].rating = d.v; log('feedback_rating', { kind: 'practice', q: +d.i, rating: d.v }); upd(); },
  interviewDone() { S.interview.stage = 'after'; log('interview_completed'); upd(); },
  rate(d) { S.rating = +d.v; upd(); },
  submitReflection() {
    const t = S.reflectText.trim(); if (!t) return toast('Write a quick reflection first.'); if (!S.rating) return toast('Rate how the interview felt.');
    const R = D.interview.reflection_feedback, low = t.toLowerCase();
    const hit = R.rules.find(r => r.keywords.some(k => low.includes(k)));
    S.interview.reflection = { text: t, rating: S.rating, feedback: hit ? hit.feedback : R.default, fbRating: null };
    log('reflection', { text: t, selfRating: S.rating }); S.reflectText = ''; S.rating = 0; upd();
  },
  rateRefl(d) { S.interview.reflection.fbRating = d.v; log('feedback_rating', { kind: 'reflection', rating: d.v }); upd(); },

  /* offer */
  acceptOffer() { S.offer.decision = 'accepted'; S.paused = true; log('offer_accepted'); upd(); },
  stillDeciding() { S.offer.decision = 'pending'; log('offer_pending'); upd(); },
  pauseSearch() { S.paused = true; log('search_paused'); toast('Search paused.'); upd(); },
  resumeSearch() { S.paused = false; log('search_resumed'); upd(); },
  savePrefs() {
    const d = S.prefDraft || {}, keys = ['studyMode', 'program', 'targetRoles', 'industries', 'locations', 'gradDate', 'workAuth'];
    const changes = keys.filter(k => k in d && String(d[k]).trim() !== String(S.profile[k] ?? '').trim()).map(k => ({ field: k, from: S.profile[k] ?? '', to: String(d[k]).trim() }));
    const blank = changes.filter(c => !c.to && ['studyMode', 'program', 'targetRoles', 'gradDate', 'workAuth'].includes(c.field));
    if (blank.length) return toast('Program, target roles, graduation date and work authorization can\'t be blank.');
    S.prefDraft = null;
    if (!changes.length) { toast('No changes to save.'); return upd(); }
    changes.forEach(c => { S.profile[c.field] = c.to; });
    // Keep the confirmed facts in step: matching reads the graduation date and work authorization from them.
    [['gradDate', 'grad'], ['workAuth', 'auth']].forEach(([k, id]) => { const c = changes.find(x => x.field === k), f = S.facts.find(x => x.id === id && x.status !== 'deleted');
      if (c && f) { f.original ??= f.text; f.text = c.to; f.edited = f.text !== f.original; f.status = 'confirmed'; } });
    log('preferences_changed', { changes });
    if (S.shortlist || S.matchError) S.matchStale = true;
    toast(S.matchStale ? 'Saved. Click "Update my matches" to re-run the matching.' : 'Preferences saved.'); upd();
  },
  updateMatches() {
    if (S.paused) return toast('Your search is paused.');
    log('matches_update_requested', { reason: S.matchError ? 'after_error' : S.matchStale ? 'preferences_changed' : 'manual' });
    Object.assign(S, { shortlist: null, ai: null, webRoles: [], matchError: null, matchStale: false, view: null, tab: 'recs' });
    finishOvernight(true);
  },

  download() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S.log, null, 2)], { type: 'application/json' })); a.download = 'landed_activity_log.json'; a.click();
  },
  reset() { if (confirm('Reset the demo and start over?')) { localStorage.removeItem(KEY); setResume(null); S = fresh(); render(); window.scrollTo(0, 0); } }
};

/* ---------- events ---------- */
function setPath(path, val) { const ks = path.split('.'); let o = S; ks.slice(0, -1).forEach(k => o = o[k] ??= {}); o[ks.at(-1)] = val; }
document.addEventListener('click', e => { const el = e.target.closest('[data-act]'); if (el && A[el.dataset.act]) A[el.dataset.act](el.dataset); });
document.addEventListener('input', e => { const p = e.target.dataset?.bind; if (p) { setPath(p, e.target.value); save();
  if (p.startsWith('profile.')) { const k = p.slice(8), el = document.getElementById('tag-' + k); if (el) el.innerHTML = prefillTag(k); } } });
document.addEventListener('change', e => {
  const t = e.target, p = t.dataset?.bind;
  if (p) { setPath(p, t.value); save(); if (t.tagName === 'SELECT' || t.type === 'date') render(); }
  if (t.dataset?.change === 'mark') A.mark({ id: t.dataset.id, v: t.value });
  if (t.id === 'resume' && t.files[0]) A.uploadResume(t.files[0]);
});

fetch('simulated_responses.json').then(r => r.json()).then(j => {
  D = j; try { S = { ...fresh(), ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch { S = fresh(); }
  if (S.screen === 'parsing') { S.screen = 'onboarding'; S.parseError = null; }
  if (S.prefillStatus === 'reading') S.prefillStatus = getResume().kind === 'pdf' ? 'error' : null, S.prefillError = 'The page was reloaded while Landed was reading your resume.';
  if (S.view?.phase === 'waiting') S.view.phase = 'run'; // page was reloaded mid AI call: run the search again
  Object.values(S.docs || {}).forEach(d => { if (d.status === 'loading') Object.assign(d, { status: 'error', error: 'The page was reloaded while Landed was tailoring your resume.' }); });
  render();
}).catch(err => { document.body.innerHTML = '<pre style="padding:20px">Could not load simulated_responses.json. Serve this folder over HTTP (see README), do not open index.html directly.\n' + err + '</pre>'; });
