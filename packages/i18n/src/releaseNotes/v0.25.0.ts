// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.25.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const updatesByThemselves: Feature = {
  title: {
    en: "Updates come by themselves, while no one is at work",
    "pt-BR": "As atualizações chegam sozinhas, enquanto ninguém está trabalhando",
  },
  body: [
    {
      en: "Your server now updates itself once no bot has worked for 10 minutes, with the same copy of your data and the same way back as before: a new version that doesn’t start is undone on its own, and then it asks you. It never stops a bot’s work.",
      "pt-BR":
        "O seu servidor agora se atualiza sozinho depois de 10 minutos sem nenhum bot trabalhando, com a mesma cópia dos seus dados e o mesmo caminho de volta de antes: uma versão nova que não inicia é desfeita sozinha, e aí ele pergunta para você. Ele nunca interrompe o trabalho de um bot.",
    },
    {
      en: "The desktop app then restarts into the new version while you’re away from it, and comes back with your windows and the conversation you had open. “Updating J3 Bots…” shows while it installs, and a quiet line at the foot of your list says it updated and opens what’s new, in place of the big dialog.",
      "pt-BR":
        "O app para computador então reinicia na versão nova enquanto você está longe dele, e volta com as suas janelas e a conversa que estava aberta. “Atualizando o J3 Bots…” aparece enquanto ele instala, e uma linha discreta no pé da sua lista avisa que ele atualizou e abre as novidades, no lugar do diálogo grande.",
    },
  ],
  media: {
    kind: "image",
    file: "updated-line.webp",
    width: 1436,
    height: 380,
    alt: {
      en: "The foot of the list after an update that came by itself: a quiet line, “Updated to 0.25 — what’s new”, above Settings. Beside it, the small “Updating J3 Bots…” window the desktop app shows before it closes to install.",
      "pt-BR":
        "O pé da lista depois de uma atualização que veio sozinha: uma linha discreta, “Updated to 0.25 — what’s new” (em português, “Agora na 0.25 — novidades”), acima de Configurações. Ao lado, a pequena janela “Updating J3 Bots…” (em português, “Atualizando o J3 Bots…”) que o app para computador mostra antes de fechar para instalar.",
    },
  },
  where: {
    en: "Settings → About and updates: Update the server automatically, and the app’s Update automatically. With them off, the update dialog asks you, as before.",
    "pt-BR":
      "Configurações → Sobre e atualizações: Atualizar o servidor automaticamente, e o Atualizar automaticamente do app. Desligados, o diálogo de atualização pergunta para você, como antes.",
  },
  pulls: [581],
};

const emptyStates: Feature = {
  title: {
    en: "An empty screen says what to do next",
    "pt-BR": "Uma tela vazia diz o que fazer em seguida",
  },
  body: [
    {
      en: "A list or pane with nothing in it now shows one thing, centred: a mark, a short title and, where there is one, the next step. A list with no bots offers New bot, and a search with no match says so plainly. Part of a page with nothing in it, as a group in Settings, gets one quiet line instead.",
      "pt-BR":
        "Uma lista ou painel sem nada agora mostra uma coisa só, no centro: uma marca, um título curto e, quando existe, o próximo passo. Uma lista sem bots oferece Novo bot, e uma busca sem resultado diz isso com clareza. Uma parte de página vazia, como um grupo nas Configurações, ganha só uma linha discreta.",
    },
  ],
  media: {
    kind: "image",
    file: "empty-search.webp",
    width: 1368,
    height: 1392,
    alt: {
      en: "The list of bots and rooms on a computer, searched for “zzz”. In 0.24 a small icon and a grey sentence near the top say nothing matches; in 0.25 the same message is centred, as a heading under its icon.",
      "pt-BR":
        "A lista de bots e salas num computador, com a busca “zzz”. Na 0.24 um ícone pequeno e uma frase cinza perto do topo dizem que nada corresponde; na 0.25 a mesma mensagem fica no centro, como um título sob o ícone.",
    },
  },
  pulls: [580],
};

const centredIcons: Feature = {
  title: {
    en: "Icons that looked off centre now look centred",
    "pt-BR": "Ícones que pareciam tortos agora parecem centralizados",
  },
  body: [
    {
      en: "An arrow, a download or a warning in a round button could look pushed to one side even with its box in the middle. Each of those icons now moves a hair, measured from its drawing, so it looks centred, on the computer, the web and the phone.",
      "pt-BR":
        "Uma seta, um download ou um aviso num botão redondo podiam parecer empurrados para um lado, mesmo com a caixa no meio. Cada um desses ícones agora se move um tantinho, medido a partir do desenho, para parecer centralizado, no computador, na web e no celular.",
    },
  ],
  media: {
    kind: "image",
    file: "icons.webp",
    width: 1344,
    height: 424,
    alt: {
      en: "Six round buttons shown at twice their size: Back, a down arrow, Download, Reply, Share and a warning. In 0.24 each icon’s box is centred; in 0.25 each is moved slightly so it looks centred. A faint cross marks each button’s centre.",
      "pt-BR":
        "Seis botões redondos em dobro do tamanho: Voltar, uma seta para baixo, Baixar, Responder, Compartilhar e um aviso. Na 0.24 a caixa de cada ícone fica no centro; na 0.25 cada um anda um pouco para parecer centralizado. Uma cruz clara marca o centro de cada botão.",
    },
  },
  pulls: [580],
};

