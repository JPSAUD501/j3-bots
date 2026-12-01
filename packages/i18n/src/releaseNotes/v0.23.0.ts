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
      en: "The theme and the light, dark or system look you pick now show on every device of yours: the computer, the phone and each address of your server. Pick on one, and the others change at once. Apply theme under a bot’s message does the same.",
      "pt-BR":
        "O tema e o visual claro, escuro ou do sistema que você escolhe agora aparecem em todos os seus dispositivos: o computador, o celular e cada endereço do seu servidor. Escolha em um, e os outros mudam na hora. Aplicar tema, embaixo da mensagem de um bot, faz o mesmo.",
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
  pulls: [553],
};

export const v0_23_0: ReleaseNotes = {
  version: "0.23.0",
  summary: {
    en: "The theme you pick stays, on every device: the computer, the phone and each address of your server show the same one, and Android no longer goes back to light. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O tema que você escolhe fica, em todos os dispositivos: o computador, o celular e cada endereço do seu servidor mostram o mesmo, e o Android não volta mais para o claro. Ela fixa o T3 Code 0.1.13.",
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
  ],
  areas: [
    {
      title: { en: "Appearance", "pt-BR": "Aparência" },
      features: [oneLook],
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
        en: "Your devices take the theme your server had for new devices, Palco unless you changed it, and follow the system’s light or dark until you pick. A theme or a light or dark look a device kept for itself is not carried over: the next one you pick, on any device, is the one everywhere.",
        "pt-BR":
          "Os seus dispositivos passam a usar o tema que o seu servidor tinha para dispositivos novos, o Palco se você não mudou, e seguem o claro ou escuro do sistema até você escolher. Um tema ou um visual claro ou escuro que um dispositivo guardava só para ele não é levado junto: o próximo que você escolher, em qualquer dispositivo, vale para todos.",
      },
    },
    {
      text: {
        en: "Until an app and its server are both on 0.23.0, the light or dark look stays each device’s own, as before, and an app from before 0.23.0 keeps its own theme too.",
        "pt-BR":
          "Enquanto um app e o servidor dele não estiverem os dois na 0.23.0, o visual claro ou escuro continua sendo de cada dispositivo, como antes, e um app anterior à 0.23.0 mantém o próprio tema também.",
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
            en: "The desktop app’s windows following your look were checked on Linux, not yet in the Mac and Windows builds.",
            "pt-BR":
              "As janelas do app para computador seguindo o seu visual foram conferidas no Linux, ainda não nas versões para Mac e Windows.",
          },
        },
      ],
    },
  ],
};
