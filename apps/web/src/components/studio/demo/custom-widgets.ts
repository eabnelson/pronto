import { people, clara } from "./people";
import { SAVOR_WIDGET_HTML, SAVOR_WIDGET_CSS, SAVOR_WIDGET_JS } from "./savor";
import media from "../../../../public/demo/pronto/media.json";

/** Offline domain interactions inside the production Custom Widget host. */
const tabs = (names: string[]) =>
  `<nav class="tabs" aria-label="Views">${names.map((name, i) => `<button type="button" data-tab="${name}" aria-pressed="${i === 0}">${name}</button>`).join("")}</nav>`;
const panel = (name: string, html: string, hidden = false) =>
  `<section data-panel="${name}"${hidden ? " hidden" : ""}>${html}</section>`;
const metric = (value: string, label: string) => `<p class="metric">${value}</p><p class="muted">${label}</p>`;
const row = (label: string, value: string) => `<li><span>${label}</span><strong>${value}</strong></li>`;
const check = (label: string, done = false) =>
  `<label class="check"><input type="checkbox"${done ? " checked" : ""}>${label}</label>`;
const brand = `<header class="club-heading"><img src="${media.clubLogo}" alt="Lake Park Sports Club"><span>LAKE PARK<br>SPORTS CLUB</span></header>`;
const playerTemplates = people
  .map(
    (person) =>
      `<template id="player-${person.name}"><img class="player-avatar" src="${person.avatarUrl}" alt="${person.name}"></template>`,
  )
  .join("");
const club = (html: string) => `<section class="club">${brand}${html}</section>`;

