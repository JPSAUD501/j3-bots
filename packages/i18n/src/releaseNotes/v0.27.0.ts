// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.27.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

// Bots in the browser.

const pointerAim: Feature = {
  title: {
    en: "See what a bot is about to do on a page",
    "pt-BR": "Veja o que um bot vai fazer numa página",
  },
  body: [
    {
      en: "When a bot’s pointer goes to a button, a field or a box to act on it, four corners in the bot’s color mark it, and a label beside the arrow says what the bot will do there, such as “Check · Direct flights only”. Both fade a moment after it acts.",
      "pt-BR":
        "Quando o ponteiro de um bot vai até um botão, um campo ou uma caixa para agir nele, quatro cantos na cor do bot o marcam, e uma etiqueta ao lado da seta diz o que o bot vai fazer ali, como “Marcar · Só voos diretos”. Os dois somem um instante depois que ele age.",
    },
    {
      en: "Rest your mouse on the arrow to read why the bot is doing it, or its name when it didn’t say. You see it wherever you watch the tab: in the desktop app’s browser, on the web and on your phone.",
      "pt-BR":
        "Pare o mouse em cima da seta para ler por que o bot está fazendo aquilo, ou o nome dele quando ele não disse. Você vê isso onde quer que acompanhe a aba: no navegador do app para computador, na web e no celular.",
    },
  ],
  pulls: [657],
};

const browserSteps: Feature = {
  title: {
    en: "A bot’s browser steps say what it did, and to what",
    "pt-BR": "Os passos de um bot no navegador dizem o que ele fez, e em quê",
  },
  body: [
    {
      en: "The work under a bot’s message now names the element each browser step acted on: Checked “Direct flights only”, Typed in “Email”, Chose “March” in “Month”. It never shows what the bot typed.",
      "pt-BR":
        "O trabalho embaixo da mensagem de um bot agora diz em qual elemento cada passo no navegador agiu: Marcou “Só voos diretos”, Escreveu em “E-mail”, Escolheu “Março” em “Mês”. Ele nunca mostra o que o bot digitou.",
    },
  ],
  pulls: [653],
};

// Tabs and windows.

const tabGroups: Feature = {
  title: {
    en: "See which bots are on a tab group, here and on your phone",
    "pt-BR": "Veja quais bots estão num grupo de abas, aqui e no celular",
  },
  body: [
    {
      en: "A tab group now shows, before its name, the faces of the bots on its tabs, the one waiting for you first, or a dot of its color when no bot is there. Its line starts under the name, and stays with it when the group is collapsed. A saved group on the bookmarks bar takes the same dot.",
      "pt-BR":
        "Um grupo de abas agora mostra, antes do nome, os rostos dos bots nas abas dele, o que está esperando por você primeiro, ou uma bolinha da cor dele quando nenhum bot está ali. A linha dele começa embaixo do nome, e fica com ele quando o grupo está recolhido. Um grupo salvo na barra de favoritos ganha a mesma bolinha.",
    },
    {
      en: "On your phone, and in the browser view on the web, a group of your computer’s tabs is now one card, as in Chrome: its tabs’ icons with the bots on them, its name and how many tabs it has. A press opens its tabs.",
      "pt-BR":
        "No celular, e na visão do navegador na web, um grupo de abas do seu computador agora é um cartão só, como no Chrome: os ícones das abas com os bots nelas, o nome e quantas abas ele tem. Um toque abre as abas dele.",
    },
  ],
  media: {
    kind: "image",
    file: "tab-groups.webp",
    width: 1440,
    height: 130,
    alt: {
      en: "The top of a browser window with five tab groups. Kitchen reno has a teal dot; Stand mixers, Lisbon flights and Taxes 2026 each show a bot’s face in place of the dot; each group’s colored line starts under its name. A saved group, Lisbon trip, sits at the start of the bookmarks bar with its dot.",
      "pt-BR":
        "O alto de uma janela do navegador com cinco grupos de abas. Kitchen reno tem uma bolinha verde-azulada; Stand mixers, Lisbon flights e Taxes 2026 mostram cada um o rosto de um bot no lugar da bolinha; a linha colorida de cada grupo começa embaixo do nome. Um grupo salvo, Lisbon trip, fica no começo da barra de favoritos com a bolinha dele.",
    },
  },
  pulls: [654, 655],
};

