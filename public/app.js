'use strict';

const $ = id => document.getElementById(id);
const standalone = /^\/chat\/([A-Za-z0-9_-]+)\/?$/.exec(location.pathname);
const token = standalone && new URLSearchParams(location.hash.slice(1)).get('token');
const colors = ['mint', 'violet', 'blue', 'rose', 'amber'];
const statuses = {
  waiting: 'Waiting', human: 'Human', resolved: 'Resolved',
  closed: 'Closed', opted_out: 'Opted out', failed: 'Failed', suppressed: 'Suppressed'
};
const reasons = {
  CUSTOMER_NOT_REACHABLE: 'Unreachable', ADDRESS_ISSUE: 'Address issue',
  FUTURE_DELIVERY_REQUESTED: 'Later delivery', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash unavailable'
};
const languages = {en: 'English', hi: 'हिन्दी', hinglish: 'Hinglish', ta: 'தமிழ்'};
const chatCopy = {
  en: {
    slots: ['morning', 'afternoon', 'evening'], support: 'Talk to an agent', locale: 'en-IN',
    stale: 'New messages arrived. Review them before sending.', keep: 'Keep draft',
    you: 'You', agent: 'Relay agent', human: 'Delivery team', today: 'Today', message: 'Type a message…', send: 'Send message',
    stop: 'Send STOP to opt out', blocked: 'Messaging disabled', closed: 'Conversation closed', failed: 'Delivery update needs review',
    statuses
  },
  hi: {
    slots: ['सुबह', 'दोपहर', 'शाम'], support: 'इंसान से बात करनी है', locale: 'hi-IN',
    stale: 'नए संदेश आए हैं। भेजने से पहले इन्हें पढ़ें।', keep: 'यही जवाब रखें',
    you: 'आप', agent: 'Relay सहायक', human: 'डिलीवरी टीम', today: 'आज', message: 'संदेश लिखें…', send: 'संदेश भेजें',
    stop: 'संदेश बंद करने के लिए STOP भेजें', blocked: 'संदेश बंद हैं', closed: 'बातचीत समाप्त हुई', failed: 'डिलीवरी टीम जाँच करेगी',
    statuses: {waiting:'जवाब का इंतज़ार', human:'डिलीवरी टीम', resolved:'समाधान हुआ', closed:'समाप्त', failed:'जाँच बाकी', opted_out:'संदेश बंद', suppressed:'संदेश बंद'}
  },
  ta: {
    slots: ['காலை', 'மதியம்', 'மாலை'], support: 'உதவியாளர் வேண்டும்', locale: 'ta-IN',
    stale: 'புதிய செய்திகள் வந்துள்ளன. அனுப்பும் முன் படிக்கவும்.', keep: 'வரைவை வைத்திரு',
    you: 'நீங்கள்', agent: 'Relay உதவியாளர்', human: 'விநியோகக் குழு', today: 'இன்று', message: 'செய்தியை எழுதவும்…', send: 'செய்தியை அனுப்பவும்',
    stop: 'செய்திகளை நிறுத்த STOP அனுப்பவும்', blocked: 'செய்திகள் நிறுத்தப்பட்டன', closed: 'உரையாடல் முடிந்தது', failed: 'விநியோகக் குழு சரிபார்க்கும்',
    statuses: {waiting:'பதிலுக்காகக் காத்திருக்கிறோம்', human:'விநியோகக் குழு', resolved:'தீர்க்கப்பட்டது', closed:'முடிந்தது', failed:'சரிபார்ப்பு', opted_out:'நிறுத்தப்பட்டது', suppressed:'நிறுத்தப்பட்டது'}
  },
  hinglish: {
    slots: ['subah', 'dopahar', 'shaam'], support: 'Operator se baat karni hai', locale: 'en-IN',
    stale: 'Naye messages aaye hain. Bhejne se pehle padh lein.', keep: 'Draft rakhein',
    you: 'Aap', agent: 'Relay agent', human: 'Delivery team', today: 'Aaj', message: 'Message likhein…', send: 'Message bhejein',
    stop: 'Messages band karne ke liye STOP bhejein', blocked: 'Messages band hain', closed: 'Chat band hai', failed: 'Delivery team check karegi',
    statuses: {waiting:'Jawab ka intezaar', human:'Delivery team', resolved:'Ho gaya', closed:'Band', failed:'Review baaki', opted_out:'Messages band', suppressed:'Messages band'}
  }
};
const copyFor = d => standalone && Object.hasOwn(chatCopy, d.lang) ? chatCopy[d.lang] : chatCopy.en;
const outcomes = {
  reattempt: 'Reschedule', address_update: 'Address update', prepaid: 'Switch to prepaid',
  rto: 'Return to origin', opt_out: 'Opt out', close_politely: 'Ended', handoff: 'Human review'
};
const paths = {
  play: 'M6 4.5v15L19 12z',
  alert: 'M12 3a2 2 0 0 1 1.75 1L22 18a2 2 0 0 1-1.75 3H3.75A2 2 0 0 1 2 18L10.25 4A2 2 0 0 1 12 3Zm0 6v4m0 4v.1',
  plus: 'M12 5v14M5 12h14',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0ZM15 15l6 6',
  filter: 'M4 6h9m4 0h3M4 12h3m4 0h9M4 18h8m4 0h4M13 4v4m-6 2v4m5 2v4',
  settings: 'M9 5h11M4 5h1m10 7h5M4 12h7m-1 7h10M4 19h2M9 5a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm6 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Zm-5 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0Z',
  refresh: 'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6m6 4A9 9 0 0 1 5 18l-2-3m0 6v-6h6',
  send: 'm3 3 18 9L3 21l2-9Zm2 9h16',
  headset: 'M3 16v-5a9 9 0 0 1 18 0v6a4 4 0 0 1-4 4h-5M3 11h4v6H4q-1 0-1-1ZM21 11h-4v6h4',
  bot: 'M6 7h12q2 0 2 2v9q0 2-2 2H6q-2 0-2-2V9q0-2 2-2ZM12 7V3H9m0 9v3m6-3v3M2 12v3m20-3v3',
  chat: 'M4 17C-1 10 4 3 12 3s13 7 8 14c-3 4-9 5-13 3l-5 1Zm4-7h8m-8 4h5',
  check: 'm8 12 3 3 5-6m5 3a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  rescue: 'm12 2 8 3v7c0 5-4 8-8 10-4-2-8-5-8-10V5Zm-4 10 3 3 5-6',
  clock: 'M12 7v5l3 2m6-2a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  info: 'M12 11v5m0-9v.1m9 4.9a9 9 0 1 1-18 0 9 9 0 1 1 18 0Z',
  box: 'm12 2 9 5v10l-9 5-9-5V7Zm0 10 9-5m-9 5v10m0-10L3 7m4.5-2.5 9 5',
  link: 'M14 4h6v6m0-6L9 15M10 5H5q-1 0-1 1v13q0 1 1 1h13q1 0 1-1v-5',
  x: 'M6 6l12 12M18 6 6 18', left: 'm15 5-7 7 7 7', right: 'm9 5 7 7-7 7',
  timeline: 'M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2',
  copy: 'M8 8h12v13H8ZM4 15V4h11',
  pin: 'M12 22S4 15 4 10a8 8 0 1 1 16 0c0 5-8 12-8 12Zm3-12a3 3 0 1 1-6 0 3 3 0 1 1 6 0Z',
  tick: 'm4 12 5 5 11-11'
};
const icon = (name, size = 17) => `<svg aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${paths[name]}"/></svg>`;
document.querySelectorAll('[data-icon]').forEach(node => node.innerHTML = icon(node.dataset.icon));