export const DEMO_CUSTOM_WIDGETS = [
  {
    id: "demo-pairings",
    name: "Lake Park doubles",
    icon: "icon:tennis:green",
    space: "lake-park",
    metric: "Find your partner",
    label: "Lake Park doubles",
    highlights: [
      ["Players", "9"],
      ["Courts", "2"],
      ["Rounds", "2"],
    ],
    html: club(
      `${playerTemplates}<p class="eyebrow">TENNIS · DOUBLES</p><h1>Better together.</h1><nav class="tabs" aria-label="Tournament round"><button data-round="0" aria-pressed="true">Round 1</button><button data-round="1" aria-pressed="false">Round 2</button></nav><div id="pairings" class="courts"></div><label class="field">Your playing partner<select id="partner" aria-label="Your playing partner"></select></label><div id="partner-people" class="selected-partner"></div><p id="pairing-status" class="muted" role="status"></p>`,
    ),
  },
  {
    id: "demo-merch",
    name: "Club merch · stock & sales",
    icon: "icon:shopping:green",
    space: "lake-park",
    metric: "37 left",
    label: "the last club drop",
    highlights: [
      ["Caps", "18 left"],
      ["Tees", "19 left"],
      ["Sales", "$3,172"],
    ],
    html: club(
      `<p class="eyebrow">THE LAST DROP</p><h1>A little club spirit.</h1><nav class="tabs" aria-label="Merchandise"><button data-product="cap" aria-pressed="true">Everyday cap</button><button data-product="tee" aria-pressed="false">Park tee</button></nav><template id="cap-art"><img src="${media.clubCap}" alt="Lake Park navy cap with the white lion embroidered on the front"></template><template id="tee-art"><img src="${media.clubTee}" alt="Lake Park green tee with the white Lake Park Sports Club seal on the chest"></template><div id="product-art" class="product-art"><img src="${media.clubCap}" alt="Lake Park navy cap with the white lion embroidered on the front"></div><label class="field">Size<select id="merch-size" aria-label="Merchandise size"><option value="all">All sizes</option><option>One size</option></select></label><div id="stock-metrics" class="stock-metrics" aria-live="polite"></div><ul id="merch-numbers" class="list"></ul><p class="muted">Product gross profit on sold units, before fees and fulfillment.</p>`,
    ),
  },
  {
    id: "demo-design",
    name: "Design Library",
    icon: "icon:image:purple",
    space: "design",
    metric: "A few good details",
    label: "your design collection",
    highlights: [
      ["References", "4"],
      ["Collections", "Food · Type · Club"],
      ["Notes", "Make it your own"],
    ],
    html: `${tabs(["All", "Food", "Type", "Club"])}<div class="reference-grid"><article data-category="Food"><img src="${media.savorPizza}" alt="Savor’s Grandma-Style Sheet Pan Pizza"><h2>Savor’s sheet-pan pizza</h2><button data-favorite aria-pressed="false">Save favorite</button></article><article data-category="Type"><img src="${media.savorPattern}" alt="Savor’s maroon checkered pattern"><h2>Savor’s recipe-card pattern</h2><button data-favorite aria-pressed="false">Save favorite</button></article><article data-category="Club"><div class="club-art"><img src="${media.clubTee}" alt="Lake Park green tee with the white Lake Park Sports Club seal on the chest"></div><h2>The club seal, in white</h2><button data-favorite aria-pressed="false">Save favorite</button></article><article data-category="Club"><img src="${media.clubWater}" alt="Lake Park Sports Club water pattern"><h2>Water, in motion</h2><button data-favorite aria-pressed="false">Save favorite</button></article></div><label class="field">What caught your eye?<textarea id="design-note" aria-label="Design note" placeholder="A detail to come back to…" maxlength="1000"></textarea></label><button id="save-note">Save note</button><p id="note-status" class="muted" role="status"></p>`,
  },
  {
    id: "demo-savor",
    name: "Savor · members",
    icon: "icon:chart:orange",
    space: "savor",
    metric: "12 new members",
    label: "this week at Savor",
    highlights: [
      ["Recipe video", "6"],
      ["Pop-up interest", "4"],
      ["From friends", "2"],
    ],
    html: SAVOR_WIDGET_HTML,
    css: SAVOR_WIDGET_CSS,
  },
  {
    id: "demo-trip",
    name: "Maine · weekend choices",
    icon: "icon:map:teal",
    space: "travel",
    metric: "A slower weekend",
    label: "Maine & Acadia",
    highlights: [
      ["Carriage roads", "E-bikes"],
      ["Coastal walks", "Saved"],
      ["Hotel credit", "$100"],
    ],
    html: `<p class="eyebrow">MAINE & ACADIA</p><h1>A slower weekend.</h1><p class="muted">Choose a stay. Leave plenty of room for nothing.</p><div class="stay-options"><button data-stay="560" aria-pressed="true"><strong>Harbor guesthouse</strong><span>Simple room · 2 nights · $560</span></button><button data-stay="680" aria-pressed="false"><strong>Garden inn</strong><span>Breakfast included · 2 nights · $680</span></button></div><ul class="list"><li><span>Stay after $100 hotel credit</span><strong id="stay-cost">$460</strong></li>${row("Carriage-road e-bikes", "$80")}${row("Food and coffee", "$220")}${row("Fuel and parking", "$90")}<li><span>Trip total</span><strong id="trip-total">$850</strong></li></ul><p id="trip-buffer" class="muted">$50 left in the $900 trip fund</p>${check("Coastal walk saved", true)}${check("Choose the bike window")}`,
  },
  {
    id: "demo-money",
    name: "Everyday money",
    icon: "icon:coins:green",
    space: "family-budget",
    metric: "$900",
    label: "saved for Maine",
    highlights: [
      ["Monthly plan", "$5,020"],
      ["Hotel credit", "$100 unused"],
      ["Rainy-day savings", "$400/mo"],
    ],
    html: `${tabs(["Plan", "Savings", "Perks"])}${panel("Plan", `${metric("$5,020", "planned this month")}<ul class="list">${row("Rent and bills", "$2,850")}${row("Groceries + transport", "$720")}${row("Meals out", "$300")}${row("Savings + investing", "$1,150")}</ul>`)}${panel("Savings", `${metric("$900", "of $1,200 for Maine")}<progress value="900" max="1200" aria-label="Maine savings: 900 of 1200 dollars"></progress><p class="muted">Emergency savings and investments stay separate.</p>`, true)}${panel("Perks", `${metric("$100", "unused hotel credit")}<p>The Harbor guesthouse option in Maine includes this credit in the comparison.</p>${check("Review the booking conditions")}${check("Use before year-end")}`, true)}`,
  },
  {
    id: "demo-car",
    name: "The Wagoneer · service history",
    icon: "icon:car:amber",
    space: "my-car",
    metric: "142,180 miles",
    label: "and still going",
    highlights: [
      ["Oil + filter", "Done"],
      ["Next up", "Tire rotation"],
      ["Parking ticket", "Paid"],
    ],
    html: `<img class="wide-photo" src="${media.wagoneer1}" alt="Wood-paneled navy Wagoneer"><h1>The Wagoneer.</h1>${metric("142,180", "miles at the last service")}<ul class="list">${row("Oil + filter", "$119.76 · done")}${row("Parking ticket", "$65 · paid")}</ul>${check("Oil and filter changed", true)}${check("Rotate tires before Maine")}${check("Check front brakes")}`,
  },
  {
    id: "demo-home",
    name: "A table for the apartment",
    icon: "icon:home:orange",
    space: "apartment",
    metric: "Room for dinner",
    label: "Greenpoint apartment",
    highlights: [
      ["Oak table", "$280 · 60 in"],
      ["Smaller option", "$220 · 48 in"],
      ["Budget", "$350"],
    ],
    html: `<p class="eyebrow">GREENPOINT APARTMENT</p><h1>Room for dinner.</h1><div class="room-plan" aria-label="Dining table floor plan"><div id="table-shape" style="width:64%">Oak · 60 inches</div></div><div class="stay-options"><button data-table="oak" aria-pressed="true">Oak table · $280 · 60 in</button><button data-table="small" aria-pressed="false">Small table · $220 · 48 in</button></div><p id="table-budget" class="metric">$70 left</p><div class="app-person"><img src="${clara.avatarUrl}" alt="Clara"><span>Clara measured twice.<br><small>$350 furniture budget</small></span></div>${check("Measure the doorway", true)}${check("Confirm the pickup window")}`,
  },
  {
    id: "demo-investing",
    name: "Investment snapshot",
    icon: "icon:chart:green",
    space: "investing",
    metric: "$28,000",
    label: "portfolio snapshot",
    highlights: [
      ["US index", "60%"],
      ["International", "25%"],
      ["Bonds", "15%"],
    ],
    html: `${tabs(["Allocation", "Contributions"])}${panel("Allocation", `${metric("$28,000", "portfolio snapshot")}<div class="allocation" role="img" aria-label="US index 60 percent, international 25 percent, bonds 15 percent"><span style="width:60%"></span><span style="width:25%"></span><span style="width:15%"></span></div><ul class="list">${row("US index", "$16,800 · 60%")}${row("International index", "$7,000 · 25%")}${row("Bond fund", "$4,200 · 15%")}</ul>`)}${panel("Contributions", `${metric("$400", "monthly contribution recorded")}<ul class="list">${row("August", "$400")}${row("September", "$400")}${row("October", "$400")}</ul><p class="muted">Travel and everyday cash are tracked separately.</p>`, true)}`,
  },
];

