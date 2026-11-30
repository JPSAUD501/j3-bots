// SPDX-License-Identifier: AGPL-3.0-or-later
import { decodeLinkView, type LinkView, type PopupRequest } from "./popupRequest.ts";
import { originsOf, shareableSite } from "./sites.ts";
import { stringsFor } from "./strings.ts";

// The popup: where the link stands, the sites shared, a button to share the
// site of the page in front, and Unlink. Sharing asks the browser for access
// to the site, with its own prompt; the service worker shares a site as the
// browser gives access to it, so a prompt that closes the popup still shares.

const words = stringsFor(chrome.i18n.getUILanguage());

const element = <T extends HTMLElement>(id: string, kind: new () => T): T => {
  const found = document.getElementById(id);
  if (!(found instanceof kind)) throw new Error(`The popup has no #${id}.`);
  return found;
};

const state = element("state", HTMLParagraphElement);
const sharing = element("sharing", HTMLElement);
const share = element("share", HTMLButtonElement);
const cannotShare = element("cannot-share", HTMLParagraphElement);
const sharedTitle = element("shared-title", HTMLHeadingElement);
const sites = element("sites", HTMLUListElement);
const none = element("none", HTMLParagraphElement);
const bots = element("bots", HTMLParagraphElement);
const relink = element("relink", HTMLButtonElement);
const unlink = element("unlink", HTMLButtonElement);

sharedTitle.textContent = words.shared;
none.textContent = words.noneShared;
bots.textContent = words.botsToo;
cannotShare.textContent = words.cannotShare;
unlink.textContent = words.unlink;
relink.textContent = words.link;

const ask = async (request: PopupRequest): Promise<LinkView | undefined> => {
  const answer: unknown = await chrome.runtime.sendMessage(request);
  const view = decodeLinkView(answer);
  return view._tag === "Some" ? view.value : undefined;
};

/** The site of the page in front, when it can be shared. */
const siteInFront = async () => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return shareableSite(tab?.url);
};

const draw = async (view: LinkView | undefined) => {
  if (view === undefined) return;
  state.textContent = words.state[view.state];
  const stopped =
    view.state === "unlinked" || view.state === "declined" || view.state === "otherProtocol";
  const reaching = view.state === "connecting" || view.state === "noHost";
  sharing.hidden = stopped || reaching;
  relink.hidden = !(view.state === "unlinked" || view.state === "declined");
  unlink.hidden = stopped || view.state === "noHost";

  sites.replaceChildren(
    ...view.sites.map((site) => {
      const item = document.createElement("li");
      const name = document.createElement("span");
      name.textContent = site;
      const stop = document.createElement("button");
      stop.type = "button";
      stop.className = "quiet";
      stop.textContent = words.stopSharing;
      stop.addEventListener("click", () => void ask({ _tag: "unshare", site }).then(draw));
      item.append(name, stop);
      return item;
    }),
  );
  none.hidden = view.sites.length > 0;

  const site = await siteInFront();
  const canShare = site !== undefined && !view.sites.includes(site);
  share.hidden = !canShare;
  cannotShare.hidden = site !== undefined;
  if (canShare) {
    share.textContent = words.share(site);
    share.onclick = () =>
      void chrome.permissions
        .request({ origins: originsOf(site) })
        .then(() => ask({ _tag: "view" }))
        .then(draw);
  }
};

unlink.addEventListener("click", () => void ask({ _tag: "unlink" }).then(draw));
relink.addEventListener("click", () => void ask({ _tag: "relink" }).then(draw));

void ask({ _tag: "view" }).then(draw);
