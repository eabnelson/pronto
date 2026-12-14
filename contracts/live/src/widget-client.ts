/** Browser source included in the maintained references. Network and storage stay in Live. */
export const WIDGET_EXAMPLE_CLIENT = String.raw`
const $ = id => document.getElementById(id);
const node = (tag, text, className) => { const el = document.createElement(tag); if (text !== undefined) el.textContent = text; if (className) el.className = className; return el; };
const button = (text, action, className) => { const el = node('button', text, className); el.type = 'button'; el.onclick = action; return el; };
let draftIntent = null;
let context = StudioWidget.context, rows = {}, tokens = {}, busy = false, refreshing = false, pending = null, draftDirty = false, draftLoaded = false, changed = false, readFailed = false;
let refreshTimer, refreshAgain = false, activeUntil = 0, failures = 0, retryAt = 0;
const principal = () => context.principalId;
const own = name => (rows[name] || []).find(r => r.value.participant === principal());
const message = text => { $('status').textContent = text; };
const setBusy = active => { busy = active; document.querySelectorAll('[data-write]').forEach(el => el.disabled = active || !!draftIntent || !principal() || el.dataset.claimed === 'true'); };
async function read(name) {
  const response = await fetch('./_data/' + name);
  if (response.status === 429 || response.status === 503) {
    const after = response.headers.get('retry-after'), seconds = Number(after);
    retryAt = Math.max(retryAt, after && Number.isFinite(seconds) ? Date.now() + seconds * 1000 : Date.parse(after || '') || Date.now() + 60000);
  }
  if (!response.ok) { if (response.status === 401 || response.status === 403) throw new Error('Sign in with Space access to participate.'); throw new Error('Connection lost. Your saved response is safe.'); }
  const result = await response.json();
  const token = BigInt(result.revision || 0);
  if (tokens[name] === undefined || token >= tokens[name]) { if (JSON.stringify(rows[name]) !== JSON.stringify(result.records)) changed = true; rows[name] = result.records; tokens[name] = token; }
}
function scheduleRefresh() {
  clearTimeout(refreshTimer);
  if (context.visible) refreshTimer = setTimeout(refresh, Math.max(retryAt - Date.now(), failures ? Math.min(60000, 5000 * 2 ** (failures - 1)) : Date.now() < activeUntil ? 5000 : 30000));
}
async function refresh(includePersonal = false) {
  if (refreshing || !context.visible || Date.now() < retryAt) return;
  clearTimeout(refreshTimer);
  refreshing = true;
  try { await Promise.all(CONFIG.collections.filter(name => name !== 'personal' || !draftLoaded || includePersonal).map(read)); failures = 0; if (changed) { render(); changed = false; } if (!draftLoaded) restoreDraft(); if (readFailed) { message('Connected. Your saved changes are up to date.'); readFailed = false; } }
  catch (error) { failures++; readFailed = true; message(error.message); }
  finally {
    refreshing = false;
    if (refreshAgain) {
      refreshAgain = false;
      if (context.visible && Date.now() >= retryAt) { void refresh(); return; }
    }
    scheduleRefresh();
  }
}
async function write(collection, mutation, key = crypto.randomUUID()) {
  let response;
  try { response = await fetch('./_data/' + collection + '/_mutate', { method: 'POST', headers: { 'content-type': 'application/json', 'idempotency-key': key }, body: JSON.stringify(mutation) }); }
  catch { throw new Error('Could not confirm the save. Retry save to keep the same change.'); }
  if (response.status === 409) { await read(collection); render(); const error = new Error('Someone changed this. Review the latest version and try again.'); error.conflict = true; throw error; }
  if (!response.ok) throw new Error(response.status === 401 || response.status === 403 ? 'Access changed. Sign in again to continue.' : 'Could not save. Your change is still here. Try again.');
  return response.json();
}
async function act(collection, mutation) {
  if (busy) return;
  if (draftIntent) { message('Retry your pending private save before choosing something else.'); return; }
  // Keep the exact intent and retry key after a lost response; changing intent gets a new key.
  const signature = JSON.stringify([collection, mutation]);
  if (pending && pending.signature !== signature) { message('Retry your pending change before choosing something else.'); return; }
  pending ||= { signature, key: crypto.randomUUID(), collection, mutation };
  $('retry-change').hidden = true;
  setBusy(true); message('Saving…');
  try { const result = await write(collection, mutation, pending.key); pending = null; await read(collection); render(); message(collection === 'personal' ? 'Saved privately' : 'Saved · visible to this Space'); window.dispatchEvent(new CustomEvent('s4:mutation-saved', {detail:{collection,mutation}})); return result; }
  catch (error) { if (error.conflict) pending = null; message(error.message); }
  finally { setBusy(false); $('retry-change').hidden = !pending; }
}
function roster(records, field, selected) {
  const list = $('people'); if (!list) return;
  list.replaceChildren();
  const participating = records.filter(r => !selected || r.value[field] === selected);
  for (const record of participating) {
    const person = node('span', record.value.name || 'Participant', 'person');
    const initial = node('span', (record.value.name || 'P').slice(0, 1).toUpperCase(), 'initial'); person.prepend(initial); list.append(person);
    const choice = CONFIG.choices.find(([value]) => value === record.value[field]);
    if (choice && !selected) person.append(node('small', choice[1], 'muted'));
  }
}
function renderChoice() {
  const records = (rows.responses || []).filter(r => r.value.target === CONFIG.target), mine = records.find(r => r.value.participant === principal()), choices = $('choices');
  choices.replaceChildren();
  for (const [value, label] of CONFIG.choices) {
    const count = records.filter(r => r.value.choice === value).length;
    const choice = button(label, () => act('responses', { operation: 'upsert', expectedRevision: mine?.revision || 0, value: { target: CONFIG.target, choice: value } }), mine?.value.choice === value ? 'primary choice widget-choice' : 'choice widget-choice');
    choice.dataset.write = ''; choice.dataset.widgetAction = 'response:' + value; choice.setAttribute('aria-pressed', String(mine?.value.choice === value));
    if (CONFIG.kind === 'poll') choice.append(node('span', String(count), 'count'));
    choices.append(choice);
  }
  const going = CONFIG.kind === 'rsvp' ? records.filter(record => record.value.choice === 'going') : undefined;
  $('summary').textContent = going ? going.length + ' going' : records.length ? records.length + (records.length === 1 ? ' response' : ' responses') : 'Be the first to respond';
  roster(going ?? records, 'choice', going ? 'going' : undefined); setBusy(busy);
}
function renderChecklist() {
  const list = $('items'), records = rows.items || []; list.replaceChildren();
  for (const record of records) {
    const item = node('li'), label = node('div', undefined, 'item-label'); item.dataset.record = record.id; label.append(node('strong', record.value.title), node('small', record.value.holderName || 'Up for grabs'));
    const mine = record.value.holder === principal();
    const action = button(mine ? 'Release' : record.value.holder ? 'Taken' : 'I’ll bring it', () => act('items', { operation: mine ? 'release' : 'claim', recordId: record.id, expectedRevision: record.revision, value: {} }), mine ? 'primary' : '');
    action.dataset.write = ''; action.dataset.widgetAction = 'claim:' + record.id; action.disabled = !!record.value.holder && !mine; action.dataset.claimed = action.disabled ? 'true' : 'false';
    const packedLabel = node('label', undefined, 'packed-label'), packed = document.createElement('input');
    packed.dataset.write = ''; packed.dataset.widgetAction = 'packed:' + record.id; packed.dataset.claimed = mine ? 'false' : 'true'; packed.type = 'checkbox'; packed.checked = record.value.packed === true; packed.disabled = !mine || busy; packed.setAttribute('aria-label', 'Packed: ' + record.value.title);
    packed.onchange = () => act('items', {operation:'update',recordId:record.id,expectedRevision:record.revision,value:{title:record.value.title,packed:packed.checked}});
    packedLabel.append(packed); item.append(packedLabel, label, action); list.append(item);
  }
  if (!records.length) list.append(node('li', 'Add something for everyone to bring.', 'muted'));
  $('summary').textContent = records.filter(r => r.value.holder).length + ' of ' + records.length + ' covered'; setBusy(busy);
  document.querySelectorAll('[data-claimed=true]').forEach(el => el.disabled = true);
}
let day = 1, editingStop = null;
const stopsFor = record => {
  const stops = JSON.parse(record?.value.stops || '[]'), ids = new Set();
  const invalid = () => { throw new Error('This day needs its author to repair its saved format. Your private ideas are safe.'); };
  if (!Array.isArray(stops)) invalid();
  for (const stop of stops) {
    if (!stop || typeof stop !== 'object' || !/^[A-Za-z0-9_-]{1,160}$/.test(stop.id) || ids.has(stop.id) || ['title','place','time'].some(field => typeof stop[field] !== 'string')) invalid();
    ids.add(stop.id);
  }
  return stops;
};
function renderItinerary() {
  const openMenus = new Set([...$('stops').querySelectorAll('details[open]')].map(el => el.dataset.stop));
  const dayRecord = (rows.days || []).find(r => r.id === 'day-' + day), list = $('stops');
  list.replaceChildren();
  let stops;
  document.querySelectorAll('[data-day]').forEach(el => el.setAttribute('aria-pressed', String(Number(el.dataset.day) === day)));
  try { stops = stopsFor(dayRecord); $('add-stop').hidden = false; }
  catch (error) { list.append(node('li',error.message)); $('summary').textContent = 'Saved day needs review · ' + CONFIG.timezoneLabel; $('add-stop').hidden = true; return; }
  for (const [index, stop] of stops.entries()) {
    const item = node('li'); item.dataset.stop = stop.id; const info = node('div', undefined, 'item-label'); info.append(node('small', stop.time), node('strong', stop.title), node('small', stop.place));
    const controls = node('div', undefined, 'stop-actions');
    const mine = (rows.attendance || []).find(r => r.value.participant === principal() && r.value.target === stop.id);
    const count = (rows.attendance || []).filter(r => r.value.target === stop.id && r.value.choice === 'joining').length;
    const join = button((mine?.value.choice === 'joining' ? 'Joined' : 'Join') + (count ? ' · ' + count : ''), () => act('attendance', { operation: 'upsert', expectedRevision: mine?.revision || 0, value: { target: stop.id, choice: mine?.value.choice === 'joining' ? 'left' : 'joining' } }), mine?.value.choice === 'joining' ? 'primary' : ''); join.dataset.write = ''; join.dataset.widgetAction = 'join:' + stop.id; controls.append(join);
    const edit = button('Edit', () => { editingStop = { id: stop.id, revision: dayRecord.revision }; $('stop-title').value = stop.title; $('stop-place').value = stop.place; $('stop-time').value = stop.time; $('stop-title').focus(); }); edit.dataset.write = ''; controls.append(edit);
    if (index) { const up = button('Move up', () => { const reordered = [...stops]; [reordered[index-1], reordered[index]] = [reordered[index], reordered[index-1]]; act('days', { operation: 'update', recordId: dayRecord.id, expectedRevision: dayRecord.revision, value: { day: String(day), stops: JSON.stringify(reordered) } }); }); up.dataset.write = ''; controls.append(up); }
    const remove = button('Remove', () => act('days', { operation: 'update', recordId: dayRecord.id, expectedRevision: dayRecord.revision, value: { day: String(day), stops: JSON.stringify(stops.filter(s => s.id !== stop.id)) } })); remove.dataset.write = ''; controls.append(remove);
    const bookmark = button((own('personal')?.value.bookmarks || '').split(',').includes(stop.id) ? 'Saved' : 'Save', () => saveBookmark(stop.id)); bookmark.dataset.write = ''; controls.append(bookmark);
    const more = node('details', undefined, 'stop-menu'), summary = node('summary'); summary.setAttribute('aria-label', 'More for ' + stop.title);
    // WebKit otherwise exposes the summary's text as a second, undersized button.
    const moreLabel = node('span', 'More'); moreLabel.setAttribute('aria-hidden', 'true'); summary.append(moreLabel);
    const menu = node('div', undefined, 'menu-actions'); for (const action of [...controls.children].slice(1)) menu.append(action); more.dataset.stop = stop.id; more.open = openMenus.has(stop.id); more.append(summary, menu); controls.append(more);
    item.append(info, controls); list.append(item);
  }
  if (!stops.length) list.append(node('li', 'Plan your first stop.', 'muted'));
  $('summary').textContent = stops.length + (stops.length === 1 ? ' stop' : ' stops') + ' · ' + CONFIG.timezoneLabel; setBusy(busy);
}
function render() {
  const scroller = document.querySelector('.s4-content'), top = scroller?.scrollTop || 0;
  const active = document.activeElement, key = active?.dataset.widgetAction;
  if (CONFIG.kind === 'checklist') renderChecklist(); else if (CONFIG.kind === 'itinerary') renderItinerary(); else renderChoice();
  document.querySelectorAll('#choices>button,#items li button,#stops li button,#stops summary').forEach(el => { if (!el.dataset.widgetAction) el.dataset.widgetAction = (el.closest('li')?.dataset.stop || el.closest('li')?.dataset.record || 'response') + ':' + (el.textContent || '').replace(/\s*[·0-9].*$/, ''); });
  if (key && !active.isConnected) [...document.querySelectorAll('[data-widget-action]')].find(el => el.dataset.widgetAction === key)?.focus({preventScroll:true});
  if (scroller) scroller.scrollTop = top;
}
function restoreDraft() {
  if (!CONFIG.collections.includes('personal')) return;
  const record = own('personal');
  if ($('draft') && !draftDirty) $('draft').value = record?.value.draft || '';
  draftLoaded = true;
}
async function saveDraft() {
  if (!draftDirty) return;
  if (busy || pending) throw new Error('Finish or retry your pending change before saving the private draft.');
  if (!principal()) throw new Error('Sign in to save your private draft.');
  const mine = own('personal'), value = { draft: $('draft').value, bookmarks: mine?.value.bookmarks || '' };
  if (!draftIntent) draftIntent = { key: crypto.randomUUID(), mutation: { operation: 'upsert', expectedRevision: mine?.revision || 0, value } };
  setBusy(true); $('retry-change').hidden = true; message('Saving privately…');
  try {
    const result = await write('personal', draftIntent.mutation, draftIntent.key);
    draftIntent = null;
    // A checkpoint saves only private acknowledged state, never shared content.
    await read('personal'); draftDirty = $('draft').value !== result.record.value.draft; $('draft-status').textContent = draftDirty ? 'Only you · unsaved' : 'Saved privately'; message(draftDirty ? 'Only you · unsaved' : 'Saved privately'); return result;
  } catch (error) { if (error.conflict) draftIntent = null; throw error; }
  finally { setBusy(false); $('retry-change').hidden = !draftIntent; }
}
async function saveBookmark(id) {
  if (busy) return;
  const mine = own('personal'), bookmarks = new Set((mine?.value.bookmarks || '').split(',').filter(Boolean));
  if (bookmarks.has(id)) bookmarks.delete(id); else bookmarks.add(id);
  const result = await act('personal', { operation: 'upsert', expectedRevision: mine?.revision || 0, value: { draft: $('draft').value, bookmarks: [...bookmarks].join(',') } });
  if (result) message('Saved privately');
}
async function addStop(event, fromDraft = false) {
  event?.preventDefault(); if (busy) return;
  const title = fromDraft ? $('draft').value.trim() : $('stop-title').value.trim(); if (!title) return;
  const record = (rows.days || []).find(r => r.id === 'day-' + day);
  let stops; try { stops = stopsFor(record); } catch (error) { message(error.message); return; }
  const input = fromDraft ? $('draft') : $('stop-title'), edited = fromDraft ? null : editingStop;
  const stopID = edited?.id || input.dataset.intent || crypto.randomUUID(); input.dataset.intent = stopID;
  const stop = { id: stopID, title, place: fromDraft ? '' : $('stop-place').value, time: fromDraft ? '' : $('stop-time').value };
  if (edited && edited.revision !== record?.revision) { message('This day changed. Review the latest stops before editing again.'); editingStop = null; return; }
  for (let attempt = 0; attempt < 3; attempt++) {
    const current = (rows.days || []).find(r => r.id === 'day-' + day), currentStops = stopsFor(current);
    if (!edited && currentStops.some(s => s.id === stop.id)) break;
    const next = edited ? currentStops.map(s => s.id === stop.id ? stop : s) : [...currentStops, stop];
    const result = await act('days', { operation: current ? 'update' : 'append', recordId: 'day-' + day, expectedRevision: current?.revision || 0, value: { day: String(day), stops: JSON.stringify(next) } });
    if (result) { delete input.dataset.intent; if (!fromDraft) { editingStop = null; $('stop-title').value = ''; $('stop-place').value = ''; $('stop-time').value = ''; } break; }
    // Rebase only independent additions after a definitive conflict. Lost responses keep their exact intent.
    if (edited || pending) break;
  }
}
if (CONFIG.kind === 'checklist') $('add-item').onsubmit = async event => {
  event.preventDefault(); const title = $('item-title').value.trim(); if (!title) return;
  const recordId = $('item-title').dataset.intent || crypto.randomUUID(); $('item-title').dataset.intent = recordId;
  const result = await act('items', { operation: 'append', recordId, expectedRevision: 0, value: { title, packed: false } });
  if (result) { $('item-title').value = ''; delete $('item-title').dataset.intent; }
};
if (CONFIG.kind === 'itinerary') {
  document.querySelectorAll('[data-day]').forEach(el => el.onclick = () => { day = Number(el.dataset.day); editingStop = null; renderItinerary(); });
  $('add-stop').onsubmit = event => addStop(event);
  $('draft').oninput = () => { draftDirty = true; $('draft-status').textContent = 'Only you · unsaved'; message('Only you · unsaved'); };
  $('save-draft').onclick = () => saveDraft().catch(error => message(error.message));
  $('publish-draft').onclick = event => addStop(event, true);
}
StudioWidget.setCheckpoint(async () => {
  if (busy || pending || draftIntent) throw new Error('Finish or retry your pending save before closing.');
  if (CONFIG.kind === 'itinerary') { await saveDraft(); if (draftDirty) throw new Error('Your latest private draft is still unsaved.'); }
  if ($('stop-title')?.value.trim() || $('item-title')?.value.trim()) throw new Error('Finish or clear the item you are writing before closing.');
});
window.addEventListener('s4:context', event => {
  const resumed = !context.visible && event.detail.visible;
  context = event.detail; setBusy(busy);
  if (!context.visible) clearTimeout(refreshTimer);
  else if (resumed) refresh(true);
});
document.addEventListener('pointerdown', () => { activeUntil = Date.now() + 20000; scheduleRefresh(); });
document.addEventListener('keydown', () => { activeUntil = Date.now() + 20000; scheduleRefresh(); });
window.addEventListener('s4:mutation-saved', event => {
  if (event.detail.collection === 'items' && event.detail.mutation.operation === 'append' && $('item-title')?.value.trim() === event.detail.mutation.value.title) { $('item-title').value=''; delete $('item-title').dataset.intent; }
  if (event.detail.collection === 'days' && $('stop-title')) {
    const stop = stopsFor({value:event.detail.mutation.value}).find(s => s.id === $('stop-title').dataset.intent);
    if (stop && stop.title === $('stop-title').value.trim()) { $('stop-title').value=''; $('stop-place').value=''; $('stop-time').value=''; delete $('stop-title').dataset.intent; }
    if (stopsFor({value:event.detail.mutation.value}).some(s => s.id === $('draft').dataset.intent)) delete $('draft').dataset.intent;
  }
});
$('retry-change').onclick = () => { if (draftIntent) saveDraft().catch(error => message(error.message)); else if (pending) act(pending.collection, pending.mutation); };
window.addEventListener('s4:datachange', () => {
  if (refreshing) refreshAgain = true;
  else if (Date.now() >= retryAt) refresh();
});
window.addEventListener('online', () => { if (Date.now() >= retryAt) refresh(true); });
refresh().finally(() => StudioWidget.ready());
`;
