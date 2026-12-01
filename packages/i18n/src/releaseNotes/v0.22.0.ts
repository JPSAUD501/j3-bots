// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.22.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const previews: Feature = {
  title: {
    en: "See what your bots wrote in their notifications",
    "pt-BR": "Veja o que os seus bots escreveram nas notificações",
  },
  body: [
    {
      en: "A notification now shows what the bot wrote, unless you turned that off. It goes only from your server to your own devices. Whether a locked phone shows it is up to Android’s own setting for the lock screen.",
      "pt-BR":
        "Uma notificação agora mostra o que o bot escreveu, a não ser que você tenha desligado isso. Ela vai só do seu servidor para os seus próprios dispositivos. Se um celular bloqueado mostra ou não, quem decide é a configuração do próprio Android para a tela de bloqueio.",
    },
  ],
  where: {
    en: "Settings → Notifications → Show what the bot wrote.",
    "pt-BR": "Configurações → Notificações → Mostrar o que o bot escreveu.",
  },
  pulls: [541],
};

export const v0_22_0: ReleaseNotes = {
  version: "0.22.0",
  summary: {
    en: "Notifications show what your bots wrote. It pins T3 Code 0.1.13.",
    "pt-BR": "As notificações mostram o que os seus bots escreveram. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Notifications show what your bots wrote, unless you turned that off.",
        "pt-BR":
          "As notificações mostram o que os seus bots escreveram, a não ser que você tenha desligado isso.",
      },
      feature: previews,
    },
  ],
  areas: [
    {
      title: { en: "Notifications", "pt-BR": "Notificações" },
      features: [previews],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.21.2 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.21.2, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "Show what the bot wrote comes on, unless you turned it on before and then off again: your notifications start showing what your bots wrote. To keep them as they were, turn it off in Settings → Notifications.",
        "pt-BR":
          "Mostrar o que o bot escreveu é ligado, a não ser que você já tenha ligado e depois desligado: as suas notificações passam a mostrar o que os seus bots escreveram. Para mantê-las como estavam, desligue em Configurações → Notificações.",
      },
    },
    {
      text: {
        en: "An Android phone that stays connected now gets its notifications over that connection with the app open too, so they all show the same way.",
        "pt-BR":
          "Um celular Android que fica conectado agora recebe as notificações por essa conexão também com o app aberto, então todas aparecem do mesmo jeito.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Notifications coming over the phone’s connection while the app is open were checked by the server’s tests, not yet on a phone.",
            "pt-BR":
              "As notificações chegando pela conexão do celular com o app aberto foram conferidas pelos testes do servidor, ainda não num celular.",
          },
        },
      ],
    },
  ],
};
