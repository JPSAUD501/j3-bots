// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.19.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const charcoal: Feature = {
  title: {
    en: "Dark mode is a soft charcoal",
    "pt-BR": "O modo escuro é um carvão suave",
  },
  body: [
    {
      en: "Dark mode is easier on the eyes than pure black now. Bubbles, cards, menus and the composer sit a step lighter than the ground, on the web, the desktop app, Android, and the browser’s and the system’s bars. Every device on the stock theme, Palco, moves to it, whether you picked Palco or never chose.",
      "pt-BR":
        "O modo escuro agora cansa menos os olhos que o preto puro. Balões, cartões, menus e o campo de mensagem ficam um tom mais claros que o fundo, na web, no app para computador, no Android e nas barras do navegador e do sistema. Todo aparelho no tema padrão, o Palco, passa para ele, tenha você escolhido o Palco ou nunca escolhido nada.",
    },
    {
      en: "Want pure black back? Pick the new Black theme. Any other theme you picked stays as it is.",
      "pt-BR":
        "Quer o preto puro de volta? Escolha o novo tema Preto. Qualquer outro tema que você escolheu continua como está.",
    },
  ],
  media: {
    kind: "image",
    file: "charcoal.webp",
    width: 1440,
    height: 854,
    alt: {
      en: "The app in dark mode: the list of bots, a conversation and a bot’s details, in soft charcoal greys, with the cards a step lighter than the ground.",
      "pt-BR":
        "O app no modo escuro: a lista de bots, uma conversa e os detalhes de um bot, em cinzas carvão suaves, com os cartões um tom mais claros que o fundo.",
    },
  },
  where: {
    en: "Settings → Appearance.",
    "pt-BR": "Configurações → Aparência.",
  },
  pulls: [474],
};

const releaseNotes: Feature = {
  title: {
    en: "What’s new, with pictures, after an update",
    "pt-BR": "Novidades, com imagens, depois de uma atualização",
  },
  body: [
    {
      en: "Each release is a page now: what it is for, its highlights, then every feature by area, with a picture or a short clip. It opens by itself once, the first time you open the app after your server updates, with every release you skipped, newest first.",
      "pt-BR":
        "Cada versão agora é uma página: para que ela serve, os destaques e depois cada novidade por área, com uma imagem ou um vídeo curto. Ela abre sozinha uma vez, na primeira vez que você abre o app depois que o seu servidor atualiza, com todas as versões que você pulou, da mais nova para a mais antiga.",
    },
    {
      en: "Rather it didn’t? Turn off Show what’s new after an update, at the page’s foot. The page stays in Settings → About and updates.",
      "pt-BR":
        "Prefere que não abra? Desligue Mostrar as novidades depois de uma atualização, no fim da página. A página continua em Configurações → Sobre e atualizações.",
    },
  ],
  media: {
    kind: "image",
    file: "whats-new.webp",
    width: 1152,
    height: 1350,
    alt: {
      en: "What’s new open on a release: its number and summary, its highlights, then the browser’s features, one with a picture.",
      "pt-BR":
        "As novidades abertas numa versão: o número e o resumo, os destaques e depois as novidades do navegador, uma com imagem.",
    },
  },
  where: {
    en: "Settings → About and updates → What’s new.",
    "pt-BR": "Configurações → Sobre e atualizações → Novidades.",
  },
  pulls: [476],
};

