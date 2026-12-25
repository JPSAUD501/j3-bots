// SPDX-License-Identifier: AGPL-3.0-or-later
import type { LinkState } from "./popupRequest.ts";

// The popup's words, in the languages J3 Bots speaks: English, and
// Brazilian Portuguese for a browser in Portuguese.

interface Strings {
  readonly state: Record<LinkState, string>;
  readonly shared: string;
  readonly noneShared: string;
  readonly share: (site: string) => string;
  readonly cannotShare: string;
  readonly stopSharing: string;
  readonly botsToo: string;
  readonly unlink: string;
  readonly link: string;
  readonly profileName: string;
  readonly profilePlaceholder: string;
  readonly syncTitle: string;
  readonly bookmarks: string;
  readonly history: string;
  readonly tooManyBookmarks: string;
  readonly historyHere: string;
}

const en: Strings = {
  state: {
    connecting: "Reaching J3 Bots…",
    noHost:
      "J3 Bots hasn't set up this browser yet. In J3 Bots, open Settings → Browser → Bring in from another browser and follow the steps for Chrome, Edge and Brave.",
    appClosed: "J3 Bots isn't running on this computer. Open it to keep your sites in step.",
    asking: "Confirm in J3 Bots to link this browser.",
    linked: "Linked with J3 Bots.",
    waiting: "Linked. J3 Bots isn't connected to its server right now.",
    declined: "J3 Bots didn't link this browser.",
    otherProtocol:
      "This J3 Link doesn't match your J3 Bots. Update it from J3 Bots → Settings → Browser → Bring in from another browser.",
    unlinked: "Not linked.",
  },
  shared: "Shared sites",
  noneShared: "No site is shared yet.",
  share: (site) => `Share ${site}`,
  cannotShare: "Open a site's page over https to share it.",
  stopSharing: "Stop sharing",
  botsToo: "A shared site's sign-in is in J3 Bots too, and your bots browse it signed in as you.",
  unlink: "Unlink",
  link: "Link to J3 Bots",
  profileName: "This profile's name in J3 Bots",
  profilePlaceholder: "Work, Personal…",
  syncTitle: "Sync",
  bookmarks: "Bookmarks",
  history: "History",
  tooManyBookmarks: "This browser has more than 20,000 bookmarks, more than J3 Link keeps in sync.",
  historyHere: "Your history stays on this computer.",
};

const ptBR: Strings = {
  state: {
    connecting: "Procurando o J3 Bots…",
    noHost:
      "O J3 Bots ainda não preparou este navegador. No J3 Bots, abra Configurações → Navegador → Trazer de outro navegador e siga os passos para Chrome, Edge e Brave.",
    appClosed: "O J3 Bots não está aberto neste computador. Abra-o para manter seus sites em dia.",
    asking: "Confirme no J3 Bots para vincular este navegador.",
    linked: "Vinculado ao J3 Bots.",
    waiting: "Vinculado. O J3 Bots não está conectado ao servidor agora.",
    declined: "O J3 Bots não vinculou este navegador.",
    otherProtocol:
      "Este J3 Link não combina com o seu J3 Bots. Atualize-o em J3 Bots → Configurações → Navegador → Trazer de outro navegador.",
    unlinked: "Não vinculado.",
  },
  shared: "Sites compartilhados",
  noneShared: "Nenhum site compartilhado ainda.",
  share: (site) => `Compartilhar ${site}`,
  cannotShare: "Abra uma página do site em https para compartilhá-lo.",
  stopSharing: "Parar de compartilhar",
  botsToo:
    "O login de um site compartilhado fica no J3 Bots também, e seus bots navegam nele com a sua conta.",
  unlink: "Desvincular",
  link: "Vincular ao J3 Bots",
  profileName: "Nome deste perfil no J3 Bots",
  profilePlaceholder: "Trabalho, Pessoal…",
  syncTitle: "Sincronizar",
  bookmarks: "Favoritos",
  history: "Histórico",
  tooManyBookmarks:
    "Este navegador tem mais de 20.000 favoritos, mais do que o J3 Link sincroniza.",
  historyHere: "Seu histórico fica neste computador.",
};

/** The words for the browser's language. */
export const stringsFor = (language: string): Strings =>
  language.toLowerCase().startsWith("pt") ? ptBR : en;
