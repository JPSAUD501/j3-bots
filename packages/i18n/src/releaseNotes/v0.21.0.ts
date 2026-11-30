// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.21.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const serverBrowserOnTheWeb: Feature = {
  title: {
    en: "Open your bots’ browser from the web or your phone, before a bot uses it",
    "pt-BR": "Abra o navegador dos seus bots pela web ou pelo celular, antes de um bot usá-lo",
  },
  body: [
    {
      en: "In a web browser and in the Android app, the globe by Settings now always opens your bots’ browser on the server, even when no bot is on a tab. Start a tab of your own with New tab, type an address and use the page, in a wide window, a narrow one or on your phone.",
      "pt-BR":
        "Num navegador web e no app Android, o globo ao lado de Configurações agora sempre abre o navegador dos seus bots no servidor, mesmo quando nenhum bot está numa aba. Abra uma aba sua com Nova aba, digite um endereço e use a página, numa janela larga, numa estreita ou no celular.",
    },
    {
      en: "In a wide window, the tab count at the top lists every tab, yours and the bots’, with New tab and Close this tab. When no browser can open a tab, it says why and what would let it.",
      "pt-BR":
        "Numa janela larga, o número de abas no topo lista todas as abas, as suas e as dos bots, com Nova aba e Fechar esta aba. Quando nenhum navegador consegue abrir uma aba, ele diz por quê e o que permitiria.",
    },
  ],
  where: {
    en: "The globe by Settings, in the web app and the Android app.",
    "pt-BR": "O globo ao lado de Configurações, no app web e no app Android.",
  },
  pulls: [500, 503],
};

export const v0_21_0: ReleaseNotes = {
  version: "0.21.0",
  summary: {
    en: "The web and Android apps open your bots’ browser on the server whenever you want, to start a tab of your own. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Os apps web e Android abrem o navegador dos seus bots no servidor quando você quiser, para abrir uma aba sua. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Open your bots’ browser from the web or your phone whenever you want, and start a tab of your own.",
        "pt-BR":
          "Abra o navegador dos seus bots pela web ou pelo celular quando quiser, e comece uma aba sua.",
      },
      feature: serverBrowserOnTheWeb,
    },
  ],
  areas: [
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [serverBrowserOnTheWeb],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.20.0 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.20.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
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
            en: "The desktop app and the Android app follow the server from the prompt. With Update automatically on, they also update themselves as they open. The deb and the Mac build link to this release.",
            "pt-BR":
              "O app para computador e o app Android seguem o servidor pelo aviso. Com Atualizar automaticamente ligado, eles também se atualizam ao abrir. O deb e a versão para Mac levam a esta versão.",
          },
        },
        {
          text: {
            en: "The web client comes with the server.",
            "pt-BR": "O cliente web vem com o servidor.",
          },
        },
      ],
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.20.0 puts back the databases from the snapshot, and the globe shows again only while a bot is on a tab, on the web and on Android. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.20.0 devolve os bancos de dados do snapshot, e o globo volta a aparecer só enquanto um bot está numa aba, na web e no Android. Os apps continuam falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Opening a tab of your own in your bots’ browser from the web was checked by tests and against a server whose browser could not start, since its machine blocks Chrome’s sandbox until `j3-bots doctor` sets it up. From Android, by tests alone.",
            "pt-BR":
              "Abrir uma aba sua no navegador dos seus bots pela web foi conferido por testes e num servidor cujo navegador não conseguia abrir, já que a máquina dele bloqueia a sandbox do Chrome até o `j3-bots doctor` configurá-la. Pelo Android, só por testes.",
          },
        },
      ],
    },
  ],
};