const browserWindow: Feature = {
  title: {
    en: "The browser always opens in its own window",
    "pt-BR": "O navegador sempre abre numa janela própria",
  },
  body: [
    {
      en: "In the desktop app the browser is never squeezed beside the conversation any more. The globe, in the sidebar just above Settings and on the folded list too, opens the browser’s window or brings it forward, and so do See on a bot’s tab, a link from a conversation and the browser’s shortcuts. Closing the window keeps its tabs for your bots, and it comes back where you left it. Right-click the globe for a new tab or a private one.",
      "pt-BR":
        "No app para computador o navegador não fica mais espremido ao lado da conversa. O globo, na barra lateral logo acima de Configurações e também na lista recolhida, abre a janela do navegador ou a traz para a frente, e o mesmo fazem o Ver na aba de um bot, um link de uma conversa e os atalhos do navegador. Fechar a janela mantém as abas para os seus bots, e ela volta onde você a deixou. Clique com o botão direito no globo para uma aba nova ou uma aba privada.",
    },
    {
      en: "On the web, a bot’s browser now fills the window, and on Android the globe sits in the list’s header beside Settings, no longer in a conversation’s.",
      "pt-BR":
        "Na web, o navegador de um bot agora ocupa a janela inteira, e no Android o globo fica no topo da lista, ao lado de Configurações, e não mais no topo de uma conversa.",
    },
  ],
  media: {
    kind: "image",
    file: "browser-globe.webp",
    width: 576,
    height: 182,
    alt: {
      en: "The foot of the sidebar: Browser, its globe with a green dot because a bot is on a tab, above Settings.",
      "pt-BR":
        "O pé da barra lateral: Navegador, com um ponto verde no globo porque um bot está numa aba, acima de Configurações.",
    },
  },
  pulls: [475],
};

const browserIcon: Feature = {
  title: {
    en: "J3 Browser has an icon of its own",
    "pt-BR": "O J3 Browser tem um ícone próprio",
  },
  body: [
    {
      en: "J3 Browser’s icon is J3 Bots’ mark with a bot’s pointer over it, so the two side by side on the taskbar are told apart at a glance.",
      "pt-BR":
        "O ícone do J3 Browser é a marca do J3 Bots com o ponteiro de um bot por cima, então os dois lado a lado na barra de tarefas se distinguem num relance.",
    },
    {
      en: "On Windows it is on the Start menu’s J3 Browser, a pinned J3 Browser, the jump list and the browser’s window. On Linux, the J3 Browser action of the deb and the browser’s window show it.",
      "pt-BR":
        "No Windows ele aparece no J3 Browser do menu Iniciar, no J3 Browser fixado, na lista de atalhos e na janela do navegador. No Linux, a ação J3 Browser do deb e a janela do navegador o mostram.",
    },
  ],
  media: {
    kind: "image",
    file: "j3-browser-icon.webp",
    width: 560,
    height: 192,
    alt: {
      en: "J3 Bots and J3 Browser pinned side by side on a light and a dark taskbar: the same white j3 on near-black, J3 Browser’s with a purple pointer in its lower corner.",
      "pt-BR":
        "J3 Bots e J3 Browser fixados lado a lado numa barra de tarefas clara e numa escura: o mesmo j3 branco sobre quase preto, o do J3 Browser com um ponteiro roxo no canto de baixo.",
    },
  },
  pulls: [477],
};

const pageWatch: Feature = {
  title: {
    en: "A bot can watch a part of a page for you",
    "pt-BR": "Um bot pode vigiar uma parte de uma página para você",
  },
  body: [
    {
      en: "Ask a bot to tell you when something on a page changes, such as a price, an open slot or an order’s status. Your server checks just that part of the page every so often, and the bot is woken only when it changes or reaches what you asked for, so quiet checks cost nothing of your plan.",
      "pt-BR":
        "Peça a um bot para avisar quando algo numa página mudar, como um preço, uma vaga que abre ou o status de um pedido. O seu servidor confere só essa parte da página de tempos em tempos, e o bot só é acordado quando ela muda ou chega ao que você pediu, então as conferências sem novidade não gastam nada do seu plano.",
    },
    {
      en: "The routine shows what the part says now and when it was checked. If the page asks you to sign in, or the site refuses, the watch stops, the routine is paused and says why; it never tries to get past a site’s checks.",
      "pt-BR":
        "A rotina mostra o que a parte diz agora e quando foi conferida. Se a página pedir para você entrar, ou o site recusar, a vigia para, a rotina é pausada e diz por quê; ela nunca tenta passar pelas verificações de um site.",
    },
  ],
  where: {
    en: "Ask in a bot’s conversation; the watch is in the bot’s details, under Routines.",
    "pt-BR": "Peça na conversa com um bot; a vigia fica nos detalhes do bot, em Rotinas.",
  },
  pulls: [478],
};

