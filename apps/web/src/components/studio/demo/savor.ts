import media from "../../../../public/demo/pronto/media.json";
import recipes from "../../../../public/demo/pronto/savor/recipes.json";
import { person, christine, jules } from "./people";

export const SAVOR_WEBSITE_URL = "https://www.savor.cooking/";
export const SAVOR_RECIPES_URL = `${SAVOR_WEBSITE_URL}recipes`;

const escape = (value: string) => value.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");
export const SAVOR_RECIPES = recipes.map((recipe) => ({
  ...recipe,
  image:
    recipe.key === "pizza" ? media.savorPizza : recipe.key === "sandwich" ? media.savorSandwich : media.savorCookie,
}));

/** Official Savor brand assets and published recipe photos; membership figures are invented. */
export const SAVOR_WIDGET_HTML = `<section class="savor-widget">
  <header class="savor-header"><img class="savor-wordmark" src="${media.savorLogo}" alt="Savor"><span>COOK TOGETHER.</span></header>
  <div class="savor-body"><p class="eyebrow">CHRISTINE’S WEEKLY NOTES</p><h1>A few more at the table.</h1>
    <nav class="tabs" aria-label="Membership period"><button data-period="7" aria-pressed="true">This week</button><button data-period="30" aria-pressed="false">This month</button></nav>
    <p id="member-total" class="metric">12 new members</p><div id="member-bars" class="source-bars"></div><p class="muted">168 members altogether. The pizza video brought a few friends along.</p>
    <section class="savor-menu"><div class="savor-menu-heading"><h2>For Saturday’s table</h2><span>3 recipes to try</span></div>
      <img id="savor-recipe-photo" class="savor-recipe-photo" src="${SAVOR_RECIPES[0]!.image}" alt="${escape(SAVOR_RECIPES[0]!.name)}">
      <h3 id="savor-recipe-name">${escape(SAVOR_RECIPES[0]!.name)}</h3>
      <nav class="savor-recipe-tabs" aria-label="Savor recipes">${SAVOR_RECIPES.map((recipe, i) => `<button data-savor-recipe="${recipe.key}" aria-pressed="${i === 0}"><img src="${recipe.image}" alt=""><span>${["Pizza", "Focaccia", "Cookie cake"][i]}</span></button>`).join("")}</nav>
    </section>
    <div class="savor-crew">${[christine, person, jules].map((actor) => `<img src="${actor.avatarUrl}" alt="${actor.name}" title="${actor.name}">`).join("")}<span>Christine, Aaron & Jules<br><small>Thursday’s shoot crew</small></span></div>
  </div></section>`;

export const SAVOR_WIDGET_CSS = `
@font-face{font-family:SavorInconsolata;src:url("${media.savorFont}") format("truetype");font-display:swap}
body:has(.savor-widget){padding:0;background:#fbeac6;color:#201b17;font-family:SavorInconsolata,monospace}
.savor-widget{background:#fbeac6;color:#201b17;min-height:100vh}
.savor-header{padding:22px 24px 18px;background:#5d1614 url("${media.savorPattern}") center/480px;display:flex;align-items:center;justify-content:space-between;gap:20px}
.savor-wordmark{width:135px;max-height:50px;object-fit:contain;filter:brightness(0) invert(94%) sepia(12%) saturate(551%)}
.savor-header>span{font-size:11px;letter-spacing:.12em;color:#fbeac6}
.savor-body{padding:22px}.savor-body .eyebrow{color:#5d1614}.savor-body h1{font-family:Georgia,serif;font-size:31px;line-height:1.08;margin-bottom:20px;font-weight:400}
.savor-body .tabs{background:#fff9eb;border:1px solid #5d161429}.savor-body button{font-family:inherit;color:inherit}.savor-body .tabs button[aria-pressed=true]{background:#5d1614;color:#fff9eb}
.savor-body .metric{font-size:34px;margin:20px 0 10px}.savor-body .source-bars i{background:#545422}.savor-body .muted{color:#5f513d;line-height:1.4}
.savor-menu{border-top:1px dashed #5d161470;margin-top:24px;padding-top:18px}.savor-menu-heading{display:flex;align-items:baseline;justify-content:space-between;gap:8px}.savor-menu-heading h2{font-size:17px;font-weight:500}.savor-menu-heading>span{font-size:12px;color:#6b5b48}
.savor-recipe-photo{width:100%;height:210px;object-fit:cover;border-radius:4px;margin-top:12px}.savor-menu h3{font-size:17px;line-height:1.2;margin:10px 0 12px;font-weight:500}
.savor-recipe-tabs{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}.savor-recipe-tabs button{border:1px solid transparent;background:#fff8e9;border-radius:4px;padding:5px;text-align:left;font-size:12px}.savor-recipe-tabs button[aria-pressed=true]{border-color:#5d1614}.savor-recipe-tabs img{width:100%;height:65px;object-fit:cover;border-radius:2px;display:block;margin-bottom:5px}
.savor-crew{display:flex;align-items:center;margin-top:22px}.savor-crew>img{width:30px;height:30px;object-fit:cover;border:2px solid #fbeac6;border-radius:50%;margin-right:-5px}.savor-crew>span{font-size:12px;margin-left:14px;line-height:1.3}.savor-crew small{color:#6b5b48}
`;

export const SAVOR_WIDGET_JS = `
if(document.getElementById('savor-recipe-photo'))document.querySelectorAll('[data-savor-recipe]').forEach(button=>button.onclick=()=>{
 const picture=button.querySelector('img'),photo=document.getElementById('savor-recipe-photo');photo.src=picture.src;
 const names=${JSON.stringify(Object.fromEntries(SAVOR_RECIPES.map((recipe) => [recipe.key, recipe.name])))};
 photo.alt=names[button.dataset.savorRecipe];document.getElementById('savor-recipe-name').textContent=photo.alt;
 document.querySelectorAll('[data-savor-recipe]').forEach(item=>item.setAttribute('aria-pressed',String(item===button)));
});`;
