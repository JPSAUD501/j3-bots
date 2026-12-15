// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.29.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

// AI accounts.

const backgroundCompaction: Feature = {
  title: {
    en: "Bots compact their context in the background",
    "pt-BR": "Os bots compactam o contexto em segundo plano",
  },
  body: [
    {
      en: "When a long task fills a bot’s context, it used to stop in the middle of its work to compact it. Now, as its context nears the limit, a summary is made while it keeps working, and it moves to it between steps, without the pause. It works with Claude Code and Codex.",
      "pt-BR":
        "Quando uma tarefa longa enchia o contexto de um bot, ele parava no meio do trabalho para compactar. Agora, quando o contexto chega perto do limite, um resumo é feito enquanto ele continua trabalhando, e ele passa para esse resumo entre um passo e outro, sem a pausa. Funciona com o Claude Code e o Codex.",
    },
    {
      en: "It’s on for every server. Each summary uses some of your AI plan, even when the bot finishes before it needs it, so you can turn it off.",
      "pt-BR":
        "Vem ligado em todo servidor. Cada resumo gasta um pouco do seu plano de IA, mesmo quando o bot termina antes de precisar dele, então dá para desligar.",
    },
  ],
  where: {
    en: "Settings → Providers → Advanced → Compact in the background",
    "pt-BR": "Configurações → Provedores → Avançado → Compactar em segundo plano",
  },
  pulls: [667],
};

const idleCompactionNow: Feature = {
  title: {
    en: "Changing when a waiting bot compacts takes effect at once",
    "pt-BR": "Mudar quando um bot que espera compacta vale na hora",
  },
  body: [
    {
      en: "A change to “Compact a waiting bot’s context” only reached your bots after J3 Bots restarted. It now applies as you choose it, as the new switch does.",
      "pt-BR":
        "Uma mudança em “Compactar o contexto de um bot que espera” só chegava aos seus bots depois de o J3 Bots reiniciar. Agora vale assim que você escolhe, como o novo botão.",
    },
  ],
  where: {
    en: "Settings → Providers → Advanced",
    "pt-BR": "Configurações → Provedores → Avançado",
  },
  pulls: [667],
};

export const v0_29_0: ReleaseNotes = {
  version: "0.29.0",
  summary: {
    en: "Bots no longer stop in the middle of a long task to compact their context: a summary is made in the background while they work. It pins T3 Code 0.1.16.",
    "pt-BR":
      "Os bots não param mais no meio de uma tarefa longa para compactar o contexto: um resumo é feito em segundo plano enquanto eles trabalham. Ela fixa o T3 Code 0.1.16.",
  },
  highlights: [
    {
      text: {
        en: "Bots compact their context in the background, so a long task no longer stops halfway to do it.",
        "pt-BR":
          "Os bots compactam o contexto em segundo plano, então uma tarefa longa não para mais no meio para isso.",
      },
      feature: backgroundCompaction,
    },
    {
      text: {
        en: "Changing when a waiting bot compacts now takes effect at once, without restarting J3 Bots.",
        "pt-BR":
          "Mudar quando um bot que espera compacta agora vale na hora, sem reiniciar o J3 Bots.",
      },
      feature: idleCompactionNow,
    },
  ],
  areas: [
    {
      title: { en: "AI accounts", "pt-BR": "Contas de IA" },
      features: [backgroundCompaction, idleCompactionNow],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.28.0 do, so an app and a server on any of them keep talking in either order. An app of 0.29.0 against an older server shows no switch for background compaction, until the server is updated. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.28.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Um app 0.29.0 com um servidor mais antigo não mostra o botão da compactação em segundo plano, até o servidor ser atualizado. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "The server, from Settings → About and updates or `j3-bots update` on its machine, or by itself if you left that on, makes these changes to its data:",
        "pt-BR":
          "O servidor, por Configurações → Sobre e atualizações ou `j3-bots update` na máquina dele, ou sozinho se você deixou isso ligado, faz estas mudanças nos dados:",
      },
    },
    {
      list: [
        {
          text: {
            en: "Whether bots compact in the background: on.",
            "pt-BR": "Se os bots compactam em segundo plano: ligado.",
          },
        },
        {
          text: {
            en: "The engine’s own data moves to T3 Code 0.1.16. Its first start after the update may take a little longer on a server with many conversations.",
            "pt-BR":
              "Os dados do próprio motor passam para o T3 Code 0.1.16. A primeira partida dele depois da atualização pode demorar um pouco mais num servidor com muitas conversas.",
          },
        },
      ],
    },
    {
      text: {
        en: "The desktop app and the Android app follow the server from the update prompt, and the web client comes with the server.",
        "pt-BR":
          "O app para computador e o app Android seguem o servidor pelo aviso de atualização, e o cliente web vem com o servidor.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.28.0 puts back the databases and the engine’s data from the snapshot, as they were before the update, since its older engine can’t start on what 0.1.16 changed: what happened since is lost. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.28.0 devolve os bancos de dados e os dados do motor do snapshot, como estavam antes da atualização, porque o motor mais antigo dela não parte com o que o 0.1.16 mudou: o que aconteceu depois se perde. Os apps continuam se falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Background compaction with Codex: it rests on T3 Code’s own code. With Claude Code it was seen working in T3 Code, and J3 Bots’ tests check that your choice reaches it.",
            "pt-BR":
              "A compactação em segundo plano com o Codex: ela se apoia no código do próprio T3 Code. Com o Claude Code ela foi vista funcionando no T3 Code, e os testes do J3 Bots conferem que a sua escolha chega até ela.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "With Codex, background compaction needs Codex’s remote compaction, which it uses against OpenAI and against a proxy that supports it.",
            "pt-BR":
              "Com o Codex, a compactação em segundo plano precisa da compactação remota do Codex, que ele usa com a OpenAI e com um proxy que dê suporte a ela.",
          },
        },
        {
          text: {
            en: "The Windows and macOS apps still aren’t signed for Widevine’s Verified Media Path, so streaming services that require it refuse their video there, and the browser offers to open the page in Chrome. Linux needs no such signature.",
            "pt-BR":
              "Os apps para Windows e macOS ainda não têm a assinatura do Verified Media Path do Widevine, então os serviços de streaming que a exigem recusam o vídeo deles ali, e o navegador oferece abrir a página no Chrome. O Linux não precisa dessa assinatura.",
          },
        },
      ],
    },
  ],
};
