// SPDX-License-Identifier: AGPL-3.0-or-later
import type { TelegramWidget } from "@j3-bots/contracts";

// J3 Bots' widget templates (decision 0137): one fixed HTML document per kind,
// which Telegram runs in the message in a sandbox with no network (Widgets,
// **Read** at core.telegram.org/bots/widgets, profile 1). A template holds no
// words of its own: everything it shows, its labels included, comes from the
// message's chat state (`chat_data`, JSON) and, for a live one, from the
// server's answers to its queries. It is drawn with the chat's own palette
// (`--tg-theme-*`) and the system's font, and the bot's color as hex, which
// the state carries for each scheme: a widget takes no `oklch()`,
// `color-mix()` or `@font-face`. Only `<button>` takes taps; a tap's query is
// made in its handler, as Telegram requires.

/**
 * The state every template reads: `c`, the bot's color in the light and the
 * dark scheme, and `l`, the labels it shows in the person's language.
 */
const RUNTIME =
  "var W=window.TelegramWidget||{},D={},R=document.documentElement,Z=document.getElementById('r');" +
  "function P(s){try{var o=JSON.parse(s);return o&&typeof o=='object'?o:{}}catch(e){return{}}}" +
  "function E(t,c,x,p){var e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=String(x);if(p)p.appendChild(e);return e}" +
  "function L(k){return(D.l||{})[k]||''}" +
  "function U(v){v=+v;return isFinite(v)?v:0}" +
  "function N(v){try{return new Intl.NumberFormat(navigator.language).format(v)}catch(e){return String(v)}}" +
  "function T(){var c=D.c||[];R.style.setProperty('--b',(W.colorScheme=='dark'?c[1]:c[0])||'var(--tg-theme-button-color)')}" +
  "function S(){D=P(W.chatData);T();V()}" +
  "function O(t,f){W.onEvent&&W.onEvent(t,f)}";

/**
 * A live template's queries: `Q` asks the server and redraws from its
 * answer, `{x: label}` for a refusal or the fields that changed; `A` asks
 * for the state as the widget starts, which Telegram sends once it is on
 * screen, then while it stays there, at most every 6 s, a second over the
 * 5 s Telegram allows (Widgets, "Requests to the bot").
 */
const QUERIES =
  "var B=0,M='',K=0;" +
  "function Q(d,tap){B=1;if(tap){M='';K=Date.now();V()}" +
  "var p;try{p=W.request(d)}catch(e){B=0;return}" +
  "p.then(function(a){B=0;var o=P(a&&a.result);if(o.x)M=L(o.x);else{M=o.m||'';for(var k in o)if(k!='m')D[k]=o[k]}V()}," +
  "function(){B=0;if(tap)M=L('err');V()})}" +
  "function A(){if(W.isActive!==false&&!B&&Date.now()-K>5500){K=Date.now();Q('s',0)}}" +
  "O('activated',A);setInterval(A,6000);";

const START = "O('chatDataChanged',S);O('themeChanged',T);S();W.ready&&W.ready();";

const STYLE =
  ".h{font-weight:600}.s{color:var(--tg-theme-hint-color);font-size:.87em}" +
  ".row{display:flex;gap:8px}.row>button{flex:1}";

/** A widget's whole document: its style, a root, and its script. */
const page = (style: string, script: string, live: boolean): string =>
  `<style>${STYLE}${style}</style><div id="r"></div>` +
  `<script>${RUNTIME}${live ? QUERIES : ""}${script}${START}${live ? "A();" : ""}</script>`;

/**
 * A routine: its name, when it runs next or that it is paused, how its last
 * run went, and Run now and Pause or Resume. State: `n` its name, `on`
 * whether it runs, `nx` its next run and `lt` its last run's start (ISO, or
 * null), `ls` the words for how its last run went.
 */
const routine = page(
  ".top{display:flex;gap:10px;align-items:center;margin-bottom:6px}" +
    ".ic{width:32px;height:32px;border-radius:8px;background:var(--b);flex:none;display:flex;align-items:center;justify-content:center}" +
    ".ic svg{width:18px;height:18px;fill:none;stroke:#fff;stroke-width:2.2;stroke-linecap:round;stroke-linejoin:round}" +
    "p{margin:0 0 8px}",
  "function H(s){if(!s)return'';var d=(Date.parse(s)-Date.now())/1000,a=Math.abs(d),u='second',v=d;" +
    "if(a>=86400){u='day';v=d/86400}else if(a>=3600){u='hour';v=d/3600}else if(a>=60){u='minute';v=d/60}" +
    "try{return new Intl.RelativeTimeFormat(navigator.language,{numeric:'auto'}).format(Math.round(v),u)}catch(e){return''}}" +
    "function V(){Z.textContent='';var t=E('div','top',null,Z);" +
    "E('div','ic',null,t).innerHTML='<svg viewBox=\"0 0 24 24\"><path d=\"M17 2l3 3-3 3M4 11V9a4 4 0 014-4h12M7 22l-3-3 3-3M20 13v2a4 4 0 01-4 4H4\"/></svg>';" +
    "var w=E('div',null,null,t);E('div','h',D.n,w);" +
    "E('div','s',D.on?(D.nx?L('next')+' · '+H(D.nx):''):L('paused'),w);" +
    "E('p',null,D.lt?D.ls+' · '+H(D.lt):L('never'),Z);if(M)E('p','s',M,Z);" +
    "var r=E('div','row',null,Z),b=E('button',null,L('run'),r);b.disabled=!!B;b.onclick=function(){Q('run',1)};" +
    "var q=E('button',null,L(D.on?'pause':'resume'),r);q.disabled=!!B;q.onclick=function(){Q(D.on?'pause':'resume',1)}}",
  true,
);