export const DEMO_WIDGET_CSS = `
.team .team-player,.selected-partner .team-player{display:flex;align-items:center;gap:6px;min-width:0}.court .team{display:grid;gap:8px}.player-avatar{width:23px;height:23px;border-radius:50%;object-fit:cover;flex:none}.selected-partner{display:flex;align-items:center;gap:16px;margin:14px 0}.app-person{display:flex;align-items:center;gap:9px;margin:14px 0;font-size:13px}.app-person img{width:30px;height:30px;object-fit:cover;border-radius:50%}.app-person small{opacity:.65}.product-art>img,.club-art>img{width:100%;height:100%;object-fit:cover;display:block}.product-art{overflow:hidden;border-radius:6px;aspect-ratio:4/3}

:root{color-scheme:light dark;--bg:#fff;--fg:#161616;--muted:#777;--line:#e5e5e5;--fill:#f2f2f2;--blue:#0095f6}
@media(prefers-color-scheme:dark){:root{--bg:#101010;--fg:#f3f5f7;--muted:#aaa;--line:#333;--fill:#262626}}
:root[data-theme=dark]{--bg:#101010;--fg:#f3f5f7;--muted:#aaa;--line:#333;--fill:#262626}:root[data-theme=light]{--bg:#fff;--fg:#161616;--muted:#777;--line:#e5e5e5;--fill:#f2f2f2}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--fg);font:15px/1.45 system-ui,-apple-system,sans-serif}main{padding:18px;max-width:680px;margin:auto}p,h1,h2{margin:0 0 12px}h1{font-size:30px;letter-spacing:-1px;line-height:1.1}h2{font-size:15px;font-weight:600}.metric{font-size:30px;font-weight:600;letter-spacing:-1px;margin:12px 0 0}.muted{color:var(--muted);font-size:12px}.eyebrow{font-size:10px;letter-spacing:1.5px;font-weight:600;margin-top:16px}.tabs{display:flex;gap:4px;flex-wrap:wrap;border-bottom:1px solid var(--line);margin:12px 0 16px;padding-bottom:8px}.tabs button{flex:1;background:none;padding:8px;font-size:13px}.tabs button[aria-pressed=true],button[aria-pressed=true]{background:var(--fill);font-weight:600}button,input,select,textarea{font:inherit}button{border:0;border-radius:10px;background:var(--fill);color:var(--fg);padding:10px 12px;min-height:44px;cursor:pointer}button:focus-visible,input:focus-visible,select:focus-visible,textarea:focus-visible{outline:2px solid var(--blue);outline-offset:2px}.list{padding:0;list-style:none;margin:12px 0}.list li{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line);font-size:13px}.list strong{font-weight:600;text-align:right}.check{display:flex;align-items:center;gap:10px;min-height:44px;padding:6px 0}.check:has(:checked){color:var(--blue)}input[type=checkbox]{width:20px;height:20px;accent-color:var(--blue)}.field{display:grid;gap:6px;margin:14px 0;font-size:12px}select,textarea{width:100%;max-width:100%;min-height:44px;padding:9px;border:1px solid var(--line);border-radius:8px;color:var(--fg);background:var(--bg)}textarea{resize:vertical;min-height:70px}progress{width:100%;height:8px;accent-color:var(--blue);margin:18px 0}[hidden]{display:none!important}.club{--bg:#f4f0e6;--fg:#075137;--fill:#e5ede5;--line:#b4c7ba;--blue:#094d9e;--muted:#526b5c;background:var(--bg);color:var(--fg);padding:20px;border-radius:12px;font-family:Arial,Helvetica,sans-serif}.club h1{font-family:Impact,'Arial Narrow',Arial,sans-serif;font-size:38px;font-weight:400;color:#094d9e;letter-spacing:-.8px}.club-heading{display:flex;align-items:center;gap:10px;padding-bottom:14px;border-bottom:1px solid var(--line);font-size:9px;letter-spacing:1.5px}.club-heading img{width:36px;height:36px;object-fit:contain}.courts{display:grid;grid-template-columns:1fr 1fr;gap:10px}.court{border:1px solid var(--line);border-top:5px solid #006442;padding:10px;font-size:12px}.court h2{color:#094d9e}.team{padding:8px 0}.team+ .team{border-top:1px dashed var(--line)}.team span{display:block}.product-art{background:#e5ede5;border-radius:8px}.product-art svg{display:block;width:100%;height:145px}.stock-metrics{display:flex;gap:24px;padding:12px 0}.stock-metrics strong{display:block;font-size:26px}.stock-metrics span{font-size:11px;color:var(--muted)}.reference-grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}.reference-grid article{min-width:0}.reference-grid img,.type-art,.club-art{display:block;width:100%;height:150px;object-fit:cover;border-radius:8px;margin-bottom:8px}.reference-grid h2{font-size:12px;margin-bottom:6px}.reference-grid button{width:100%;font-size:12px}.type-art{padding:12px;background:#f4f0e6;color:#094d9e;font:900 28px/.95 Arial,sans-serif;letter-spacing:-1px}.club-art{background:#e6edf6}.club-art svg{width:100%;height:100%}.savor-mark{color:#b6432f;font:bold 42px Georgia,serif;letter-spacing:-2px;padding-bottom:14px}.savor-mark span{display:block;font:9px system-ui,sans-serif;letter-spacing:2px;margin-top:6px}.source-bars>div{margin:16px 0}.source-bars label{display:flex;justify-content:space-between;margin-bottom:6px;font-size:13px}.source-bars i{display:block;height:16px;background:#c75b3e;border-radius:3px}.stay-options{display:grid;gap:8px;margin:16px 0}.stay-options button{display:grid;gap:4px;text-align:left;border:1px solid var(--line)}.stay-options button[aria-pressed=true]{border-color:var(--blue);color:var(--blue)}.stay-options span{font-size:12px}.wide-photo{width:100%;aspect-ratio:4/3;object-fit:cover;border-radius:10px;margin-bottom:16px}.room-plan{height:180px;background:#e9e3d9;border:6px solid #b5a693;display:flex;align-items:center;justify-content:center;margin:18px 0;color:#513b28}.room-plan>div{border-radius:45%;height:85px;background:#b78e61;display:grid;place-items:center;font-size:12px;box-shadow:0 12px 0 -7px #8a745b}.allocation{display:flex;gap:3px;height:44px;margin:20px 0}.allocation span{background:#487661;border-radius:4px}.allocation span:nth-child(2){background:#7c9eb2}.allocation span:nth-child(3){background:#cfb07b}@media(min-width:600px){main{padding:28px}.metric{font-size:36px}.reference-grid img,.type-art,.club-art{height:220px}.club{padding:28px}}@media(max-width:350px){.courts{grid-template-columns:1fr}.club{padding:12px}.club h1{font-size:32px}.reference-grid{gap:10px}}
`;

