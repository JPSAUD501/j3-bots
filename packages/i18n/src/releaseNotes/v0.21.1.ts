// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.21.1, while it is prepared. docs/operations/releasing.md
// says how notes are written.

const androidOpensAgain: Feature = {
  title: {
    en: "The Android app opens again",
    "pt-BR": "O app Android abre de novo",
  },
  body: [
    {
      en: "After updating to 0.21.0, the Android app closed as soon as it opened, as it drew your bots’ faces. It opens again, with your pairing, drafts and settings as they were.",
      "pt-BR":
        "Depois de atualizar para a 0.21.0, o app Android fechava assim que abria, ao desenhar os rostos dos seus bots. Ele abre de novo, com o seu pareamento, rascunhos e configurações como estavam.",
    },
  ],
  pulls: [538],
};

export const v0_21_1: ReleaseNotes = {
  version: "0.21.1",
  summary: {
    en: "The Android app opens again: 0.21.0 closed it as soon as it opened. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O app Android abre de novo: a 0.21.0 o fechava assim que ele abria. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "The Android app opens again, after 0.21.0 closed it as soon as it opened.",
        "pt-BR": "O app Android abre de novo, depois que a 0.21.0 o fechava assim que ele abria.",
      },
      feature: androidOpensAgain,
    },
  ],
  areas: [
    {
      title: { en: "Android", "pt-BR": "Android" },
      features: [androidOpensAgain],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.21.0 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.21.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps.",
      },
    },
    {
      list: [
        {
          text: {
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first.",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes.",
          },
        },
        {
          text: {
            en: "An Android app on 0.21.0 closes before it can update itself. On the phone, open J3 Bots in the browser, download the app from Settings → Devices → Apps and install it over the one you have: it keeps your pairing.",
            "pt-BR":
              "Um app Android na 0.21.0 fecha antes de conseguir se atualizar. No celular, abra o J3 Bots no navegador, baixe o app em Configurações → Dispositivos → Apps e instale por cima do que você tem: ele mantém o seu pareamento.",
          },
        },
        {
          text: {
            en: "The desktop app follows the server from the prompt, and the web client comes with the server.",
            "pt-BR":
              "O app para computador segue o servidor pelo aviso, e o cliente web vem com o servidor.",
          },
        },
      ],
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.21.0 puts back the databases from the snapshot. An Android app already on 0.21.1 stays on it and keeps talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.21.0 devolve os bancos de dados do snapshot. Um app Android já na 0.21.1 continua nela e continua falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "The Android app opening again was checked by tests that build its bots’ faces as the app is built and draw them, not yet on a phone.",
            "pt-BR":
              "O app Android abrir de novo foi conferido por testes que montam os rostos dos bots como o app é montado e os desenham, ainda não num celular.",
          },
        },
      ],
    },
  ],
};
