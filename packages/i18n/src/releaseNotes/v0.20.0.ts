// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.20.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const telegram: Feature = {
  title: {
    en: "Talk to your bots on Telegram",
    "pt-BR": "Converse com os seus bots no Telegram",
  },
  body: [
    {
      en: "Each bot can have a Telegram bot of its own: write to it there and it answers there, with its files, a draft while it writes, and buttons to answer its questions and approvals. A voice message reaches it written down by the dictation service in Settings → Voice, and the app shows the words under the audio. Your own Telegram bot, the hub, links your account and creates your bots’ Telegram bots, each reachable only by you. Your server talks to Telegram itself: nothing of J3 Bots sits in between, and your server opens no port for it.",
      "pt-BR":
        "Cada bot pode ter um bot próprio no Telegram: escreva para ele lá e ele responde lá, com os arquivos, um rascunho enquanto escreve e botões para responder às perguntas e aprovações dele. Uma mensagem de voz chega a ele transcrita pelo serviço de ditado de Configurações → Voz, e o app mostra as palavras embaixo do áudio. O seu próprio bot do Telegram, o hub, vincula a sua conta e cria os bots do Telegram dos seus bots, que só você consegue acessar. O seu servidor fala com o Telegram diretamente: nada do J3 Bots fica no meio, e o servidor não abre nenhuma porta para isso.",
    },
    {
      en: "The chat on Telegram is a conversation of its own. In the app you read it from the Telegram button in the bot’s conversation, answer a card still waiting there, and take a message over with Reply in app to go on in the bot’s conversation. You write in it only in Telegram, and Telegram notifies you of it, so nothing notifies twice.",
      "pt-BR":
        "A conversa no Telegram é uma conversa à parte. No app você a lê pelo botão Telegram na conversa do bot, responde a um cartão que ainda espera lá e leva uma mensagem com Responder no app para continuar na conversa do bot. Você só escreve nela pelo Telegram, e é o Telegram que avisa dela, então nada avisa duas vezes.",
    },
  ],
  where: {
    en: "Settings → Telegram, then Put on Telegram in a bot’s details.",
    "pt-BR": "Configurações → Telegram, depois Colocar no Telegram nos detalhes de um bot.",
  },
  pulls: [485],
};

