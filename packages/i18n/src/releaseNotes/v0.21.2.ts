// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.21.2, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const noSidewaysScroll: Feature = {
  title: {
    en: "A conversation on your phone stays still sideways",
    "pt-BR": "Uma conversa no celular não rola mais para os lados",
  },
  body: [
    {
      en: "On the web on a phone, a conversation with a long message scrolled sideways: a bar showed over the box you write in, and a bot’s messages were cut at the left edge. React and Reply, beside each message, now have room at the size a touch screen gives them, and a conversation scrolls only up and down.",
      "pt-BR":
        "Na web no celular, uma conversa com uma mensagem longa rolava para os lados: aparecia uma barra sobre a caixa onde você escreve, e as mensagens de um bot ficavam cortadas na borda esquerda. Agora Reagir e Responder, ao lado de cada mensagem, têm espaço no tamanho que uma tela de toque dá a eles, e uma conversa rola só para cima e para baixo.",
    },
  ],
  pulls: [540],
};

const serverBrowserFirstOpen: Feature = {
  title: {
    en: "Your bots’ browser opens from the web the first time too",
    "pt-BR": "O navegador dos seus bots abre pela web já na primeira vez",
  },
  body: [
    {
      en: "The first time you open your bots’ browser on the server, the server downloads the browser before it opens your tab, which can take minutes on a small computer such as a Raspberry Pi. The web now says it is preparing the browser while you wait, and shows your tab once it is open.",
      "pt-BR":
        "Na primeira vez que você abre o navegador dos seus bots no servidor, o servidor baixa o navegador antes de abrir a sua aba, o que pode levar minutos num computador pequeno como um Raspberry Pi. Agora a web diz que está preparando o navegador enquanto você espera, e mostra a sua aba assim que ela abre.",
    },
    {
      en: "If your phone loses its connection meanwhile, the server goes on: before, each lost connection started the browser over, so on a phone it could seem never to open.",
      "pt-BR":
        "Se o seu celular perde a conexão nesse meio-tempo, o servidor continua: antes, cada conexão perdida recomeçava o navegador, então no celular ele podia parecer nunca abrir.",
    },
  ],
  pulls: [539],
};

const restoredTabsStay: Feature = {
  title: {
    en: "A tab like History no longer closes by itself after a restart",
    "pt-BR": "Uma aba como o Histórico não fecha mais sozinha depois de reiniciar",
  },
  body: [
    {
      en: "When the desktop app started again, a tab showing one of the browser’s own pages, as History, could close by itself a moment after it came back. The browser now reaches your server once the last run’s tabs are open again, and your server keeps such a tab when it comes back.",
      "pt-BR":
        "Quando o app para computador abria de novo, uma aba com uma das páginas do próprio navegador, como o Histórico, podia fechar sozinha logo depois de voltar. Agora o navegador se conecta ao seu servidor depois que as abas da última vez estão abertas de novo, e o seu servidor mantém essa aba quando ela volta.",
    },
  ],
  pulls: [543],
};

export const v0_21_2: ReleaseNotes = {
  version: "0.21.2",
  summary: {
    en: "On the web on a phone, a conversation no longer scrolls sideways; your bots’ browser on the server opens the first time too, even on a small computer and a phone whose connection comes and goes; and a tab like History no longer closes by itself after the desktop app restarts. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Na web no celular, uma conversa não rola mais para os lados; o navegador dos seus bots no servidor abre já na primeira vez, mesmo num computador pequeno e num celular cuja conexão vai e volta; e uma aba como o Histórico não fecha mais sozinha depois que o app para computador reinicia. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "On the web on a phone, a conversation no longer scrolls sideways or cuts a bot’s messages at the edge.",
        "pt-BR":
          "Na web no celular, uma conversa não rola mais para os lados nem corta as mensagens de um bot na borda.",
      },
      feature: noSidewaysScroll,
    },
    {
      text: {
        en: "Your bots’ browser opens from the web the first time too, saying it is preparing while the server downloads it.",
        "pt-BR":
          "O navegador dos seus bots abre pela web já na primeira vez, dizendo que está se preparando enquanto o servidor o baixa.",
      },
      feature: serverBrowserFirstOpen,
    },
  ],
  areas: [
    {
      title: { en: "Conversations", "pt-BR": "Conversas" },
      features: [noSidewaysScroll],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [serverBrowserFirstOpen, restoredTabsStay],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.21.1 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps: the browser’s start is the server’s.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.21.1, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps: o início do navegador é do servidor.",
      },
    },
    {
      list: [
        {
          text: {
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first. The web client comes with it.",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes. O cliente web vem com ele.",
          },
        },
        {
          text: {
            en: "The desktop app and the Android app follow the server from the prompt.",
            "pt-BR": "O app para computador e o app Android seguem o servidor pelo aviso.",
          },
        },
      ],
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "A conversation staying still sideways was checked in a browser at a phone’s width with a touch screen’s sizes, not yet on a phone.",
            "pt-BR":
              "Uma conversa não rolar para os lados foi conferido num navegador na largura de um celular, com os tamanhos de uma tela de toque, ainda não num celular.",
          },
        },
        {
          text: {
            en: "The browser’s first start going on after a lost connection was checked by tests, not on a Raspberry Pi.",
            "pt-BR":
              "O primeiro início do navegador continuar depois de uma conexão perdida foi conferido por testes, não num Raspberry Pi.",
          },
        },
        {
          text: {
            en: "The Android app gets the same start from the server, but doesn’t say yet that it is preparing the browser: it shows the tab once it is open.",
            "pt-BR":
              "O app Android recebe o mesmo início do servidor, mas ainda não diz que está preparando o navegador: ele mostra a aba assim que ela abre.",
          },
        },
      ],
    },
  ],
};