const folderWatch: Feature = {
  title: {
    en: "A routine can run when a file arrives in a folder",
    "pt-BR": "Uma rotina pode rodar quando chega um arquivo numa pasta",
  },
  body: [
    {
      en: "Give your bots a folder in Settings → Folders, such as Downloads, then ask a bot to deal with what lands there: a statement to file, an invoice to log, scans to sort. The routine runs once a file has finished arriving, with a copy of it in the bot’s files, and files that arrive together run it once.",
      "pt-BR":
        "Dê uma pasta aos seus bots em Configurações → Pastas, como Downloads, e peça a um bot para cuidar do que chegar nela: um extrato para guardar, uma nota fiscal para lançar, digitalizações para organizar. A rotina roda quando o arquivo termina de chegar, com uma cópia dele nos arquivos do bot, e arquivos que chegam juntos rodam a rotina uma vez só.",
    },
    {
      en: "A folder can be on the server or on the computer where the desktop app runs. Downloads still in progress and temporary files are passed over. What arrives while the server or the app is off runs the routine once it is back. Bots can watch only the folders you add.",
      "pt-BR":
        "A pasta pode estar no servidor ou no computador onde roda o app para computador. Downloads ainda em andamento e arquivos temporários são ignorados. O que chegar enquanto o servidor ou o app estiver desligado roda a rotina quando ele voltar. Os bots só podem vigiar as pastas que você adicionar.",
    },
  ],
  where: {
    en: "Settings → Folders, then ask in a bot’s conversation; the routine is in the bot’s details, under Routines.",
    "pt-BR":
      "Configurações → Pastas, depois peça na conversa com um bot; a rotina fica nos detalhes do bot, em Rotinas.",
  },
  pulls: [482],
};