const noticesAndHeaders: Feature = {
  title: {
    en: "Notices, headers and the first run, drawn one way",
    "pt-BR": "Avisos, cabeçalhos e o primeiro uso, desenhados de um jeito só",
  },
  body: [
    {
      en: "A banner now means something that holds, as a lost connection or a stopped Telegram, and a toast something that just happened and goes by itself; each looks the same on every platform. On Android, Try now and Change server are small actions in the banner instead of two large buttons, and every screen has the same header, with a round Back.",
      "pt-BR":
        "Um banner agora quer dizer algo que continua, como uma conexão perdida ou um Telegram parado, e um aviso rápido, algo que acabou de acontecer e some sozinho; cada um tem a mesma cara em todas as plataformas. No Android, Tentar agora e Trocar de servidor viram ações pequenas no banner em vez de dois botões grandes, e toda tela tem o mesmo cabeçalho, com um Voltar redondo.",
    },
    {
      en: "The first run keeps the same margins as the rest, and each AI account reads in two lines, so “Not connected” no longer breaks into three on a phone.",
      "pt-BR":
        "O primeiro uso mantém as mesmas margens do resto, e cada conta de IA fica em duas linhas, então “Não conectado” não quebra mais em três no celular.",
    },
  ],
  pulls: [580],
};

export const v0_25_0: ReleaseNotes = {
  version: "0.25.0",
  summary: {
    en: "Updates come by themselves, while no one is at work, and the last rough edges of the look are gone: empty screens say what to do next, icons sit centred, and notices and headers are drawn one way. It pins T3 Code 0.1.13.",
    "pt-BR":
      "As atualizações chegam sozinhas, enquanto ninguém está trabalhando, e as últimas arestas do visual se foram: telas vazias dizem o que fazer em seguida, os ícones ficam centralizados, e avisos e cabeçalhos são desenhados de um jeito só. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Your server and desktop app update by themselves while no one is at work, with no dialog in the way.",
        "pt-BR":
          "O seu servidor e o app para computador se atualizam sozinhos enquanto ninguém está trabalhando, sem diálogo no caminho.",
      },
      feature: updatesByThemselves,
    },
    {
      text: {
        en: "An empty screen says what to do next.",
        "pt-BR": "Uma tela vazia diz o que fazer em seguida.",
      },
      feature: emptyStates,
    },
    {
      text: {
        en: "Icons that looked off centre in round buttons now look centred.",
        "pt-BR": "Ícones que pareciam tortos nos botões redondos agora parecem centralizados.",
      },
      feature: centredIcons,
    },
    {
      text: {
        en: "Notices, Android’s headers and the first run are drawn one way.",
        "pt-BR": "Avisos, os cabeçalhos do Android e o primeiro uso são desenhados de um jeito só.",
      },
      feature: noticesAndHeaders,
    },
  ],
  areas: [
    {
      title: { en: "Updates", "pt-BR": "Atualizações" },
      features: [updatesByThemselves],
    },
    {
      title: { en: "Look", "pt-BR": "Visual" },
      features: [emptyStates, centredIcons, noticesAndHeaders],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.24.0 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.24.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "This update itself still asks, as before: updates come by themselves from the next one on, once the server and the app are both on 0.25.0. Both switches start on, the server’s for every server already installed; turn them off in Settings → About and updates to be asked each time.",
        "pt-BR":
          "Esta atualização ainda pergunta, como antes: as atualizações chegam sozinhas a partir da próxima, quando o servidor e o app estiverem os dois na 0.25.0. As duas chaves começam ligadas, a do servidor para todo servidor já instalado; desligue em Configurações → Sobre e atualizações para ser perguntado a cada vez.",
      },
    },
    {
      text: {
        en: "A browser tab doesn’t reload by itself after its server updates by itself: reload it to get the new version.",
        "pt-BR":
          "Uma aba do navegador não recarrega sozinha depois que o servidor dela se atualiza sozinho: recarregue para pegar a versão nova.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.24.0 puts back the databases from the snapshot, without the new setting.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.24.0 devolve os bancos de dados do snapshot, sem a configuração nova.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "The server updating itself, and the desktop app restarting while you’re away and bringing your windows back, were checked by tests, not yet with a real update from one release to the next.",
            "pt-BR":
              "O servidor se atualizar sozinho, e o app para computador reiniciar enquanto você está longe e trazer as suas janelas de volta, foram conferidos por testes, ainda não com uma atualização de verdade de uma versão para a outra.",
          },
        },
        {
          text: {
            en: "The desktop app on Windows, where the installer may show its own window while “Updating J3 Bots…” waits, and on Wayland, where how long you’ve been away may not be known: there it counts only hidden windows and a locked screen.",
            "pt-BR":
              "O app para computador no Windows, onde o instalador pode mostrar a própria janela enquanto “Atualizando o J3 Bots…” espera, e no Wayland, onde pode não dar para saber há quanto tempo você está longe: lá contam só as janelas escondidas e a tela bloqueada.",
          },
        },
        {
          text: {
            en: "Android’s new header, banners and empty screens were built and compiled, not yet tried on a phone.",
            "pt-BR":
              "O cabeçalho, os banners e as telas vazias novos do Android foram feitos e compilados, ainda não testados num celular.",
          },
        },
      ],
    },
  ],
};