export const DEMO_WIDGET_JS = String.raw`
const $=id=>document.getElementById(id);
document.querySelectorAll('[data-tab]').forEach(button=>button.addEventListener('click',()=>{const nav=button.parentElement;nav.querySelectorAll('[data-tab]').forEach(b=>b.setAttribute('aria-pressed',String(b===button)));const panels=document.querySelectorAll('[data-panel]');if(panels.length)panels.forEach(p=>p.hidden=p.dataset.panel!==button.dataset.tab);else document.querySelectorAll('[data-category]').forEach(p=>p.hidden=button.dataset.tab!=='All'&&p.dataset.category!==button.dataset.tab)}));
document.querySelectorAll('[data-favorite]').forEach(button=>button.onclick=()=>{const saved=button.getAttribute('aria-pressed')!=='true';button.setAttribute('aria-pressed',String(saved));button.textContent=saved?'Favorited':'Save favorite'});
if($('save-note'))$('save-note').onclick=()=>{$('note-status').textContent=$('design-note').value.trim()?'Note saved':'Add a note first'};
if($('pairings')){
 const player=name=>{const span=document.createElement('span');span.className='team-player';if(name!==null){const template=document.getElementById('player-'+name);if(template)span.append(template.content.firstElementChild.cloneNode(true))}const label=document.createElement('span');label.textContent=name===null?'Needs a partner':name==='Aaron'?'You':name;span.append(label);return span};
 let round=0;const roster=['John','Dev','Clara','Jules','Aaron','Dad','Mom','Priya','Christine'];
 const rounds=[[['John','Dev'],['Clara','Jules'],['Aaron',null],['Dad','Mom']],[['Aaron','John'],['Dev','Priya'],['Clara','Mom'],['Jules','Dad']]];
 function render(){const pairs=rounds[round],available=roster.filter(name=>!pairs.flat().includes(name));$('pairings').replaceChildren();for(let court=0;court<2;court++){const card=document.createElement('section');card.className='court';const title=document.createElement('h2');title.textContent='Court '+(court+1);card.append(title);for(const pair of pairs.slice(court*2,court*2+2)){const team=document.createElement('div');team.className='team';for(const name of pair)team.append(player(name));card.append(team)}$('pairings').append(card)}const mine=pairs.find(pair=>pair.includes('Aaron')),partner=mine.find(name=>name!=='Aaron');$('partner-people').replaceChildren(player('Aaron'),player(partner??null));$('partner').replaceChildren();for(const name of [null,...new Set([partner,...available].filter(Boolean))]){const option=document.createElement('option');option.value=name||'';option.textContent=name||'Choose a partner';option.selected=name===partner;$('partner').append(option)}$('pairing-status').textContent=available.length?available.join(' and ')+' available':'Everyone has a partner';document.querySelectorAll('[data-round]').forEach(b=>b.setAttribute('aria-pressed',String(Number(b.dataset.round)===round)))}
 document.querySelectorAll('[data-round]').forEach(b=>b.onclick=()=>{round=Number(b.dataset.round);render()});$('partner').onchange=()=>{const pair=rounds[round].find(p=>p.includes('Aaron'));pair[pair.indexOf('Aaron')===0?1:0]=$('partner').value||null;render()};render();
}
if($('merch-size')){
 const products={cap:{made:80,sold:62,cost:12,price:30,sizes:{'One size':18}},tee:{made:60,sold:41,cost:14,price:32,sizes:{XS:2,S:4,M:6,L:5,XL:2}}};let product='cap';const money=n=>'$'+n.toLocaleString('en-US');
 function render(){const p=products[product],size=$('merch-size').value,remaining=size==='all'?p.made-p.sold:p.sizes[size];$('stock-metrics').replaceChildren();for(const [value,label]of[[remaining,size==='all'?'left in stock':size+' left'],[p.sold,'sold · all sizes']]){const box=document.createElement('div'),strong=document.createElement('strong'),small=document.createElement('span');strong.textContent=value;small.textContent=label;box.append(strong,small);$('stock-metrics').append(box)}$('merch-numbers').replaceChildren();for(const [label,value]of[['Unit cost',money(p.cost)],['Production spend',money(p.made*p.cost)],['Sales · all sizes',money(p.sold*p.price)],['Product gross profit',money(p.sold*(p.price-p.cost))]]){const li=document.createElement('li'),span=document.createElement('span'),strong=document.createElement('strong');span.textContent=label;strong.textContent=value;li.append(span,strong);$('merch-numbers').append(li)}}
 document.querySelectorAll('[data-product]').forEach(b=>b.onclick=()=>{product=b.dataset.product;document.querySelectorAll('[data-product]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('product-art').innerHTML=$(product+'-art').innerHTML;$('merch-size').replaceChildren();for(const value of ['all',...Object.keys(products[product].sizes)]){const o=document.createElement('option');o.value=value;o.textContent=value==='all'?'All sizes':value;$('merch-size').append(o)}render()});$('merch-size').onchange=render;render();
}
if($('member-bars')){function render(days){const values=days==='7'?[6,4,2]:[19,12,7];$('member-total').textContent=values.reduce((a,b)=>a+b,0)+' new members';$('member-bars').replaceChildren();values.forEach((value,i)=>{const box=document.createElement('div'),label=document.createElement('label'),name=document.createElement('span'),count=document.createElement('strong'),bar=document.createElement('i');name.textContent=['Recipe video','Pop-up interest','From friends'][i];count.textContent=value;label.append(name,count);bar.style.width=(value/Math.max(...values)*100)+'%';box.append(label,bar);$('member-bars').append(box)})}document.querySelectorAll('[data-period]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-period]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));render(b.dataset.period)});render('7')}
document.querySelectorAll('[data-stay]').forEach(b=>b.onclick=()=>{const lodging=Number(b.dataset.stay)-100,total=lodging+390;document.querySelectorAll('[data-stay]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('stay-cost').textContent='$'+lodging;$('trip-total').textContent='$'+total;$('trip-buffer').textContent=total<=900?'$'+(900-total)+' left in the $900 trip fund':'$'+(total-900)+' above the current $900 trip fund'});
document.querySelectorAll('[data-table]').forEach(b=>b.onclick=()=>{const oak=b.dataset.table==='oak';document.querySelectorAll('[data-table]').forEach(x=>x.setAttribute('aria-pressed',String(x===b)));$('table-shape').style.width=oak?'64%':'51%';$('table-shape').textContent=oak?'Oak · 60 inches':'Small · 48 inches';$('table-budget').textContent=oak?'$70 left':'$130 left'});
${SAVOR_WIDGET_JS}
window.addEventListener('message',event=>{if(event.source!==parent||event.data?.type!=='s4:demo-context')return;const theme=event.data.context.appearance;if(theme==='dark'||theme==='light')document.documentElement.dataset.theme=theme});
`;