const tabTopEdge: Feature = {
  title: {
    en: "A press at the very top of a tab selects it",
    "pt-BR": "Um clique bem no alto de uma aba a seleciona",
  },
  body: [
    {
      en: "In a maximized window, and on Windows in one that isn’t, a press on a tab’s top edge did nothing or started resizing the window. It now selects the tab, as in Chrome. The browser’s own pages, such as Extensions, History and Downloads, show their icon on their tab instead of a dot.",
      "pt-BR":
        "Numa janela maximizada, e no Windows numa que não está, um clique na borda de cima de uma aba não fazia nada ou começava a redimensionar a janela. Agora ele seleciona a aba, como no Chrome. As páginas do próprio navegador, como Extensões, Histórico e Downloads, mostram o ícone delas na aba em vez de uma bolinha.",
    },
  ],
  pulls: [651, 652],
};

// Conversations.

const ticks: Feature = {
  title: {
    en: "Ticks: sent, received and read",
    "pt-BR": "Tiques: enviada, recebida e lida",
  },
  body: [
    {
      en: "Each message you send ends in ticks, as in a messaging app: a clock while it is sending, one tick once your server has it, two faint ticks once the bot received it, and two full ticks once the bot read it and started on it. In a room, they count for every bot your message woke.",
      "pt-BR":
        "Cada mensagem que você manda termina em tiques, como num app de mensagens: um relógio enquanto ela é enviada, um tique quando o seu servidor a recebeu, dois tiques apagados quando o bot a recebeu, e dois tiques cheios quando o bot a leu e começou a trabalhar nela. Numa sala, eles valem para todos os bots que a sua mensagem acordou.",
    },
    {
      en: "The line under a message now says only what ticks can’t: that it failed, wasn’t sent or was stopped.",
      "pt-BR":
        "A linha embaixo de uma mensagem agora diz só o que os tiques não dizem: que ela falhou, não foi enviada ou foi interrompida.",
    },
  ],
  media: {
    kind: "image",
    file: "ticks.webp",
    width: 1242,
    height: 1440,
    alt: {
      en: "A conversation with Scout. The first message, “Can Wren write to the bike shop about a test ride?”, ends in two ticks: read. Scout answered and checked a shop’s stock. The last two messages, sent since, end in one tick each.",
      "pt-BR":
        "Uma conversa com o Scout. A primeira mensagem, “Can Wren write to the bike shop about a test ride?” (em português, “A Wren pode escrever para a loja de bicicletas sobre um test ride?”), termina em dois tiques: lida. O Scout respondeu e conferiu o estoque de uma loja. As duas últimas mensagens, mandadas depois, terminam com um tique cada.",
    },
  },
  pulls: [650],
};

const usageLimit: Feature = {
  title: {
    en: "A bot at a usage limit goes on when that limit resets",
    "pt-BR": "Um bot num limite de uso continua quando esse limite renova",
  },
  body: [
    {
      en: "When an AI account’s usage limit stops a bot, the bot now waits for the limit that was actually spent and goes on by itself when it resets. A Codex bot whose weekly limit was spent could wait instead until the month’s credits renewed, weeks after it could have gone on.",
      "pt-BR":
        "Quando o limite de uso de uma conta de IA para um bot, o bot agora espera o limite que de fato acabou e continua sozinho quando ele renova. Um bot no Codex cujo limite semanal tinha acabado podia esperar, em vez disso, até os créditos do mês renovarem, semanas depois de quando já podia continuar.",
    },
    {
      en: "The bot’s line says which limit and when, such as “Weekly limit resets at 9:29 AM” in the list of bots, and the conversation and your AI accounts say the same.",
      "pt-BR":
        "A linha do bot diz qual limite e quando, como “Limite semanal renova às 09:29” na lista de bots, e a conversa e as suas contas de IA dizem o mesmo.",
    },
  ],
  pulls: [656],
};

// Extensions.

