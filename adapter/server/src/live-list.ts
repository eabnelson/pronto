import { liveListRequestSchema } from "@zo-feed/contracts/feed";
import type { Db } from "./db";

// A link authorizes exactly one projection and one idempotent operation. Never return
// the widget snapshot, which includes names, workspace ids and other private metadata.
const target = `from channel_list l join widget w on w.id = l.widget_id
  join channel_chat c on c.id = l.chat_id join post p on p.id = w.post_id and p.space_id = c.space_id
  where l.share_key = $1::uuid and l.expires_at > now()
    and w.type = 'checklist' and w.definition->>'mode' = 'shared'`;

export async function liveList(db: Db, input: unknown) {
  const parsed = liveListRequestSchema.safeParse(input);
  if (!parsed.success) return null;
  const { key, check } = parsed.data;
  const read = {
    sql: `select json_build_object('title', w.definition->>'title', 'items',
      (select coalesce(json_agg(json_build_object('id', item->>'id', 'label', item->>'label',
        'checked', exists(select 1 from widget_answer a where a.widget_id = w.id
                         and a.owner = '*' and a.key = 'check:' || (item->>'id'))) order by n), '[]')
       from jsonb_array_elements(w.definition->'items') with ordinality as i(item,n)
       where item->>'archived' = 'false'))::text as data ${target}`,
    params: [key],
  };
  if (!check) return (await db.run([read]))[0] ?? null;
  const [allowed] = await db.run([
    {
      sql: `select to_json(w.id)::text as data ${target}
          and w.definition->'items' @> jsonb_build_array(jsonb_build_object('id',$2::text,'archived',false))`,
      params: [key, check.itemId],
    },
  ]);
  if (!allowed) return null;
  const [, result] = await db.run([
    {
      sql: `with changed as (
      update widget set revision = revision + 1 where id = $3 and id in (
        select w.id ${target} and w.definition->'items' @> jsonb_build_array(jsonb_build_object('id',$2::text,'archived',false))
      ) returning id
    ) ${
      check.completed
        ? `insert into widget_answer(widget_id, owner, key, value, actor_id)
         select id, '*', 'check:' || $2, '1', 'channel_guest' from changed
         on conflict (widget_id, owner, key) do nothing`
        : `delete from widget_answer where widget_id in (select id from changed) and owner = '*' and key = 'check:' || $2`
    }`,
      params: [key, check.itemId, allowed],
    },
    read,
  ]);
  return result ?? null;
}

export function liveListPage() {
  return new Response(
    `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Shared checklist</title>
<style>
:root{color-scheme:light dark;font:17px system-ui;accent-color:#168060}
body{max-width:32rem;margin:auto;padding:1.5rem}
h1{font-size:1.65rem;margin:.5rem 0;overflow-wrap:anywhere}
p{font-size:.88rem;opacity:.75}
progress{width:100%;height:.55rem;margin-bottom:1rem}
label{display:flex;align-items:center;gap:.85rem;padding:.9rem 0;border-bottom:1px solid #8884;overflow-wrap:anywhere;cursor:pointer}
input{width:1.35rem;height:1.35rem;flex:none}
input:checked+span{text-decoration:line-through;opacity:.55}
</style>
<h1>Shared checklist</h1><p role="status">Connecting…</p><progress value="0"></progress><main></main>
<script>
const key=location.hash.slice(1), main=document.querySelector('main'), info=document.querySelector('p');
const progress=document.querySelector('progress'), pending=new Map();
let busy=false, timer, stopped=false;
async function sync(){
  if(stopped || busy || (document.hidden && !pending.size))return;
  clearTimeout(timer);
  busy=true;
  const first=pending.entries().next().value;
  const check=first && {itemId:first[0],completed:first[1]};
  try {
    const r=await fetch('/live-list',{method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({key,check}),credentials:'omit',redirect:'error',signal:AbortSignal.timeout(10000)});
    if(r.status===404){
      if(check){pending.delete(check.itemId);timer=setTimeout(sync,0);return}
      stopped=true;main.replaceChildren();info.textContent='This link is invalid or expired.';return
    }
    if(!r.ok)throw Error();
    const {title,items}=await r.json();
    if(check && pending.get(check.itemId)===check.completed)pending.delete(check.itemId);
    document.querySelector('h1').textContent=title || 'Shared checklist';
    const done=items.filter(i=>i.checked).length;
    info.textContent=pending.size?'Saving…':done+' of '+items.length+' done · Shared live';
    progress.max=items.length||1;progress.value=done;
    const rows=new Map(Array.from(main.children,row=>[row.dataset.id,row]));
    for(const [index,item] of items.entries()){
      let row=rows.get(item.id);
      if(!row){
        row=document.createElement('label');row.dataset.id=item.id;
        const box=document.createElement('input');box.type='checkbox';
        box.onchange=()=>{pending.set(item.id,box.checked);info.textContent='Saving…';sync()};
        row.append(box,document.createElement('span'));
      }
      rows.delete(item.id);
      if(main.children[index]!==row)main.insertBefore(row,main.children[index]||null);
      row.firstChild.checked=pending.get(item.id)??item.checked;
      if(row.lastChild.textContent!==item.label)row.lastChild.textContent=item.label;
    }
    for(const row of rows.values())row.remove();
  } catch {
    info.textContent=pending.size?'Changes pending · Reconnecting…':'Reconnecting…';
    timer=setTimeout(sync,3000);return;
  } finally {busy=false}
  timer=setTimeout(sync,pending.size?0:1500);
}
document.addEventListener('visibilitychange',sync);sync();
</script></html>`,
    {
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "content-security-policy":
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
      },
    },
  );
}
