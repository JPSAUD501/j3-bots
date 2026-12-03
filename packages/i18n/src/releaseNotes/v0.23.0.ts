// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.23.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const oneLook: Feature = {
  title: {
    en: "The theme you pick stays, on every device",
    "pt-BR": "O tema que você escolhe fica, em todos os dispositivos",
  },
  body: [
    {
      en: "The theme and the light, dark or system look you pick now show on every device of yours: the computer, the phone and each address of your server. Pick on one, and the others change at once. Apply theme under a bot’s message does the same. A pick made offline waits on the device, even if you close the app, and reaches the others once it’s back online.",
      "pt-BR":
        "O tema e o visual claro, escuro ou do sistema que você escolhe agora aparecem em todos os seus dispositivos: o computador, o celular e cada endereço do seu servidor. Escolha em um, e os outros mudam na hora. Aplicar tema, embaixo da mensagem de um bot, faz o mesmo. Uma escolha feita sem internet espera no dispositivo, mesmo se você fechar o app, e chega aos outros quando ele voltar a se conectar.",
    },
    {
      en: "On Android, dark stays dark: the app no longer goes back to light when you leave it with Back and open it again. In the desktop app, the browser’s windows and your apps’ windows change with the rest, and no longer show the old colors as they resize.",
      "pt-BR":
        "No Android, o escuro continua escuro: o app não volta mais para o claro quando você sai dele com Voltar e abre de novo. No app para computador, as janelas do navegador e dos seus apps mudam junto com o resto, e não mostram mais as cores antigas ao mudar de tamanho.",
    },
  ],
  where: {
    en: "Settings → Appearance.",
    "pt-BR": "Configurações → Aparência.",
  },
  pulls: [553, 560],
};

const pageKeys: Feature = {
  title: {
    en: "Sites keep their own shortcuts, and more of Chrome’s keys",
    "pt-BR": "Os sites ficam com os seus atalhos, e mais teclas do Chrome",
  },
  body: [
    {
      en: "In the desktop app’s browser, a page hears a shortcut first, as in Chrome: a site that saves your work with Ctrl+S or has its own find on Ctrl+F does its own. Opening and closing tabs and windows, reopening a tab and Ctrl+Tab stay the browser’s.",
      "pt-BR":
        "No navegador do app para computador, a página ouve um atalho primeiro, como no Chrome: um site que salva o seu trabalho com Ctrl+S ou tem a própria busca no Ctrl+F faz a dele. Abrir e fechar abas e janelas, reabrir uma aba e Ctrl+Tab continuam sendo do navegador.",
    },
    {
      en: "Ctrl+PgDn and Ctrl+PgUp move between tabs (also ⌥⌘→ and ⌥⌘← on a Mac), Alt+D and F6 go to the address, and Ctrl+Shift+R reloads a page from the network. In the address, Alt+Enter (⌘Return on a Mac) opens it in a new tab, and Ctrl+Enter makes a word a .com site.",
      "pt-BR":
        "Ctrl+PgDn e Ctrl+PgUp passam de uma aba para outra (também ⌥⌘→ e ⌥⌘← no Mac), Alt+D e F6 vão para o endereço, e Ctrl+Shift+R recarrega a página direto da rede. No endereço, Alt+Enter (⌘Return no Mac) abre numa aba nova, e Ctrl+Enter transforma uma palavra num site .com.",
    },
  ],
  where: {
    en: "The keyboard, in the desktop app’s browser.",
    "pt-BR": "O teclado, no navegador do app para computador.",
  },
  pulls: [533],
};