/**
 * The first records of an app's collection, each checked or unchecked with
 * a tap. State: `n` the app's name, `s` its counts in words, `k` the records
 * shown as `[id, label, checked]`, `m` the words for those left out.
 */
const app = page(
  "button.it{display:flex;gap:10px;align-items:center;width:100%;background:none;border:0;padding:6px 0;color:inherit;font:inherit;text-align:left}" +
    ".bx{width:20px;height:20px;border-radius:50%;border:2px solid var(--tg-theme-hint-color);flex:none;box-sizing:border-box;display:flex;align-items:center;justify-content:center}" +
    ".on .bx{background:var(--b);border-color:var(--b)}.on .bx:after{content:'';width:5px;height:9px;border:solid #fff;border-width:0 2px 2px 0;transform:translateY(-1px) rotate(45deg)}" +
    ".on .tx{text-decoration:line-through;color:var(--tg-theme-hint-color)}" +
    ".wt .bx{border-color:var(--b);border-right-color:transparent}" +
    ".hd{margin-bottom:4px}p{margin:4px 0 0}",
  "var X='';" +
    "function V(){Z.textContent='';var h=E('div','hd',null,Z);E('div','h',D.n,h);E('div','s',D.s,h);" +
    "(D.k||[]).forEach(function(i){var w=X==i[0]&&B,b=E('button','it'+(i[2]?' on':'')+(w?' wt':''),null,Z);" +
    "E('span','bx',null,b);E('span','tx',i[1],b);" +
    "b.onclick=function(){if(B)return;X=i[0];Q((i[2]?'c0:':'c1:')+i[0],1)}});" +
    "if(D.m)E('p','s',D.m,Z);if(M)E('p','s',M,Z)}",
  true,
);

/**
 * A chart of bars, the largest's value shown, or the one tapped. State: `t`
 * its title, `u` its unit, `b` its bars as `[label, value]`.
 */
const chart = page(
  ".bs{display:flex;gap:4px;align-items:flex-end;height:120px;margin-top:22px}" +
    "button.c{flex:1;height:100%;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;background:none;border:0;padding:0;position:relative;min-width:0}" +
    ".c svg{width:100%;display:block}.c rect{fill:var(--b);fill-opacity:.35}.sel rect{fill-opacity:1}" +
    ".v{position:absolute;font-size:.75em;font-weight:600;color:var(--b);white-space:nowrap}" +
    ".ls{display:flex;gap:4px}.ls span{flex:1;text-align:center;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}",
  "var I=-1;function V(){Z.textContent='';E('div','h',D.t,Z);var b=(D.b||[]).map(function(x){return[x[0],U(x[1])]}),m=0,i;" +
    "for(i=1;i<b.length;i++)if(b[i][1]>b[m][1])m=i;var top=b.length?b[m][1]:0,sel=I<0?m:I;" +
    "var r=E('div','bs',null,Z),l=E('div','ls s',null,Z);" +
    "b.forEach(function(x,j){var c=E('button','c'+(j==sel?' sel':''),null,r),h=top>0?Math.max(2,Math.round(x[1]/top*100)):2;" +
    'c.innerHTML=\'<svg viewBox="0 0 10 \'+h+\'" preserveAspectRatio="none" style="height:\'+h+\'%"><rect width="10" height="\'+h+\'" rx="1.5"/></svg>\';' +
    "if(j==sel){var v=E('span','v',(D.u?D.u+' ':'')+N(x[1]),c);v.style.bottom=h+'%'}" +
    "c.onclick=function(){I=j;V()};E('span',null,x[0],l)})}",
  false,
);

