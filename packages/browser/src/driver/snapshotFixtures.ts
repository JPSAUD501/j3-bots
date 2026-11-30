// SPDX-License-Identifier: AGPL-3.0-or-later
/**
 * Pages shaped like the ones a bot reads, for the snapshot's tests: the
 * nested wrappers, blank text and repeated labels that framework markup
 * leaves behind. Every name and figure in them is made up.
 */

const wrap = (depth: number, inner: string): string =>
  depth === 0 ? inner : `<div class="w${depth}">\n  ${wrap(depth - 1, inner)}\n</div>`;

const products = [
  ["Cedar desk lamp", "34.90"],
  ["Linen throw", "48.00"],
  ["Stoneware mug set", "27.50"],
  ["Walnut serving board", "39.00"],
  ["Wool floor cushion", "62.00"],
  ["Brass wall hook", "12.40"],
  ["Rattan basket", "29.90"],
  ["Glass carafe", "21.00"],
  ["Oak side table", "119.00"],
  ["Cotton napkins", "16.00"],
  ["Ceramic planter", "24.50"],
  ["Copper kettle", "74.00"],
];

const productCard = ([name, price]: ReadonlyArray<string>, i: number) =>
  wrap(
    3,
    `<article class="card">
      <div class="media"><div class="frame"><img src="/p${i}.png" alt="${name}"></div></div>
      <div class="body">
        <div class="title"><h3><a href="/p/${i}"><span>${name}</span></a></h3></div>
        <div class="meta"><span> </span><div><span class="price">$${price}</span></div><span>&nbsp;</span></div>
        <div class="rating"><div><span>4.${i % 10} out of 5</span></div></div>
        <div class="actions"><div><button aria-label="Add to cart"><span>Add to cart</span></button></div>
          <div><button aria-label="Save ${name}"><span><svg width="16" height="16"></svg></span></button></div></div>
      </div>
    </article>`,
  );

const navLinks = ["Home", "New in", "Living", "Kitchen", "Bedroom", "Outdoor", "Sale"];

/** A shop's listing: a header, filters and a grid of product cards. */
const shop = `<title>Larkspur Home: Living</title>
<div id="root"><div class="app"><div class="layout">
  <header><div class="bar"><div class="inner">
    <div class="logo"><a href="/"><span>Larkspur Home</span></a></div>
    <nav aria-label="Main"><div><ul>${navLinks
      .map(
        (link) => `<li><div><a href="/${link.toLowerCase()}"><span>${link}</span></a></div></li>`,
      )
      .join("\n")}</ul></div></nav>
    <div class="search"><div><form role="search"><div><input type="search" placeholder="Search" aria-label="Search"></div>
      <div><button><span>Search</span></button></div></form></div></div>
    <div class="cart"><div><a href="/cart"><span>Cart</span> <span>(0)</span></a></div></div>
  </div></div></header>
  <main><div class="page"><div class="content">
    <div class="crumbs"><div><a href="/">Home</a> <span>/</span> <span>Living</span></div></div>
    <div class="head"><div><h1><span>Living</span></h1></div><div><p><span>   </span><span>48 items</span></p></div></div>
    <div class="filters"><div><div><label><input type="checkbox"> <span>In stock</span></label></div>
      <div><label>Sort by <select><option>Featured</option><option>Price, low to high</option></select></label></div></div></div>
    <div class="grid"><div class="row">${products.map(productCard).join("\n")}</div></div>
    <div class="more"><div><div><button><span>Load more</span></button></div></div></div>
  </div></div></main>
  <footer><div><div><p><span>Larkspur Home is a made-up shop.</span></p></div></div></footer>
</div></div></div>`;

const sections = [
  "Getting started",
  "Installing",
  "Your first project",
  "Configuration",
  "Plugins",
  "Deploying",
  "Troubleshooting",
  "Reference",
];

/** A documentation page: a sidebar of links, an article and a table of contents. */
const docs = `<title>Configuration · Quillwork docs</title>
<div id="__next"><div class="shell"><div class="columns">
  <aside><div class="sidebar"><div class="scroll"><div>${sections
    .map(
      (section, s) =>
        `<div class="group"><div class="label"><div><span>${section}</span></div></div><div><ul>${[
          1, 2, 3, 4,
        ]
          .map(
            (n) =>
              `<li><div><div><a href="/docs/${s}/${n}"><div><span>${section} part ${n}</span></div></a></div></div></li>`,
          )
          .join("")}</ul></div></div>`,
    )
    .join("\n")}</div></div></div></aside>
  <main><div class="article"><div class="prose"><article>
    <div><h1><span>Configuration</span></h1></div>
    ${[1, 2, 3, 4, 5]
      .map(
        (
          n,
        ) => `<div><div><h2 id="s${n}"><a href="#s${n}" aria-label="Link to Option group ${n}">#</a> <span>Option group ${n}</span></h2></div>
      <div><p><span>Each option in group ${n} sets how Quillwork reads your files. </span><span> </span><span>Set it in the project file.</span></p></div>
      <div><div class="code"><div><pre><code>option_${n} = true</code></pre></div><div><button aria-label="Copy"><span>Copy</span></button></div></div></div></div>`,
      )
      .join("\n")}
  </article></div></div></main>
  <nav aria-label="On this page"><div><div><span>On this page</span></div><ul>${[1, 2, 3, 4, 5]
    .map((n) => `<li><div><a href="#s${n}"><span>Option group ${n}</span></a></div></li>`)
    .join("")}</ul></div></nav>
</div></div></div>`;