const sentFrom: Feature = {
  title: {
    en: "Your bots know where you wrote from",
    "pt-BR": "Os seus bots sabem de onde você escreveu",
  },
  body: [
    {
      en: "Each message you send tells its bot where you sent it from: the phone app, the computer app or its quick access, a browser, a reply to a notification on your phone, or Telegram, and which of your devices, by the name you gave it. Write “open this here” on your computer, and the bot uses that computer, when it can reach it. You see nothing new: only your bots read it.",
      "pt-BR":
        "Cada mensagem que você manda diz ao bot de onde você mandou: o app do celular, o app para computador ou o acesso rápido dele, um navegador, uma resposta a uma notificação no celular ou o Telegram, e de qual dos seus dispositivos, pelo nome que você deu a ele. Escreva “abre isso aqui” no computador, e o bot usa esse computador, quando consegue alcançá-lo. Você não vê nada de novo: só os seus bots leem isso.",
    },
  ],
  where: {
    en: "Any message you send to a bot, in its conversation or in a room.",
    "pt-BR": "Qualquer mensagem que você manda a um bot, na conversa dele ou numa sala.",
  },
  pulls: [558],
};

const messageSearch: Feature = {
  title: {
    en: "Search finds what was said, Telegram included",
    "pt-BR": "A busca encontra o que foi dito, Telegram incluído",
  },
  body: [
    {
      en: "The search at the top of your list now finds messages too, not only names: what you and your bots said in their conversations, on Telegram and in your rooms, archived ones included. Accents and capitals don’t matter, and the start of a word is enough. Each message shows where and when it was said; tap it to go straight to it.",
      "pt-BR":
        "A busca no topo da sua lista agora encontra mensagens também, não só nomes: o que você e os seus bots disseram nas conversas, no Telegram e nas suas salas, inclusive nas arquivadas. Acentos e maiúsculas não importam, e o começo de uma palavra basta. Cada mensagem mostra onde e quando foi dita; toque nela para ir direto até ela.",
    },
    {
      en: "Your bots can search too: each one searches its own conversations with you and the rooms it is in, and nothing else.",
      "pt-BR":
        "Os seus bots também podem buscar: cada um busca nas próprias conversas com você e nas salas de que participa, e em mais nada.",
    },
  ],
  media: {
    kind: "video",
    file: "message-search.webm",
    poster: "message-search.webp",
    width: 1214,
    height: 758,
    alt: {
      en: "The word bike typed in the search at the top of the list: the messages that say it appear under the bot or room they were said in, with the word in bold, and pressing Wren’s opens that conversation at the message.",
      "pt-BR":
        "A palavra bike digitada na busca no topo da lista: as mensagens que a dizem aparecem sob o bot ou a sala onde foram ditas, com a palavra em negrito, e tocar na do Wren abre essa conversa na mensagem.",
    },
  },
  where: {
    en: "The search at the top of your list of bots and rooms.",
    "pt-BR": "A busca no topo da sua lista de bots e salas.",
  },
  pulls: [561],
};