export const v0_20_0: ReleaseNotes = {
  version: "0.20.0",
  summary: {
    en: "You can talk to each bot on Telegram, in a chat of its own that the app shows too, with its files, voice messages written down for it, and buttons for its questions and approvals. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Você pode conversar com cada bot no Telegram, numa conversa própria que o app também mostra, com os arquivos, mensagens de voz transcritas para ele e botões para as perguntas e aprovações dele. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Talk to each bot on Telegram, in a chat of its own that the app shows too.",
        "pt-BR":
          "Converse com cada bot no Telegram, numa conversa própria que o app também mostra.",
      },
      feature: telegram,
    },
  ],
  areas: [
    {
      title: { en: "Telegram", "pt-BR": "Telegram" },
      features: [telegram],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.19.0 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.19.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      list: [
        {
          text: {
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first, then runs this release’s migration:",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes, depois rodam a migração desta versão:",
          },
          items: [
            {
              en: "0084 adds Telegram: a bot’s Telegram conversation as a third place beside its conversation and the rooms, and your hub, your account and your bots’ Telegram bots, keeps a voice message’s transcript with its file, and remembers a message Telegram refused until it gets there. It rewrites the conversations’ entries and the tables of turns and wakes in place, which takes a moment on a large history.",
              "pt-BR":
                "0084 adiciona o Telegram: a conversa de um bot no Telegram como um terceiro lugar, ao lado da conversa dele e das salas, e o seu hub, a sua conta e os bots do Telegram dos seus bots, guarda a transcrição de uma mensagem de voz junto do arquivo e lembra de uma mensagem que o Telegram recusou até ela chegar lá. Ela reescreve as entradas das conversas e as tabelas de turnos e acordares no lugar, o que leva um instante num histórico grande.",
            },
          ],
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
    {
      text: {
        en: "A 0.19.0 app has no Telegram button, page or section, and shows only the bot’s conversation in the app. Your bots talk on Telegram all the same: update the app to set Telegram up and read those conversations. A 0.20.0 app on a 0.19.0 server shows no Telegram.",
        "pt-BR":
          "Um app 0.19.0 não tem o botão, a página nem a seção do Telegram, e mostra só a conversa do bot no app. Os seus bots conversam no Telegram do mesmo jeito: atualize o app para configurar o Telegram e ler essas conversas. Um app 0.20.0 num servidor 0.19.0 não mostra o Telegram.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.19.0 puts back the databases from the snapshot, so the server forgets Telegram: your bots stop answering there, and what was said there since the update stays only in Telegram, whose bots stay in your account. Telegram’s tokens are kept in a file of their own, which 0.19.0 doesn’t read and the secrets don’t depend on. Updating again forgets them too, so you set Telegram up again in Settings → Telegram. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.19.0 devolve os bancos de dados do snapshot, então o servidor esquece o Telegram: os seus bots param de responder lá, e o que foi dito lá desde a atualização fica só no Telegram, cujos bots continuam na sua conta. Os tokens do Telegram ficam num arquivo só deles, que a 0.19.0 não lê e do qual os segredos não dependem. Atualizar de novo também os esquece, então você configura o Telegram de novo em Configurações → Telegram. Os apps continuam falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "A conversation on Telegram with a person writing in it: messages both ways, voice messages, quotes, forwards, taps on a card’s buttons and blocking the bot, checked only by tests against a stand-in for Telegram. Linking an account, creating a bot’s Telegram bot with its name, description and picture, and taking it off Telegram were tried against Telegram itself.",
            "pt-BR":
              "Uma conversa no Telegram com uma pessoa escrevendo nela: mensagens nos dois sentidos, mensagens de voz, citações, encaminhamentos, toques nos botões de um cartão e bloquear o bot, conferidos só por testes contra um substituto do Telegram. Vincular uma conta, criar o bot do Telegram de um bot com o nome, a descrição e a foto, e tirá-lo do Telegram foram testados no próprio Telegram.",
          },
        },
        {
          text: {
            en: "The Telegram history and sections on Android, checked only by their types and tests.",
            "pt-BR":
              "O histórico e as seções do Telegram no Android, conferidos só pelos tipos e testes deles.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "An edit you make to a message in Telegram doesn’t reach the bot: it keeps the message as you first sent it.",
            "pt-BR":
              "Uma edição que você faz numa mensagem no Telegram não chega ao bot: ele fica com a mensagem como você mandou primeiro.",
          },
        },
        {
          text: {
            en: "Routines, rooms and other bots don’t write in a bot’s Telegram chat: what they bring to a bot goes on in the app.",
            "pt-BR":
              "Rotinas, salas e outros bots não escrevem na conversa de um bot no Telegram: o que eles trazem para um bot continua no app.",
          },
        },
        {
          text: {
            en: "A card of several questions, a bot asking for help in its browser and a bot asking for a secret are answered only in the app, as the card says in Telegram.",
            "pt-BR":
              "Um cartão de várias perguntas, um bot pedindo ajuda no navegador dele e um bot pedindo um segredo são respondidos só no app, como o cartão avisa no Telegram.",
          },
        },
        {
          text: {
            en: "A message you take over with Reply in app quotes the Telegram message, but the quote doesn’t open it.",
            "pt-BR":
              "Uma mensagem que você leva com Responder no app cita a mensagem do Telegram, mas a citação não a abre.",
          },
        },
        {
          text: {
            en: "Taking a bot off Telegram stops it there, but Telegram has no way to delete a bot for you: it stays in your account until you delete it with `/deletebot` in @BotFather.",
            "pt-BR":
              "Tirar um bot do Telegram faz ele parar lá, mas o Telegram não tem como apagar um bot por você: ele continua na sua conta até você apagá-lo com `/deletebot` no @BotFather.",
          },
        },
      ],
    },
  ],
};