export const v0_19_0: ReleaseNotes = {
  version: "0.19.0",
  summary: {
    en: "Dark mode is a soft charcoal, with pure black kept as a theme of its own, the browser always opens in its own window, a bot can watch a part of a page for you, a routine can run when a file arrives in a folder, and each release now opens as a page of what it brought, with pictures, the first time you open the app after an update. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O modo escuro é um carvão suave, com o preto puro guardado como um tema próprio, o navegador sempre abre numa janela própria, um bot pode vigiar uma parte de uma página para você, uma rotina pode rodar quando chega um arquivo numa pasta, e cada versão agora abre como uma página do que ela trouxe, com imagens, na primeira vez que você abre o app depois de uma atualização. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Dark mode is a soft charcoal; pure black is the Black theme.",
        "pt-BR": "O modo escuro é um carvão suave; o preto puro é o tema Preto.",
      },
      feature: charcoal,
    },
    {
      text: {
        en: "A bot can watch a part of a page and tell you when it changes.",
        "pt-BR": "Um bot pode vigiar uma parte de uma página e avisar quando ela mudar.",
      },
      feature: pageWatch,
    },
    {
      text: {
        en: "A routine can run when a file arrives in Downloads, or another folder you give.",
        "pt-BR":
          "Uma rotina pode rodar quando chega um arquivo em Downloads, ou noutra pasta que você der.",
      },
      feature: folderWatch,
    },
    {
      text: {
        en: "What’s new opens after an update, with pictures and clips.",
        "pt-BR": "As novidades abrem depois de uma atualização, com imagens e vídeos.",
      },
      feature: releaseNotes,
    },
    {
      text: {
        en: "The browser always opens in its own window, from the globe by Settings.",
        "pt-BR":
          "O navegador sempre abre numa janela própria, pelo globo ao lado de Configurações.",
      },
      feature: browserWindow,
    },
  ],
  areas: [
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [browserWindow, browserIcon],
    },
    {
      title: { en: "Appearance", "pt-BR": "Aparência" },
      features: [charcoal],
    },
    {
      title: { en: "Routines", "pt-BR": "Rotinas" },
      features: [pageWatch, folderWatch],
    },
    {
      title: { en: "Updates", "pt-BR": "Atualizações" },
      features: [releaseNotes],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.18.0 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.18.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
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
              en: "0078 makes room for the new built-in Black theme: a theme you or a bot saved under the id `preto`, if there is one, moves to `preto-2` (or the next free id), with its image, and stays your default if it was. A device that showed it shows the built-in Black instead: pick it again in Settings → Appearance.",
              "pt-BR":
                "0078 abre espaço para o novo tema Preto embutido: um tema que você ou um bot salvou com o id `preto`, se houver, passa para `preto-2` (ou o próximo id livre), com a imagem, e continua o padrão se era. Um aparelho que o mostrava passa a mostrar o Preto embutido: escolha-o de novo em Configurações → Aparência.",
            },
            {
              en: "0079 adds where each page watch stands, and lets a conversation hold a watch routine’s changes and runs. It rewrites the conversations’ entries in place, which takes a moment on a large history.",
              "pt-BR":
                "0079 guarda onde cada vigia de página está e deixa uma conversa registrar as mudanças e execuções de uma rotina de vigia. Ela reescreve as entradas das conversas no lugar, o que leva um instante num histórico grande.",
            },
            {
              en: "0081 adds the folders you give bots and where each folder watch stands, and lets a routine’s runs keep the files they were for. No row you have changes.",
              "pt-BR":
                "0081 guarda as pastas que você dá aos bots e onde cada vigia de pasta está, e deixa as execuções de uma rotina guardarem os arquivos para os quais rodaram. Nenhuma linha que você tem muda.",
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
        en: "A 0.18.0 app does not know the Black theme: where the default for new devices is Black, it shows Palco as it was, in pure black, and a bot’s offer of Black shows as a theme that was deleted. A 0.19.0 app on a 0.18.0 server can’t make Black the default for new devices.",
        "pt-BR":
          "Um app 0.18.0 não conhece o tema Preto: onde o padrão para aparelhos novos é o Preto, ele mostra o Palco como era, em preto puro, e a oferta do Preto por um bot aparece como um tema que foi apagado. Um app 0.19.0 num servidor 0.18.0 não consegue tornar o Preto o padrão para aparelhos novos.",
      },
    },
    {
      text: {
        en: "A 0.18.0 app does not show a routine that watches a page, nor its changes in the conversation: update the app to see them. The bot is told of every change either way.",
        "pt-BR":
          "Um app 0.18.0 não mostra uma rotina que vigia uma página, nem as mudanças dela na conversa: atualize o app para vê-las. O bot fica sabendo de toda mudança de qualquer jeito.",
      },
    },
    {
      text: {
        en: "Folders need both sides on 0.19.0: a 0.18.0 app has no Settings → Folders and does not show a folder routine, and a 0.18.0 desktop app gives the server none of its computer’s folders. A 0.19.0 app on a 0.18.0 server shows no Folders page.",
        "pt-BR":
          "As pastas precisam dos dois lados na 0.19.0: um app 0.18.0 não tem Configurações → Pastas e não mostra uma rotina de pasta, e um app para computador 0.18.0 não dá ao servidor nenhuma pasta do computador dele. Um app 0.19.0 num servidor 0.18.0 não mostra a página Pastas.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.18.0 puts back the databases from the snapshot, so a theme 0078 moved goes back to `preto`. An app put back to 0.18.0 shows Palco in pure black again, and a device that picked Black shows the server’s default.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.18.0 devolve os bancos de dados do snapshot, então um tema que a 0078 moveu volta para `preto`. Um app de volta à 0.18.0 mostra o Palco em preto puro de novo, e um aparelho que escolheu o Preto mostra o padrão do servidor.",
      },
    },
    {
      text: {
        en: "The snapshot is from before the folders, so a rollback forgets the folders you gave and the routines that watch them. The copies a run already put in a bot’s files stay.",
        "pt-BR":
          "O snapshot é de antes das pastas, então voltar atrás esquece as pastas que você deu e as rotinas que vigiam elas. As cópias que uma execução já pôs nos arquivos de um bot ficam.",
      },
    },
    {
      text: {
        en: "The web client a 0.18.0 server serves opens a bot’s browser beside the conversation again, with the globe in the conversation’s header. A desktop app put back to 0.18.0 does too, forgets where the browser’s own window was, and folds the list while the browser is open.",
        "pt-BR":
          "O cliente web que um servidor 0.18.0 serve volta a abrir o navegador de um bot ao lado da conversa, com o globo no topo da conversa. Um app para computador de volta à 0.18.0 também, esquece onde estava a janela própria do navegador e recolhe a lista enquanto o navegador está aberto.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "The charcoal palette on Android, its system bars and its splash screen, checked only by the generated theme and its tests.",
            "pt-BR":
              "A paleta carvão no Android, as barras do sistema e a tela de abertura, conferidas só pelo tema gerado e pelos testes dele.",
          },
        },
        {
          text: {
            en: "The browser’s window coming back where it was after a restart, which no test covers.",
            "pt-BR":
              "A janela do navegador voltando para onde estava depois de reiniciar, o que nenhum teste cobre.",
          },
        },
        {
          text: {
            en: "Page watches against real sites over days, and a watch that reads with the server’s browser on a Raspberry Pi, checked only by tests and one measured read.",
            "pt-BR":
              "Vigias de página em sites de verdade ao longo de dias, e uma vigia que lê com o navegador do servidor num Raspberry Pi, conferidas só por testes e uma leitura medida.",
          },
        },
        {
          text: {
            en: "Folder watches on macOS and Windows, on network drives and with a copy that stalls, checked only by tests on Linux.",
            "pt-BR":
              "Vigias de pasta no macOS e no Windows, em unidades de rede e com uma cópia que trava, conferidas só por testes no Linux.",
          },
        },
        {
          text: {
            en: "What’s new on Android, its pictures and clips and its opening after an update, checked only by its types and tests.",
            "pt-BR":
              "As novidades no Android, as imagens e vídeos e a abertura depois de uma atualização, conferidas só pelos tipos e testes delas.",
          },
        },
        {
          text: {
            en: "J3 Browser’s icon in Windows’ Start menu, taskbar and jump list, checked only as the files the app ships.",
            "pt-BR":
              "O ícone do J3 Browser no menu Iniciar, na barra de tarefas e na lista de atalhos do Windows, conferido só como os arquivos que o app leva.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "On Android, the splash screen and the home-screen widget are drawn in the stock charcoal, so a phone on Black shows charcoal until the app paints.",
            "pt-BR":
              "No Android, a tela de abertura e o widget da tela inicial são desenhados no carvão padrão, então um celular no Preto mostra carvão até o app desenhar.",
          },
        },
        {
          text: {
            en: "On a Mac, J3 Browser stays an item of the dock’s menu, with no icon there. On Linux, whether the app’s menu shows the J3 Browser action’s icon depends on the desktop.",
            "pt-BR":
              "No Mac, o J3 Browser continua um item do menu do Dock, sem ícone ali. No Linux, se o menu do app mostra o ícone da ação J3 Browser depende do ambiente de trabalho.",
          },
        },
        {
          text: {
            en: "A page watch reads words: a value only in a picture or a chart can’t be watched, and a site that shows its page only to a person refuses it. The server on your own computer, started by the desktop app, watches only pages that arrive with their text.",
            "pt-BR":
              "Uma vigia de página lê palavras: um valor só numa imagem ou num gráfico não pode ser vigiado, e um site que mostra a página só para uma pessoa recusa a vigia. O servidor no seu próprio computador, iniciado pelo app para computador, só vigia páginas que já chegam com o texto.",
          },
        },
        {
          text: {
            en: "What’s new loads its pictures and clips from GitHub: a device that can’t reach it reads each one’s description in its place.",
            "pt-BR":
              "As novidades carregam as imagens e vídeos do GitHub: um aparelho que não o alcança lê a descrição de cada um no lugar.",
          },
        },
      ],
    },
  ],
};