export const v0_23_0: ReleaseNotes = {
  version: "0.23.0",
  summary: {
    en: "The theme you pick stays, on every device, sites in the desktop app’s browser keep their own shortcuts, your bots know where each message was sent from, and search finds what was said, Telegram included. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O tema que você escolhe fica, em todos os dispositivos, os sites no navegador do app para computador ficam com os próprios atalhos, os seus bots sabem de onde cada mensagem foi mandada, e a busca encontra o que foi dito, Telegram incluído. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "The theme and the light or dark look you pick stay, and show on every device of yours.",
        "pt-BR":
          "O tema e o visual claro ou escuro que você escolhe ficam, e aparecem em todos os seus dispositivos.",
      },
      feature: oneLook,
    },
    {
      text: {
        en: "Sites in the desktop app’s browser keep their own shortcuts, as in Chrome.",
        "pt-BR":
          "Os sites no navegador do app para computador ficam com os próprios atalhos, como no Chrome.",
      },
      feature: pageKeys,
    },
    {
      text: {
        en: "Your bots know which of your devices, and where in the app, each message came from.",
        "pt-BR":
          "Os seus bots sabem de qual dos seus dispositivos, e de onde no app, veio cada mensagem.",
      },
      feature: sentFrom,
    },
    {
      text: {
        en: "Search finds what was said in every conversation, Telegram and rooms included.",
        "pt-BR":
          "A busca encontra o que foi dito em todas as conversas, inclusive no Telegram e nas salas.",
      },
      feature: messageSearch,
    },
  ],
  areas: [
    {
      title: { en: "Appearance", "pt-BR": "Aparência" },
      features: [oneLook],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [pageKeys],
    },
    {
      title: { en: "Your bots", "pt-BR": "Os seus bots" },
      features: [sentFrom, messageSearch],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.22.0 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.22.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "Updating changes no device’s look: each keeps the theme and the light or dark look it had until you pick one. The first you pick, on any device, is then the one everywhere.",
        "pt-BR":
          "Atualizar não muda o visual de nenhum dispositivo: cada um mantém o tema e o visual claro ou escuro que tinha até você escolher um. O primeiro que você escolher, em qualquer dispositivo, passa a valer para todos.",
      },
    },
    {
      text: {
        en: "Until an app and its server are both on 0.23.0, the theme and the light or dark look stay each device’s own, as before.",
        "pt-BR":
          "Enquanto um app e o servidor dele não estiverem os dois na 0.23.0, o tema e o visual claro ou escuro continuam sendo de cada dispositivo, como antes.",
      },
    },
    {
      text: {
        en: "Your bots know where a message came from only for messages sent after the server updates. An app not yet on 0.23.0 still says which device it is, but not where in the app.",
        "pt-BR":
          "Os seus bots só sabem de onde veio uma mensagem mandada depois que o servidor atualiza. Um app que ainda não está na 0.23.0 continua dizendo qual dispositivo é, mas não de onde no app.",
      },
    },
    {
      text: {
        en: "The first start after the update makes every message searchable, the old ones too: a few seconds on a Raspberry Pi with tens of thousands of messages. Until an app and its server are both on 0.23.0, the search finds names only, as before.",
        "pt-BR":
          "A primeira inicialização depois da atualização deixa todas as mensagens prontas para a busca, inclusive as antigas: alguns segundos num Raspberry Pi com dezenas de milhares de mensagens. Enquanto um app e o servidor dele não estiverem os dois na 0.23.0, a busca encontra só nomes, como antes.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "The Android app keeping dark after Back was built and compiled, not yet tried on a phone.",
            "pt-BR":
              "O app Android mantendo o escuro depois de Voltar foi feito e compilado, ainda não testado num celular.",
          },
        },
        {
          text: {
            en: "A look picked offline reaching your other devices after the app was closed was checked by the app’s tests, not yet on a real phone and computer.",
            "pt-BR":
              "Um visual escolhido sem internet chegar aos seus outros dispositivos depois de o app ter sido fechado foi conferido pelos testes do app, ainda não num celular e num computador de verdade.",
          },
        },
        {
          text: {
            en: "The desktop app’s windows following your look were checked on Linux, not yet in the Mac and Windows builds.",
            "pt-BR":
              "As janelas do app para computador seguindo o seu visual foram conferidas no Linux, ainda não nas versões para Mac e Windows.",
          },
        },
        {
          text: {
            en: "A site keeping its own shortcuts, and Chrome’s other keys, in the Mac and Windows builds; the reload from the network and Alt+Enter and Ctrl+Enter in the address anywhere.",
            "pt-BR":
              "Um site ficar com os próprios atalhos, e as outras teclas do Chrome, nas versões para Mac e Windows; recarregar direto da rede e Alt+Enter e Ctrl+Enter no endereço em qualquer uma.",
          },
        },
        {
          text: {
            en: "A bot reading where a message came from was checked by the server’s tests, not yet with a bot and a real computer and phone.",
            "pt-BR":
              "Um bot ler de onde veio uma mensagem foi conferido pelos testes do servidor, ainda não com um bot e um computador e um celular de verdade.",
          },
        },
        {
          text: {
            en: "Searching messages on Android was written and checked by the compiler, not yet tried on a phone.",
            "pt-BR":
              "Buscar mensagens no Android foi feito e conferido pelo compilador, ainda não testado num celular.",
          },
        },
      ],
    },
  ],
};