const extensionsSync: Feature = {
  title: {
    en: "Extensions that keep their settings in sync storage work",
    "pt-BR": "As extensões que guardam as configurações no armazenamento sincronizado funcionam",
  },
  body: [
    {
      en: "Extensions that keep their settings where Chrome syncs them, such as Return YouTube Dislike, couldn’t read them and showed errors. That storage now works, in an extension’s own pages and on the sites it runs on. An extension added with Load unpacked follows the sites you blocked from the start, not only once it is reloaded.",
      "pt-BR":
        "As extensões que guardam as configurações onde o Chrome as sincroniza, como a Return YouTube Dislike, não conseguiam lê-las e mostravam erros. Esse armazenamento agora funciona, nas páginas da própria extensão e nos sites em que ela roda. Uma extensão adicionada com Carregar sem compactação respeita os sites que você bloqueou desde o começo, não só depois de recarregada.",
    },
    {
      en: "The extensions page gives its description the whole width, with Load unpacked beside its title, and Site permissions and Keyboard shortcuts under it.",
      "pt-BR":
        "A página de extensões dá à descrição dela a largura inteira, com Carregar sem compactação ao lado do título, e Permissões de sites e Atalhos de teclado embaixo.",
    },
  ],
  pulls: [648, 649],
};

export const v0_27_0: ReleaseNotes = {
  version: "0.27.0",
  summary: {
    en: "You now see more of what your bots do: their pointer marks what it acts on, each browser step names its element, your messages show when a bot read them, and tab groups show who is on them. A bot at a usage limit goes on as soon as that limit resets. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Agora você vê mais do que os seus bots fazem: o ponteiro deles marca onde vai agir, cada passo no navegador diz em qual elemento foi, as suas mensagens mostram quando um bot as leu, e os grupos de abas mostram quem está neles. Um bot num limite de uso continua assim que esse limite renova. Ela fixa o T3 Code 0.1.13.",
  },
  hero: {
    kind: "image",
    file: "pointer-aim.webp",
    width: 1152,
    height: 504,
    alt: {
      en: "A page with a “Direct flights only” checkbox, an Email field and a Search button. A bot’s orange arrow points at the checkbox, which four orange corners mark, and a label beside the arrow reads “Check · Direct flights only”.",
      "pt-BR":
        "Uma página com uma caixa de seleção “Direct flights only” (em português, “Só voos diretos”), um campo Email e um botão Search. A seta laranja de um bot aponta para a caixa, que quatro cantos laranja marcam, e uma etiqueta ao lado da seta diz “Check · Direct flights only” (em português, “Marcar · Só voos diretos”).",
    },
  },
  highlights: [
    {
      text: {
        en: "A bot’s pointer marks the element it goes to and says what it will do there, such as “Check · Direct flights only”.",
        "pt-BR":
          "O ponteiro de um bot marca o elemento para onde vai e diz o que vai fazer ali, como “Marcar · Só voos diretos”.",
      },
      feature: pointerAim,
    },
    {
      text: {
        en: "Your messages show ticks, as in a messaging app: sent, received, and read once the bot starts on them.",
        "pt-BR":
          "As suas mensagens mostram tiques, como num app de mensagens: enviada, recebida, e lida quando o bot começa a trabalhar nela.",
      },
      feature: ticks,
    },
    {
      text: {
        en: "A bot at a usage limit goes on when the limit it spent resets, and says which: “Weekly limit resets at 9:29 AM”.",
        "pt-BR":
          "Um bot num limite de uso continua quando o limite que acabou renova, e diz qual: “Limite semanal renova às 09:29”.",
      },
      feature: usageLimit,
    },
    {
      text: {
        en: "Tab groups show the faces of the bots on their tabs, and your phone lists each group as one card.",
        "pt-BR":
          "Os grupos de abas mostram os rostos dos bots nas abas deles, e o celular lista cada grupo como um cartão só.",
      },
      feature: tabGroups,
    },
    {
      text: {
        en: "Extensions that keep their settings in sync storage, such as Return YouTube Dislike, now work.",
        "pt-BR":
          "As extensões que guardam as configurações no armazenamento sincronizado, como a Return YouTube Dislike, agora funcionam.",
      },
      feature: extensionsSync,
    },
  ],
  areas: [
    {
      title: { en: "Bots in the browser", "pt-BR": "Bots no navegador" },
      features: [pointerAim, browserSteps],
    },
    {
      title: { en: "Conversations", "pt-BR": "Conversas" },
      features: [ticks, usageLimit],
    },
    {
      title: { en: "Tabs and windows", "pt-BR": "Abas e janelas" },
      features: [tabGroups, tabTopEdge],
    },
    {
      title: { en: "Extensions", "pt-BR": "Extensões" },
      features: [extensionsSync],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.26.0 do, so an app and a server on any of them keep talking in either order. An app of 0.27.0 against an older server shows no message as read, no element in a browser step, no mark from a bot’s pointer and no limit’s name in a bot’s line, until the server is updated. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.26.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Um app 0.27.0 com um servidor mais antigo não mostra nenhuma mensagem como lida, nenhum elemento num passo do navegador, nenhuma marca do ponteiro de um bot e nenhum nome de limite na linha de um bot, até o servidor ser atualizado. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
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
            en: "When a bot read each of your messages. Messages from before the update show as read where the bot had already started on them.",
            "pt-BR":
              "Quando um bot leu cada uma das suas mensagens. As mensagens de antes da atualização aparecem como lidas quando o bot já tinha começado a trabalhar nelas.",
          },
        },
        {
          text: {
            en: "What each of a bot’s browser steps did and to which element, none to begin with.",
            "pt-BR":
              "O que cada passo de um bot no navegador fez e em qual elemento, nenhum no começo.",
          },
        },
        {
          text: {
            en: "For a bot stopped at a usage limit, which limit it waits for and when that limit resets.",
            "pt-BR":
              "Para um bot parado num limite de uso, qual limite ele espera e quando esse limite renova.",
          },
        },
      ],
    },
    {
      text: {
        en: "The desktop app follows the server from the update prompt, as before. Until it is updated, your phone lists its tabs one by one, and a bot’s pointer on them marks nothing. The Android app follows the server from the update prompt, and the web client comes with the server.",
        "pt-BR":
          "O app para computador segue o servidor pelo aviso de atualização, como antes. Até ele ser atualizado, o celular lista as abas dele uma a uma, e o ponteiro de um bot nelas não marca nada. O app Android segue o servidor pelo aviso de atualização, e o cliente web vem com o servidor.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.26.0 puts back the databases from the snapshot, so the server forgets which messages a bot read and the elements its browser steps named, and a bot waiting at a usage limit waits again for the reset the limit’s error gave, which may be later. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.26.0 devolve os bancos de dados do snapshot, então o servidor esquece quais mensagens um bot leu e os elementos que os passos dele no navegador citaram, e um bot esperando num limite de uso volta a esperar a renovação que o erro do limite deu, que pode ser mais tarde. Os apps continuam se falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "A bot going on after a usage limit with a real Codex or Claude Code account: it was checked with T3 Code and a scripted AI only.",
            "pt-BR":
              "Um bot continuando depois de um limite de uso com uma conta de verdade do Codex ou do Claude Code: isso foi conferido só com o T3 Code e uma IA roteirizada.",
          },
        },
        {
          text: {
            en: "The ticks and the cards of tab groups on an Android phone: checked only by tests.",
            "pt-BR":
              "Os tiques e os cartões de grupos de abas num celular Android: só conferidos por testes.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "The Windows and macOS apps still aren’t signed for Widevine’s Verified Media Path, so streaming services that require it refuse their video there, and the browser offers to open the page in Chrome. Linux needs no such signature.",
            "pt-BR":
              "Os apps para Windows e macOS ainda não têm a assinatura do Verified Media Path do Widevine, então os serviços de streaming que a exigem recusam o vídeo deles ali, e o navegador oferece abrir a página no Chrome. O Linux não precisa dessa assinatura.",
          },
        },
        {
          text: {
            en: "The browser still runs on castlabs’ Electron 44.11.6. Electron 44.12.1 brought further Chromium security fixes, which come in an update once castlabs builds them.",
            "pt-BR":
              "O navegador ainda roda no Electron 44.11.6 da castlabs. O Electron 44.12.1 trouxe mais correções de segurança do Chromium, que chegam numa atualização assim que a castlabs as publicar.",
          },
        },
        {
          text: {
            en: "An extension’s synced settings stay on this computer: nothing carries them to your other computers or to Chrome.",
            "pt-BR":
              "As configurações sincronizadas de uma extensão ficam neste computador: nada as leva para os seus outros computadores ou para o Chrome.",
          },
        },
        {
          text: {
            en: "A browser step on a spot of the page, rather than an element the bot read, keeps saying only what it did, not to what.",
            "pt-BR":
              "Um passo no navegador num ponto da página, e não num elemento que o bot leu, continua dizendo só o que fez, não em quê.",
          },
        },
      ],
    },
  ],
};