/** Names and their scores, the highest in the bot's color. State: `t`, and `r` as `[name, score]`. */
const scoreboard = page(
  ".g{display:grid;grid-template-columns:repeat(auto-fit,minmax(88px,1fr));gap:8px;margin-top:8px}" +
    ".tl{background:var(--tg-theme-secondary-bg-color);border-radius:10px;padding:8px;text-align:center}" +
    ".sc{font-size:2em;font-weight:700;line-height:1.2;font-variant-numeric:tabular-nums}.top .sc{color:var(--b)}",
  "function V(){Z.textContent='';E('div','h',D.t,Z);var r=D.r||[],m=-Infinity;" +
    "r.forEach(function(x){if(x[1]>m)m=x[1]});var g=E('div','g',null,Z);" +
    "r.forEach(function(x){var t=E('div','tl'+(x[1]==m?' top':''),null,g);E('div','s',x[0],t);E('div','sc',N(x[1]),t)})}",
  false,
);

/**
 * A search's results, each opened on a tap once the person confirms it
 * (`openLink`). State: `t` what was searched, `r` as `[title, url,
 * snippet]`, and the label `open`.
 */
const search = page(
  ".it{display:flex;gap:8px;align-items:center;padding:8px 0;border-top:1px solid var(--tg-theme-section-separator-color)}" +
    ".it>div{flex:1;min-width:0}.it button{flex:none}.it .h,.it .s{overflow-wrap:anywhere}",
  "function V(){Z.textContent='';E('div','h',D.t,Z);var y=E('div',null,null,Z);" +
    "(D.r||[]).forEach(function(x){var i=E('div','it',null,y),w=E('div',null,null,i),u=x[1];" +
    "E('div','h',x[0],w);var o='';try{o=new URL(u).hostname}catch(e){}E('div','s',o+(x[2]?' · '+x[2]:''),w);" +
    "var b=E('button',null,L('open'),i);b.onclick=function(){try{W.openLink(u)}catch(e){}}})}",
  false,
);

/**
 * A sketch of a route through its points, with no map under it: Telegram
 * loads no tiles. State: `t`, `n` a line under it, `f` and `o` the names of
 * its ends, `p` its points projected to a 1000 × 600 box as `[x, y, …]`.
 */
const route = page(
  "svg{display:block;width:100%;height:auto;border-radius:10px;background:var(--tg-theme-secondary-bg-color);margin-bottom:8px}" +
    ".gr{stroke:var(--tg-theme-hint-color);stroke-opacity:.25;stroke-width:3}" +
    ".ln{fill:none;stroke:var(--b);stroke-width:10;stroke-linecap:round;stroke-linejoin:round}" +
    ".a{fill:var(--tg-theme-bg-color);stroke:var(--b);stroke-width:8}.z{fill:var(--b)}" +
    "text{fill:var(--tg-theme-text-color);font-size:44px}",
  "function V(){Z.textContent='';var p=(D.p||[]).map(U),s='',g='',i,n=p.length-p.length%2;" +
    "for(i=0;i<n;i+=2)s+=p[i]+','+p[i+1]+' ';" +
    'for(i=100;i<1000;i+=200)g+=\'<line class="gr" x1="\'+i+\'" y1="-60" x2="\'+i+\'" y2="660"/>\';' +
    'for(i=100;i<600;i+=200)g+=\'<line class="gr" x1="-60" y1="\'+i+\'" x2="1060" y2="\'+i+\'"/>\';' +
    "var v=E('div',null,null,Z);v.innerHTML='<svg viewBox=\"-60 -60 1120 720\">'+g+'<polyline class=\"ln\" points=\"'+s+'\"/>'+" +
    '(n>3?\'<circle class="a" cx="\'+p[0]+\'" cy="\'+p[1]+\'" r="18"/><circle class="z" cx="\'+p[n-2]+\'" cy="\'+p[n-1]+\'" r="22"/>\':\'\')+' +
    '\'<text id="f"/><text id="o"/></svg>\';' +
    "function F(id,x,y,t){var e=v.querySelector('#'+id);if(!t||!e)return;e.textContent=t;e.setAttribute('x',x);e.setAttribute('y',y>300?y-36:y+64);" +
    "e.setAttribute('text-anchor',x>700?'end':x<300?'start':'middle')}" +
    "if(n>3){F('f',p[0],p[1],D.f);F('o',p[n-2],p[n-1],D.o)}" +
    "E('div','h',D.t,Z);if(D.n)E('div','s',D.n,Z)}",
  false,
);

const TEMPLATES: { readonly [K in TelegramWidget["_tag"]]: string } = {
  routine,
  app,
  chart,
  scoreboard,
  search,
  route,
};

/** The HTML Telegram draws a widget of `kind` with. */
export const templateOf = (kind: TelegramWidget["_tag"]): string => TEMPLATES[kind];

/** The kinds that ask the server for their state, and act on a tap. */
export const isLive = (kind: TelegramWidget["_tag"]): boolean =>
  kind === "routine" || kind === "app";
