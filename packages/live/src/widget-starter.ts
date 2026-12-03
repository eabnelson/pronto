/**
 * The complete small Custom Widget in the authoring guide: a shared list where
 * signed-in people in the Space add ideas, each shown with who added it. It
 * uses only the documented runtime: relative App data URLs, a retained retry
 * key, StudioWidget.ready(), s4:context and s4:datachange.
 */
export const CUSTOM_WIDGET_STARTER = {
  name: "Weekend ideas",
  kind: "app",
  access: "authenticated",
  content: {
    description: "Add an idea for the weekend and see everyone's",
    icon: "💡",
    html: `<main>
  <h1>Weekend ideas</h1>
  <ul id="ideas" class="s4-content" aria-live="polite"></ul>
  <form id="add" class="s4-actions">
    <input name="idea" aria-label="Your idea" placeholder="Add an idea" maxlength="140" required>
    <button type="submit">Add</button>
  </form>
  <p id="status" role="status"></p>
</main>`,
    css: `main{display:flex;flex-direction:column;gap:12px;height:100%}
:root[data-s4-presentation=inline] h1{display:none}
h1{margin:0;font-size:20px}
ul{margin:0;padding:0;list-style:none;min-height:0;flex:1;overflow-y:auto}
li{padding:8px 0;border-bottom:1px solid var(--s4-line)}
li small{color:var(--s4-muted)}
form{display:flex;gap:8px}form input{flex:1;min-width:0}
#status{margin:0;min-height:18px;font-size:13px;color:var(--s4-muted)}`,
    javascript: `const list = document.getElementById('ideas');
const form = document.getElementById('add');
const status = document.getElementById('status');
let visible = StudioWidget.context.visible;
let pending = null; // { key, text } until the server acknowledges that save
let loading = null, again = false, revision = -1n;

async function load() {
  const response = await fetch('./_data/ideas');
  if (!response.ok) throw new Error('Sign in with access to this Space to see ideas.');
  const result = await response.json();
  // A read that started before a newer one finished never overwrites it.
  const current = BigInt(result.revision || 0);
  if (current < revision) return;
  revision = current;
  list.replaceChildren(...result.records.map(record => {
    const item = document.createElement('li');
    item.textContent = record.value.text + ' ';
    if (record.value.name) item.append(Object.assign(document.createElement('small'), { textContent: record.value.name }));
    return item;
  }));
}

// At most one read in flight; a request during it reads once more afterwards.
function refresh() {
  if (loading) { again = true; return loading; }
  loading = load().finally(() => {
    loading = null;
    if (again) { again = false; refresh().catch(() => {}); }
  });
  return loading;
}

form.addEventListener('submit', async event => {
  event.preventDefault();
  // Retrying an uncertain save resends that same idea with the same key, so it is added once.
  pending ??= { key: crypto.randomUUID(), text: form.elements.idea.value.trim() };
  const { key, text } = pending;
  status.textContent = 'Saving…';
  let response;
  try {
    response = await fetch('./_data/ideas/_mutate', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'idempotency-key': key },
      body: JSON.stringify({ operation: 'append', recordId: key, expectedRevision: 0, value: { text } }),
    });
  } catch {
    response = null;
  }
  if (!response || response.status >= 500) {
    status.textContent = 'Could not confirm saving “' + text + '”. Tap Add to retry it.';
    return;
  }
  pending = null;
  if (!response.ok) { status.textContent = response.status === 401 || response.status === 403 ? 'Sign in to add ideas.' : 'Could not save that idea.'; return; }
  // Keep anything typed since; it is the next idea, saved with its own key.
  if (form.elements.idea.value.trim() === text) form.reset();
  status.textContent = '';
  await refresh().catch(error => { status.textContent = error.message; });
});

window.addEventListener('s4:context', event => { visible = event.detail.visible; if (visible) refresh().catch(() => {}); });
window.addEventListener('s4:datachange', () => { if (visible) refresh().catch(() => {}); });
setInterval(() => { if (visible) refresh().catch(() => {}); }, 30000);
refresh().catch(error => { status.textContent = error.message; }).finally(() => StudioWidget.ready());`,
    data: {
      collections: [
        {
          name: "ideas",
          description: "Ideas people in the Space added, with who added each.",
          audience: "space",
          operations: ["read", "append"],
          maxRecords: 200,
          writePolicy: { kind: "shared", principalField: "author", nameField: "name" },
          fields: [
            { name: "text", type: "string", required: true, maxLength: 140, description: "The idea." },
            { name: "author", type: "string", description: "Verified principal who added it; set by the server." },
            { name: "name", type: "string", description: "Display name of who added it; set by the server." },
          ],
        },
      ],
    },
  },
} as const;
