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

export const v0_21_2: ReleaseNotes = {
  version: "0.21.2",
  summary: {
    en: "On the web on a phone, a conversation no longer scrolls sideways. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Na web no celular, uma conversa não rola mais para os lados. Ela fixa o T3 Code 0.1.13.",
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
  ],
  areas: [
    {
      title: { en: "Conversations", "pt-BR": "Conversas" },
      features: [noSidewaysScroll],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.21.1 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.21.1, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps.",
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
      ],
    },
  ],
};