const settingsFields = [
  ["Display name", "text"],
  ["Email", "email"],
  ["Phone", "tel"],
  ["Website", "url"],
  ["City", "text"],
  ["Postal code", "text"],
];

/** An account's settings: a form of fields, switches and an embedded frame. */
const settings = `<title>Settings · Pebble</title>
<div id="app"><div><div class="page">
  <div><div><h1><span>Settings</span></h1></div></div>
  <div class="tabs"><div role="tablist"><div><button role="tab" aria-selected="true"><span>Profile</span></button></div>
    <div><button role="tab"><span>Notifications</span></button></div><div><button role="tab"><span>Billing</span></button></div></div></div>
  <form><div class="sections">
    <div class="section"><div><div><h2><span>Profile</span></h2></div>${settingsFields
      .map(
        ([label, type], i) =>
          `<div class="field"><div><div><label for="f${i}"><span>${label}</span></label></div><div><div><input id="f${i}" type="${type}"></div></div><div><span> </span></div></div></div>`,
      )
      .join("\n")}</div></div>
    <div class="section"><div><div><h2><span>Notifications</span></h2></div>${[
      "Weekly summary",
      "Mentions",
      "Replies",
      "Product news",
    ]
      .map(
        (label) =>
          `<div class="row"><div><div><span>${label}</span></div><div><div><button role="switch" aria-checked="false" aria-label="${label}"><span><span></span></span></button></div></div></div></div>`,
      )
      .join("\n")}</div></div>
    <div class="section"><div><div><h2><span>Support</span></h2></div><div><div>
      <iframe title="Support chat" srcdoc="<div><div><p><span>Hi, how can we help?</span></p></div><div><input aria-label='Message'><button><span>Send</span></button></div></div>"></iframe>
    </div></div></div></div>
    <div class="footer"><div><div><button type="button"><span>Cancel</span></button></div><div><button><span>Save changes</span></button></div></div></div>
  </div></form>
</div></div></div>`;

const posts = [
  ["Mara Lind", "Finished the trail map for the north ridge. Feedback welcome."],
  ["Tomas Reyes", "The community garden opens on Saturday at nine."],
  ["Ines Okafor", "Looking for a second-hand bike pump, anyone?"],
  ["Lee Andersen", "Photos from the river cleanup are up."],
  ["Sami Kovac", "The library extended its hours for the exam weeks."],
  ["Noor Haddad", "Lost: a blue umbrella near the station."],
  ["Pia Moreau", "The choir needs two more tenors."],
  ["Ravi Shah", "Free seedlings on the corner of Elm and Fifth."],
];

/** A social feed: posts with authors, times, actions and repeated labels. */
const feed = `<title>Neighbours · Commons</title>
<div id="root"><div><div class="feed"><div>
  <div><div><h1><span>Neighbours</span></h1></div><div><div><textarea aria-label="Write a post" placeholder="Write a post"></textarea></div><div><button><span>Post</span></button></div></div></div>
  ${posts
    .map(
      (
        [author, text],
        i,
      ) => `<div class="post"><div><div><div class="who"><div><a href="/u/${i}"><div><img src="/a${i}.png" alt=""></div></a></div>
      <div><div><a href="/u/${i}"><span><span>${author}</span></span></a></div><div><a href="/post/${i}"><span>${i + 1}h</span></a></div></div></div>
      <div class="text"><div><div><span>${text}</span></div></div></div>
      <div class="actions"><div><div role="button" tabindex="0" aria-label="Like"><div><span>Like</span></div></div>
        <div role="button" tabindex="0" aria-label="Reply"><div><span>Reply</span></div></div>
        <div role="button" tabindex="0" aria-label="Share"><div><span>Share</span></div></div></div></div>
    </div></div></div>`,
    )
    .join("\n")}
</div></div></div></div>`;

/** The pages by their path. */
export const SNAPSHOT_FIXTURES: Readonly<Record<string, string>> = {
  "/shop": shop,
  "/docs": docs,
  "/settings": settings,
  "/feed": feed,
};