// All strings from the API go through esc before HTML interpolation.
function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'}[c]));
}

function replace(node, html) {
  // Polling should leave scroll positions, focus, and selections intact.
  if (node.rendered === html) return false;
  node.innerHTML = html;
  node.rendered = html;
  return true;
}

const indianDate = new Intl.DateTimeFormat('en-IN', {timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short'});
const indianTime = new Intl.DateTimeFormat('en-GB', {timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit'});
const day = at => indianDate.format(new Date(at));
const time = at => indianTime.format(new Date(at));
const number = n => (n ?? 0).toLocaleString('en-IN', {maximumFractionDigits: 1});
const duration = n => n == null ? '—' : n < 1 ? '<1m' : n < 60 ? Math.round(n) + 'm' :
  Math.floor(n / 60) + 'h ' + Math.floor(n % 60) + 'm';
function attemptAge(item) {
  const elapsed = Date.now() - Date.parse(item.attemptedAt);
  if (!(elapsed >= 0)) return '';
  return elapsed < 86400000 ? duration(Math.floor(elapsed / 60000)) : Math.floor(elapsed / 86400000) + 'd';
}
const titleCase = s => s?.replaceAll('_', ' ').replace(/^./, x => x.toUpperCase()) || '';
const chip = (status, labels = statuses) => `<span class="status ${esc(status)}">${esc(labels[status] || status)}</span>`;
const options = (labels, selected) => Object.entries(labels).map(([k, v]) =>
  `<option value="${esc(k)}" ${k === selected ? 'selected' : ''}>${esc(v)}</option>`).join('');
const byName = names => Object.fromEntries(names.map(name => [name, name]));

let list, current, feedbackTimer, filterTimer, busy = false;
let active = standalone ? standalone[1] : null;
let page = 0, revision = 0, poll = 0, role = 'customer';
const pageSize = 40;
const drafts = new Map();
const draftId = () => active + '/' + role;
const detailPath = id => (standalone ? '/api/chat/' : '/api/ops/') + encodeURIComponent(id);

async function request(path, data, selection) {
  const headers = {'Accept': 'application/json'};
  if (location.pathname === '/desk') headers['X-Relay-Desk'] = '1';
  if (selection) headers['X-Relay-Selection'] = selection;
  if (token) headers.Authorization = 'Bearer ' + token;
  if (data) headers['Content-Type'] = 'application/json';
  const response = await fetch(path, {
    method: data ? 'POST' : 'GET', headers, body: data ? JSON.stringify(data) : undefined,
    signal: AbortSignal.timeout(data ? 100000 : 25000), cache: 'no-store', redirect: 'error'
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || !result) throw new Error(result?.error || 'Unable to load data. Try again.');
  return result;
}

function feedback(message, isError = false) {
  const node = $('sheet').open ? $('modal-error') : $('feedback');
  if (node === $('feedback')) clearTimeout(feedbackTimer);
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle('error', isError);
  if (node === $('feedback')) feedbackTimer = setTimeout(() => { node.hidden = true; }, isError ? 6500 : 3400);
}

function renderQueue() {
  const {mode, items, total, brands, metrics: m, sync} = list;
  $('mode').textContent = mode === 'demo' ? 'Demo workspace' : 'TMS sandbox';
  $('new-case').hidden = mode !== 'demo';
  $('drill').hidden = mode !== 'demo';
  $('sync').hidden = mode === 'demo';
  const live = $('live');
  const trouble = Boolean(sync?.error);
  live.classList.toggle('error', trouble);
  live.title = trouble ? 'Sync error · ' + sync.error : sync?.lastAt ? 'Last sync at ' + time(sync.lastAt) + ' IST' : 'Refresh inbox';
  live.textContent = trouble ? 'Sync error' : 'Live';
  $('count').textContent = number(total);
  const metrics = [
    ['chat', 'blue', 'Contacted', number(m.contacted), m.timed ? number(m.onTime) + '/' + number(m.timed) + ' within 30 min' : 'No timed openings'],
    ['check', 'violet', 'Resolved', number(m.resolved), 'Includes returns'],
    ['rescue', 'mint', 'Rescue rate (proxy)', number(m.rescuedPct) + '%', number(m.rescued) + ' of ' + number(m.contacted) + ' contacted'],
    ['clock', 'amber', 'Median resolution', m.resolved ? duration(m.medianMinutes) : '—', 'Target under 2 hours']
  ];
  replace($('metrics'), metrics.map(([i, color, label, value, tip]) =>
    `<div class="metric" title="${esc(tip)}"><div class="metric-mark ${color}">${icon(i, 22)}</div><div><span>${label}</span><strong>${esc(value)}</strong><small>${esc(tip)}</small></div></div>`).join(''));
  const status = $('status').value;
  $('attention').setAttribute('aria-pressed', String(status === 'attention'));
  $('attention-count').textContent = number(m.attention);
  const shortcuts = $('shortcuts');
  const focusedFilter = shortcuts.contains(document.activeElement) ? document.activeElement.dataset.filter : undefined;
  const buttons = [['', 'All'], ['waiting', 'Waiting'], ['human', 'Human'], ['resolved', 'Resolved']];
  const filtersChanged = replace(shortcuts, buttons.map(([key, label]) =>
    `<button data-filter="${key}" aria-pressed="${status === key}">${label}${key === 'human' && m.human ? ' <b>' + number(m.human) + '</b>' : ''}</button>`).join(''));
  if (filtersChanged && focusedFilter !== undefined) shortcuts.querySelector(`[data-filter="${focusedFilter}"]`)?.focus({preventScroll:true});
  const brand = $('brand');
  if (brand.options.length !== brands.length + 1 || brands.some((b, i) => brand.options[i + 1].value !== b)) {
    brand.innerHTML = options({'':'All brands', ...byName(brands)}, brand.value);
  }
  $('filter').classList.toggle('selected', Boolean(brand.value || $('reason').value || status && !['human', 'waiting', 'resolved', 'attention'].includes(status)));
  const rows = items.map(item => {
    const age = item.attention && attemptAge(item);
    const stamp = age ? age + ' since attempt' : day(item.updatedAt) === day(Date.now()) ? time(item.updatedAt) : day(item.updatedAt);
    const preview = item.attention || item.lastMessage || reasons[item.reason] || item.reason;
    const warning = !item.attention ? '' : item.status === 'human' ? 'handoff' : 'sync-pending';
    return `<button class="case-row" data-id="${esc(item.id)}" aria-current="${active === item.id}">
      <span class="row-top">${avatar(item.brand)}<strong class="truncate">${esc(item.brand)}</strong><time>${esc(stamp)}</time></span>
      <span class="row-mid"><span class="awbid truncate">${esc(item.awb)}</span>${chip(item.status)}</span>
      <span class="row-preview truncate ${warning}">${esc(preview)}</span>
    </button>`;
  });
  const focus = $('rows').contains(document.activeElement) && document.activeElement.dataset.id;
  const empty = status === 'attention' && !m.attention ? 'No cases need attention.' : 'No matching cases.';
  if (replace($('rows'), rows.join('') || `<div class="empty">${empty}<button class="plain" id="reset">Clear filters</button></div>`) && focus) {
    [...$('rows').children].find(row => row.dataset.id === focus)?.focus({preventScroll: true});
  }
  $('pages').hidden = total <= pageSize;
  replace($('pages'), `<button class="plain square" data-step="-1" aria-label="Previous page" ${!page ? 'disabled' : ''}>${icon('left')}</button>
    <span>${number(page * pageSize + 1)}–${number(page * pageSize + items.length)} of ${number(total)}</span>
    <button class="plain square" data-step="1" aria-label="Next page" ${page * pageSize + items.length >= total ? 'disabled' : ''}>${icon('right')}</button>`);
}

function avatar(brand) {
  const b = String(brand || 'Relay');
  const initials = b.trim().split(/\s+/).map(x => x[0]).join('').slice(0, 2);
  const color = [...b].reduce((n, c) => n + c.charCodeAt(0), 0) % colors.length;
  return `<span class="avatar ${colors[color]}">${esc((initials.length < 2 ? b.slice(0, 2) : initials).toUpperCase())}</span>`;
}

function timeline(events) {
  const today = day(Date.now());
  return '<ol>' + events.slice().reverse().map(event => `<li>
    <div class="line"><b>${esc(titleCase(event.kind))}</b><time datetime="${esc(event.at)}">${day(event.at) === today ? '' : day(event.at) + ' · '}${time(event.at)}</time></div>
    <span>${esc(event.detail)}</span>
  </li>`).join('') + '</ol>';
}

function reviewButton(d) {
  return d.acceptedSlot && d.timeline.some(e => e.kind === 'write' && e.booking && e.ref)
    ? '<button type="button" data-action="review">Review booking</button>' : '';
}

function showBooking(d) {
  ++revision;
  clearTimeout(filterTimer);
  const end = d.timeline.findLastIndex(e => e.kind === 'write' && e.booking && e.ref);
  const steps = d.timeline.slice(0, end + 1);
  const receipt = steps.at(-1);
  const confirmation = steps.findLastIndex(e => e.kind === 'confirmed' && e.booking);
  const requests = steps.slice(confirmation + 1).filter(e => e.kind === 'transport').length;
  const demo = list.mode === 'demo';
  let previous;
  const events = steps.filter(e => e.booking).map(e => {
    const slot = day(e.booking.date) + ' · ' + e.booking.slot;
    if (e.kind === 'proposal' && previous === slot) return '';
    const label = e.kind === 'write' ? 'Courier accepted' : e.kind === 'confirmed' ? 'Customer confirmed' :
      previous ? 'Revised proposal' : 'Original proposal';
    previous = slot;
    const jump = e.message ? ` · <button type="button" class="plain" data-message="${esc(e.message)}">Message #${esc(e.message)} ${icon('right', 13)}</button>` : '';
    return `<li><div class="line"><b>${label}</b><time datetime="${esc(e.at)}">${day(e.at)} · ${time(e.at)}</time></div>
      <span>${esc(slot)}</span>${jump}</li>`;
  }).join('');
  const count = requests ? requests + (requests === 1 ? ' request' : ' requests') : '';
  const proof = d.simulation?.effects === 1 ? ' · 1 new courier record' : '';
  const check = d.bookingCheck;
  const comparison = check?.status === 'match' ? 'Confirmed slot matches' :
    check?.status === 'different' ? 'Slot differs · Contact dispatch' : 'No current slot verified';
  const observed = check?.slot ? day(check.date) + ' · ' + check.slot : '';
  $('sheet-title').textContent = 'Booking review';
  const body = $('sheet-body');
  body.innerHTML = `<p class="booking-meta">${esc(d.awb)} · ${demo ? 'Demo courier' : 'TMS'} · IST</p>
    <ol class="booking-steps">${events}</ol>
    <div class="outcome"><small>${demo ? 'Local demo receipt' : 'TMS receipt'}</small>
    <b>HTTP ${esc(receipt.httpStatus)} · Relay ref ${esc(receipt.ref)}</b>${count ? '<span>' + count + proof + '</span>' : ''}</div>
    ${check ? `<div role="status" class="outcome comparison ${check.status === 'match' ? '' : 'unconfirmed'}"><small>${demo ? 'Demo courier' : 'TMS'} checked · ${day(check.at)} · ${time(check.at)}</small>
      <b>${comparison}</b>${observed ? '<span>' + esc(observed) + '</span>' : ''}</div>` : ''}
    ${d.canVerify ? `<button type="button" data-action="verify">${icon('refresh',15)}${check ? 'Check again' : demo ? 'Check demo courier record' : 'Check TMS record'}</button>` : ''}
    <p>A receipt only confirms what the courier accepted. For a dispute, review the customer’s message and verify the AWB with dispatch before changing the booking.</p>
    <div id="modal-error" role="alert" hidden></div>`;
  body.onsubmit = event => event.preventDefault();
  if (!$('sheet').open) $('sheet').showModal();
}

function renderDetails(d) {
  const pending = d.pending;
  const outcome = pending ? pending.type : d.action;
  const paidLink = d.status === 'resolved' && outcome === 'prepaid';
  const label = paidLink ? 'Payment link requested' : outcomes[outcome] || titleCase(outcome);
  const booking = pending || d.acceptedSlot;
  const slot = booking?.date && booking.slot ? day(booking.date) + ' · ' + booking.slot : '';
  const caption = d.status === 'failed' ? 'Unconfirmed update' : pending ? 'Awaiting confirmation' : 'Outcome';
  const fields = [
    ['Brand', d.brand], ['City', d.city], ['Attempt', d.attempt ? '#' + d.attempt : '—'],
    ['Cash on delivery', d.amount != null ? '₹' + number(d.amount) : '—'], ['Language', languages[d.lang] || d.lang]
  ];
  const history = (d.shipmentHistory || []).slice().reverse().map(other => `
    <details class="attempt">
      <summary>Attempt #${esc(other.attempt ?? '—')} · ${day(other.updatedAt)} · ${esc(statuses[other.status] || other.status)}</summary>
      <button class="plain" data-id="${esc(other.id)}">Open conversation ${icon('right', 15)}</button>
      ${timeline(other.timeline)}
    </details>`).join('');
  replace($('details'), `
    <div class="line details-title"><h2>Shipment</h2>
      <button class="square plain collapse" aria-label="Close shipment details" data-action="details">${icon('x')}</button></div>
    <div class="tracking"><span class="awbid">${esc(d.awb)}</span>
      <button class="plain" data-action="copy" title="Copy AWB" aria-label="Copy AWB">${icon('copy', 15)}</button></div>
    <div class="reason">${icon('box', 16)}${esc(reasons[d.reason] || d.reason)}</div>
    <dl>${fields.map(([label, value]) => `<dt>${label}</dt><dd>${esc(value)}</dd>`).join('')}</dl>
    ${outcome ? `<div class="outcome ${d.status === 'failed' ? 'unconfirmed' : ''}"><small>${caption}</small><b>${esc(label)}</b>${slot ? '<span>' + esc(slot) + '</span>' : ''}${reviewButton(d)}</div>` : ''}
    ${d.status === 'opted_out' && d.retryable ? '<div class="outcome unconfirmed"><b>Opt-out sync pending</b><span>Messages are blocked locally.</span><button data-action="retry">Retry opt-out sync</button></div>' : ''}
    <div class="line timeline-title">${icon('timeline')}<h2>Timeline</h2><small>IST</small></div>
    ${history ? '<h3>Other attempts on this shipment</h3>' + history + '<h3>Selected attempt</h3>' : ''}
    ${timeline(d.timeline)}`);
}

const morningCorrection = 'No, morning instead';

// Keep the next action and the local retry result visible even with the mobile drawer closed.
function renderCaseNote(d) {
  const note = $('case-note');
  let content = '';
  if (d.attention) {
    const age = attemptAge(d);
    content = `<div class="review">${icon(d.status === 'human' ? 'headset' : 'alert')}<span><b>${esc(d.attention)}</b>${age ? ' · ' + esc(age) + ' since the failed attempt' : ''}${d.needsReply ? ' · Reply before releasing' : ''}</span></div>`;
  } else if (d.simulation) {
    const {attempts, effects} = d.simulation;
    if (attempts) {
      const proof = `${attempts} request${attempts === 1 ? '' : 's'} · ${effects} new courier record${effects === 1 ? '' : 's'}`;
      content = `<div class="simulation">${icon('check')}<span><b>${esc(proof)}</b> <span class="proof-source">Local demo${attempts > 1 ? ' · Same idempotency key' : ''}</span></span>${reviewButton(d)}</div>`;
    } else if (d.status === 'waiting') {
      let step = 'Propose a change, then confirm.';
      if (d.pending) {
        const choices = suggestions(d);
        step = choices.includes(morningCorrection)
          ? `Try sending “${morningCorrection}” to revise the slot.`
          : `Check the details, then send “${esc(choices[0])}”.`;
      }
      content = `<div class="simulation">${icon('refresh')}<span><b>Lost-response demo</b> · ${step} The courier will save the change but drop its first reply.</span></div>`;
    }
  }
  note.hidden = !content;
  replace(note, content);
}

// Follow the newest message across keyboard and viewport changes unless the reader scrolled up.
const log = $('messages');
let followLatest = true;
log.onscroll = () => { followLatest = log.scrollHeight - log.scrollTop - log.clientHeight < 60; };
if (typeof ResizeObserver !== 'undefined') new ResizeObserver(() => {
  if (followLatest) log.scrollTop = log.scrollHeight;
}).observe(log);

function renderMessages(d, switched) {
  const copy = copyFor(d);
  if (switched) followLatest = true;
  let date;
  const bubbles = d.messages.map(message => {
    const outgoing = message.role === 'customer';
    const label = outgoing ? standalone ? copy.you : 'Customer' : message.role === 'agent' ? copy.agent : standalone ? copy.human : 'Ops desk';
    const stamp = day(message.at);
    const divider = date === stamp ? '' : `<span class="day">${stamp === day(Date.now()) ? copy.today : stamp}</span>`;
    date = stamp;
    return `${divider}<article class="bubble ${outgoing ? 'sent' : 'received'}">
      <b>${label}</b><p dir="auto">${esc(message.text)}</p><time>${time(message.at)}</time>
    </article>`;
  });
  if (replace(log, bubbles.join('') || '<div class="empty">No messages yet.</div>') && followLatest) log.scrollTop = log.scrollHeight;
}

function renderThread(d) {
  const switched = (!standalone && active !== d.id) || !current || current.awb !== d.awb;
  if (switched) $('feedback').hidden = true;
  if (!standalone) active = d.id;
  if (standalone || d.status !== 'human') role = 'customer';
  else if (switched || current.status !== 'human' || list.mode === 'sandbox') role = 'human';
  current = d;
  if (standalone) {
    $('workspace').setAttribute('lang', d.lang === 'hinglish' ? 'hi-Latn' : d.lang || 'en');
    document.title = 'Relay · Delivery chat';
    replace($('thread-head'), `${avatar(d.brand)}<div class="who"><h2>${esc(d.brand)}</h2><div class="awbid">${esc(d.awb)}</div></div>${chip(d.status, copyFor(d).statuses)}`);
  } else {
    const human = d.status === 'human';
    const op = human ? 'release' : d.status === 'failed' ? 'retry' : 'takeover';
    const link = '/chat/' + encodeURIComponent(d.id) + (d.chatToken ? '#token=' + encodeURIComponent(d.chatToken) : '');
    replace($('thread-head'), `
      <button class="square plain back" data-action="back" aria-label="Inbox">${icon('left', 22)}</button>
      <div class="who"><h2>${esc(d.brand)}</h2><div class="language">${icon(human ? 'headset' : 'bot', 15)}${human ? 'Ops desk' : 'Relay agent'} · ${esc(languages[d.lang] || d.lang)}</div></div>
      <a class="square" href="${esc(link)}" target="_blank" rel="noopener noreferrer" title="Open customer chat in a new tab" aria-label="Open customer chat in a new tab">${icon('link')}</a>
      ${human || d.status === 'waiting' || (d.status === 'failed' && d.retryable) ?
        `<button class="primary" data-action="${op}" ${human && d.needsReply ? 'disabled title="Reply before releasing"' : ''}>${icon(human ? 'bot' : op === 'retry' ? 'refresh' : 'headset')}${human ? 'Release' : op === 'retry' ? 'Retry' : 'Take over'}</button>` : chip(d.status)}
      <button class="square plain collapse" data-action="details" aria-label="Shipment details" aria-expanded="${document.body.classList.contains('inspect')}">${icon('info', 20)}</button>`);
    renderCaseNote(d);
    renderDetails(d);
    if (switched) $('details').scrollTop = 0;
    $('brand-rules').disabled = !d.policy;
  }
  $('composer').hidden = false;
  renderComposer();
  renderMessages(d, switched);
}

// Suggestions fill the draft, never submit it. A date plus a slot takes one turn.
function suggestions(d) {
  if (d.status !== 'waiting' || (!standalone && list.mode !== 'demo')) return [];
  const [yes, no, tomorrow, later, online, cancel] = ({
    en: ['Yes, correct', 'No', 'Tomorrow morning', 'Day after tomorrow afternoon', 'Pay online', 'Cancel it'],
    hi: ['हाँ, सही है', 'नहीं', 'कल सुबह', 'परसों दोपहर', 'ऑनलाइन भुगतान', 'रद्द कर दें'],
    hinglish: ['Haan sahi hai', 'Nahi', 'Kal subah', 'Parso dopahar', 'Online karna hai', 'Wapas bhejo'],
    ta: ['ஆம், சரி', 'இல்லை', 'நாளை காலை', 'நாளை மறுநாள் மதியம்', 'ஆன்லைன்', 'ரத்து']
  })[d.lang] || [];
  if (standalone) {
    const copy = copyFor(d);
    const {confirm, slots, days, pay} = d.choices || {};
    if (confirm) return [yes, no];
    const draft = drafts.get(draftId())?.text || '';
    if (slots && !days) return copy.slots;
    if (slots && days?.includes(draft)) return copy.slots.map(slot => draft + ' ' + slot);
    if (draft) return [];
    return [...(pay ? [online] : []), ...(days || []), copy.support];
  }
  if (d.simulation && d.lang === 'en' && d.pending?.slot === 'evening') return [yes, morningCorrection, no];
  if (d.pending) return [yes, no].filter(Boolean);
  const sunday = new Date(Date.now() + 330 * 60000 + 86400000).getUTCDay() === 0;
  const slot = sunday ? later : tomorrow;
  if (d.reason === 'ADDRESS_ISSUE') return ['Flat 7, Park Road, near SBI ATM, PIN 560038'];
  return [slot, d.reason === 'COD_NOT_READY' ? online : cancel].filter(Boolean);
}

function suggestionButton(s, d) {
  let label = s;
  if (standalone && d.choices?.days?.includes(s.slice(0, 10))) {
    label = s.length > 10 ? s.slice(11) : new Date(s).toLocaleDateString(copyFor(d).locale,
      {timeZone:'Asia/Kolkata', weekday:'short', day:'numeric', month:'short'});
  }
  return `<button type="button" data-suggestion="${esc(s)}" class="truncate">${esc(label)}</button>`;
}

function renderComposer() {
  const d = current;
  const copy = copyFor(d);
  const deskOnly = !standalone && list.mode === 'sandbox';
  const closed = !['waiting', 'human'].includes(d.status) || (deskOnly && d.status === 'waiting');
  const canOperate = !standalone && !deskOnly && d.status === 'human';
  const label = role === 'human' ? 'Reply as operator' : 'Reply as customer';
  const tools = $('compose-tools');
  tools.hidden = Boolean(standalone || closed);
  replace(tools, canOperate ? ['human', 'customer'].map(key =>
    `<button type="button" data-role="${key}" aria-pressed="${role === key}">${key === 'human' ? 'Operator' : 'Customer'}</button>`).join('')
    : `<b>${label}</b>${list?.mode === 'demo' ? '<span>Demo</span>' : ''}`);
  const saved = drafts.get(draftId());
  const stale = !closed && saved && saved.seen !== d.messages.length;
  const chips = suggestions(d);
  $('suggest').hidden = !stale && !chips.length;
  replace($('suggest'), stale ? `<span role="status">${copy.stale}</span><button type="button" id="review-draft">${copy.keep}</button>` : chips.map(s => suggestionButton(s, d)).join(''));
  $('locked').hidden = !closed;
  const blocked = ['opted_out','suppressed'].includes(d.status);
  const locked = !standalone && d.status === 'opted_out' && d.retryable ? 'Messaging disabled · Retry opt-out sync in shipment details' :
    blocked ? copy.blocked : d.status === 'failed' ? copy.failed :
    d.status === 'waiting' ? 'The agent is active. Take over to reply.' : copy.closed;
  replace($('locked'), locked + (standalone && !blocked ? ` <button type="button" id="stop" class="plain">${copy.stop}</button>` : ''));
  $('input-bar').hidden = closed;
  const draft = $('draft');
  const text = saved?.text || '';
  if (draft.value !== text) draft.value = text;
  draft.disabled = closed || busy;
  draft.placeholder = role === 'human' ? 'Write an operator reply…' : copy.message;
  draft.setAttribute('aria-label', standalone ? copy.message : label);
  $('send').setAttribute('aria-label', copy.send);
  $('send').disabled = closed || busy || !text.trim();
}

function rememberDraft() {
  const text = $('draft').value;
  if (text.trim()) {
    const seen = drafts.get(draftId())?.seen ?? current.messages.length;
    drafts.set(draftId(), {text, seen});
  } else {
    drafts.delete(draftId());
    if (!standalone && $('review-draft')) renderComposer();
  }
  $('send').disabled = busy || !text.trim();
  if (standalone && !busy) renderComposer();
}

function showEmpty() {
  current = active = null;
  $('brand-rules').disabled = true;
  $('case-note').hidden = true;
  $('composer').hidden = true;
  replace($('thread-head'), '<h2>Conversation</h2>');
  replace($('messages'), '<div class="empty">Select a case from the inbox.</div>');
  replace($('details'), '');
  document.body.classList.remove('in-chat', 'inspect');
}

function toggleDetails(opened) {
  document.body.classList.toggle('inspect', opened);
  const toggle = document.querySelector('#thread-head .collapse');
  toggle?.setAttribute('aria-expanded', String(opened));
  const target = opened ? document.querySelector('#details .collapse') : toggle;
  target?.focus({preventScroll:true});
}

// Ignore responses for a stale case, filter or mutation. Never retry a POST automatically.
async function refresh({selectFirst = false, id = null, quiet = false} = {}) {
  if (busy || (poll && quiet)) return;
  const rev = ++revision;
  poll = rev;
  const initial = $('workspace').hidden;
  try {
    let target = id || active, selected;
    if (!standalone && !id) {
      const query = new URLSearchParams({
        q: $('query').value.trim(), status: $('status').value, reason: $('reason').value,
        brand: $('brand').value, offset: page * pageSize, limit: pageSize
      });
      const response = await request('/api/ops?' + query, null, !active || selectFirst ? 'first' : active);
      selected = response.selected;
      if (rev !== revision) return;
      list = response;
      if (!active || selectFirst) target = list.items[0]?.id;
      renderQueue();
      if (selectFirst) $('rows').scrollTop = 0;
    }
    if (target) {
      const d = selected?.id === target ? selected : await request(detailPath(target));
      if (rev !== revision) return;
      renderThread(d);
      if (!standalone) renderQueue();
      if (id) {
        document.body.classList.add('in-chat');
        if (document.body.classList.contains('inspect')) toggleDetails(false);
        document.querySelector('#thread-head .back')?.focus({preventScroll:true});
      }
    } else showEmpty();
    $('loading').hidden = true;
    $('workspace').hidden = false;
    $('top').hidden = Boolean(standalone);
    if (initial || id) $('messages').scrollTop = $('messages').scrollHeight;
    if ($('loading').classList.contains('error')) $('loading').classList.remove('error');
  } catch (err) {
    if (rev !== revision) return;
    if ($('workspace').hidden) {
      $('loading').classList.add('error');
      $('loading').innerHTML = `<p>${esc(err.message)}</p><button class="primary" id="again">Try again</button>`;
    } else {
      if (!quiet || !$('live').classList.contains('error')) feedback(err.message, true);
      $('live').textContent = 'Offline';
      $('live').classList.add('error');
    }
  } finally {
    if (poll === rev) poll = 0;
  }
}

async function mutate(action, data = {}) {
  if (busy) return;
  busy = true;
  ++revision;
  const creating = action === 'new' || action === 'drill';
  const globalAction = creating || action === 'sync';
  const path = standalone ? detailPath(active) : globalAction ? '/api/ops/' + action : detailPath(active) + '/' + action;
  const sending = ['message', 'reply'].includes(action);
  const draft = draftId();
  document.body.classList.add('busy');
  $('workspace').setAttribute('aria-busy', 'true');
  $('sheet-body').querySelectorAll('button').forEach(button => button.disabled = true);
  $('draft').disabled = $('send').disabled = true;
  let success = false;
  try {
    const d = await request(path, data);
    success = true;
    if (sending) drafts.delete(draft);
    if (creating) {
      resetFilters();
      document.body.classList.remove('inspect');
      $('rows').scrollTop = 0;
      document.body.classList.add('in-chat');
    }
    if (action === 'takeover') role = 'human';
    if (action === 'release') role = 'customer';
    if (action !== 'sync') renderThread(d);
    if (action === 'verify' && $('sheet').open) {
      showBooking(d);
      $('sheet-body').querySelector('[data-action=verify]')?.focus();
    } else $('sheet').close();
    if (action === 'drill') $('suggest').querySelector('button')?.focus({preventScroll:true});
    if (action === 'sync') feedback('Sync requested');
    if (action === 'policy') feedback('Brand rules saved');
  } catch (error) {
    feedback(error.message, true);
  } finally {
    document.body.classList.remove('busy');
    $('workspace').removeAttribute('aria-busy');
    $('sheet-body').querySelectorAll('button').forEach(button => button.disabled = false);
    busy = false;
    if (current) renderComposer();
    if (sending || action === 'takeover') {
      $('draft').focus();
      $('messages').scrollTop = $('messages').scrollHeight;
    }
    if (success || !$('sheet').open) refresh();
  }
}

function resetFilters() {
  clearTimeout(filterTimer);
  page = 0;
  ['query', 'brand', 'status', 'reason'].forEach(id => $(id).value = '');
}

function showModal(kind) {
  if (busy) return;
  // Bind policy edits to the visible case, including during a slow inbox refresh.
  ++revision;
  clearTimeout(filterTimer);
  const create = kind === 'new';
  const body = $('sheet-body');
  const policy = current?.policy;
  const brand = current?.brand || list.brands[0];
  const select = (label, field, values, selected) =>
    `<label>${label}<select name="${field}">${options(values, selected)}</select></label>`;
  const checks = (label, field, values) => `<fieldset><legend>${label}</legend>${values.map(key =>
    `<label><input type="checkbox" name="${field}" value="${key}" ${policy[field].includes(key) ? 'checked' : ''}>${esc(languages[key] || outcomes[key])}</label>`).join('')}</fieldset>`;
  $('sheet-title').textContent = create ? 'New demo case' : 'Brand rules';
  body.innerHTML = (create ?
    '<p>Start a simulated failed delivery in this workspace.</p>' +
    select('Brand', 'brand', byName(list.brands), brand) +
    select('Failure reason', 'reason', reasons, 'CUSTOMER_NOT_REACHABLE') +
    select('Customer language', 'lang', languages, 'en') +
    '<label class="loss-toggle"><input type="checkbox" name="simulateLoss">Simulate a lost response after the courier records a change</label>' :
    `<p>Manage the agent’s behavior for <strong>${esc(brand)}</strong> shipments. Select a different brand in the inbox to edit its rules.</p>` +
    select('Tone', 'tone', {friendly: 'Friendly', formal: 'Formal'}, policy.tone) +
    checks('Languages', 'languages', Object.keys(languages)) +
    checks('Allowed actions', 'allowedActions', ['reattempt', 'address_update', 'prepaid', 'rto'])) +
    `<div id="modal-error" role="alert" hidden></div><button class="primary" type="submit">${create ? 'Start conversation' : 'Save rules'}</button>`;
  body.onsubmit = event => {
    event.preventDefault();
    const values = new FormData(body);
    if (create) return mutate('new', Object.fromEntries(values));
    const selected = values.getAll('languages');
    if (!selected.length) return feedback('Select at least one language.', true);
    return mutate('policy', {tone: values.get('tone'), languages: selected, allowedActions: values.getAll('allowedActions')});
  };
  $('sheet').showModal();
}

function changeFilter() {
  page = 0;
  clearTimeout(filterTimer);
  refresh({selectFirst: true});
}

$('status').innerHTML = options({'':'All statuses', attention:'Needs attention', ...statuses});
$('reason').innerHTML = options({'':'All reasons', ...reasons});
$('query').oninput = () => {
  clearTimeout(filterTimer);
  filterTimer = setTimeout(changeFilter, 200);
};
$('filters').onchange = changeFilter;
$('draft').oninput = rememberDraft;
$('draft').onkeydown = event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    $('composer').requestSubmit();
  }
};
$('composer').onsubmit = event => {
  event.preventDefault();
  const text = $('draft').value.trim();
  if (text && !busy) mutate(role === 'human' ? 'reply' : 'message', {text, seen: drafts.get(draftId())?.seen ?? current.messages.length});
};

document.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button || busy) return;
  const {action, suggestion, step, id, filter, role: actor} = button.dataset;
  if (id) return refresh({id});
  if (action === 'back') {
    document.body.classList.remove('in-chat', 'inspect');
    return (document.querySelector('.case-row[aria-current=true]') || $('query')).focus();
  }
  if (action === 'details') {
    return toggleDetails(!document.body.classList.contains('inspect'));
  }
  if (action === 'copy') {
    if (!navigator.clipboard) return feedback('Clipboard unavailable', true);
    navigator.clipboard.writeText(current.awb).then(() => feedback('AWB copied')).catch(() => feedback('Clipboard unavailable', true));
    return;
  }
  if (action === 'review') return showBooking(current);
  if (button.dataset.message) {
    const message = log.querySelectorAll('.bubble')[Number(button.dataset.message) - 1];
    $('sheet').close();
    toggleDetails(false);
    if (!message) return feedback('Message unavailable', true);
    message.tabIndex = -1;
    message.focus({preventScroll:true});
    return message.scrollIntoView({block:'center'});
  }
  if (action) return mutate(action);
  if (actor) {
    role = actor;
    renderComposer();
    return $('draft').focus();
  }
  if (suggestion) {
    $('draft').value = suggestion;
    rememberDraft();
    return $('draft').focus();
  }
  if (filter !== undefined) {
    if (filter === 'attention') {
      const selected = $('status').value === 'attention';
      resetFilters();
      if (selected) return changeFilter();
    }
    $('status').value = filter;
    return changeFilter();
  }
  if (step) {
    page += Number(step);
    return refresh({selectFirst: true});
  }
  switch (button.id) {
    case 'review-draft':
      $('feedback').hidden = true;
      drafts.set(draftId(), {text: $('draft').value, seen: current.messages.length});
      renderComposer();
      return $('draft').focus();
    case 'live':
    case 'again': return refresh();
    case 'close': return $('sheet').close();
    case 'stop': return mutate('message', {text: 'STOP'});
    case 'brand-rules': return showModal('policy');
    case 'new-case': return showModal('new');
    case 'drill': return mutate('drill');
    case 'sync': return mutate('sync');
    case 'filter':
      $('filters').hidden = !$('filters').hidden;
      return button.setAttribute('aria-expanded', String(!$('filters').hidden));
    case 'reset':
    case 'clear':
      resetFilters();
      return changeFilter();
  }
});
document.addEventListener('keydown', event => {
  if (event.key === 'Escape' && !$('sheet').open && document.body.classList.contains('inspect')) toggleDetails(false);
});
if (standalone) document.body.classList.add('standalone');
refresh();
setInterval(() => {
  if (!document.hidden && !$('sheet').open && !$('workspace').hidden) refresh({quiet: true});
}, 4000);
