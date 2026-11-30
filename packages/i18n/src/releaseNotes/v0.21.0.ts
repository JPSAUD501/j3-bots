// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.21.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const telegramSetup: Feature = {
  title: {
    en: "Set Telegram up in three short steps",
    "pt-BR": "Configure o Telegram em três passos curtos",
  },
  body: [
    {
      en: "Settings → Telegram walks you through it one step at a time: open BotFather, with a name and a username ready to copy, paste your hub’s token, and link your account. On a computer, each link to Telegram has a QR code beside it, so you can do it in Telegram on your phone, and so does Put on Telegram in a bot’s details.",
      "pt-BR":
        "Configurações → Telegram leva você um passo de cada vez: abra o BotFather, com um nome e um nome de usuário prontos para copiar, cole o token do seu hub e conecte a sua conta. No computador, cada link para o Telegram tem um QR code ao lado, para você fazer isso no Telegram do celular, e o Colocar no Telegram nos detalhes de um bot também.",
    },
    {
      en: "You no longer turn on Bot Management in BotFather: J3 Bots turns it on for your hub itself, so your hub creates your bots’ Telegram bots. If it can’t, Settings says so, with how to turn it on yourself, and J3 Bots tries again every few minutes.",
      "pt-BR":
        "Você não precisa mais ligar o Bot Management no BotFather: o J3 Bots o liga sozinho no seu hub, para ele criar os bots do Telegram dos seus bots. Se não conseguir, as Configurações dizem isso, com como ligar você mesmo, e o J3 Bots tenta de novo a cada poucos minutos.",
    },
  ],
  where: {
    en: "Settings → Telegram.",
    "pt-BR": "Configurações → Telegram.",
  },
  pulls: [501],
};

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

const browserBatches: Feature = {
  title: {
    en: "Bots do several steps on a page at once",
    "pt-BR": "Os bots fazem vários passos numa página de uma vez",
  },
  body: [
    {
      en: "A bot that knows what comes next, such as filling a form and sending it, can now go to a page, click, type, press keys and wait in one go, of up to 25 steps, and read the page once at the end. It stops at the first step that fails, or as soon as you start using the tab.",
      "pt-BR":
        "Um bot que já sabe o que vem depois, como preencher um formulário e enviá-lo, agora pode ir a uma página, clicar, digitar, apertar teclas e esperar de uma vez, em até 25 passos, e ler a página uma vez só no fim. Ele para no primeiro passo que falhar, ou assim que você começar a usar a aba.",
    },
    {
      en: "In the conversation, it is one line, “Used the browser · 6 steps”, that opens to each step, marked done or failed. Where it stopped short, the line says so, and the steps after it say they didn’t run.",
      "pt-BR":
        "Na conversa, isso é uma linha, “Usou o navegador · 6 passos”, que abre cada passo, marcado como feito ou com falha. Onde ele parou antes do fim, a linha diz isso, e os passos seguintes dizem que não rodaram.",
    },
  ],
  where: {
    en: "A bot’s work in a conversation, in every app.",
    "pt-BR": "O trabalho de um bot numa conversa, em todos os apps.",
  },
  pulls: [506],
};

const googleSignIn: Feature = {
  title: {
    en: "Sign in with Google works on sites like Mercado Livre",
    "pt-BR": "Entrar com o Google funciona em sites como o Mercado Livre",
  },
  body: [
    {
      en: "Some sites, Mercado Livre among them, left their “Sign in with Google” button out of the desktop app’s browser: the name it gave itself had “bots” in it, so they took it for a robot. The browser now calls itself J3, and the button shows and opens Google’s sign-in, as in any other browser.",
      "pt-BR":
        "Alguns sites, como o Mercado Livre, não mostravam o botão “Fazer login com o Google” no navegador do app para computador: o nome com que ele se apresentava tinha “bots”, então eles o tomavam por um robô. Agora o navegador se chama J3, e o botão aparece e abre o login do Google, como em qualquer outro navegador.",
    },
  ],
  pulls: [502],
};

const setUpAppsFromTheWeb: Feature = {
  title: {
    en: "Set up the desktop app and the Android app from the web",
    "pt-BR": "Configure o app para computador e o app Android pela web",
  },
  body: [
    {
      en: "In a web browser, Settings → Devices now has Apps. Set up opens J3 Bots on your computer, which shows your server’s address and asks before it connects: press Connect and you’re in, with nothing to type. Not installed yet? The same place offers the right download for your system.",
      "pt-BR":
        "Num navegador web, Configurações → Dispositivos agora tem Apps. Configurar abre o J3 Bots no seu computador, que mostra o endereço do seu servidor e pergunta antes de conectar: toque em Conectar e pronto, sem digitar nada. Ainda não instalou? O mesmo lugar oferece o download certo para o seu sistema.",
    },
    {
      en: "For the Android app, scan the QR code with your phone. The page it opens downloads the app, says how to install it, then opens it to connect, again asking first. Each link works once and only for a few minutes.",
      "pt-BR":
        "Para o app Android, escaneie o QR code com o celular. A página que ele abre baixa o app, diz como instalar e depois abre o app para conectar, também perguntando antes. Cada link funciona uma vez e só por alguns minutos.",
    },
  ],
  where: {
    en: "Settings → Devices → Apps, in the web app.",
    "pt-BR": "Configurações → Dispositivos → Apps, no app web.",
  },
  pulls: [509],
};

const shorterPages: Feature = {
  title: {
    en: "The page a bot reads is about 30% shorter",
    "pt-BR": "A página que um bot lê está uns 30% mais curta",
  },
  body: [
    {
      en: "When a bot reads a page in its browser, where each part of the page sits is left out unless the bot asks for it. Every button, link and field stays as it was, so the bot acts on the page as before.",
      "pt-BR":
        "Quando um bot lê uma página no navegador dele, onde cada parte da página fica é deixado de fora, a não ser que o bot peça. Todo botão, link e campo continua como estava, então o bot age na página como antes.",
    },
    {
      en: "When it asks, the places of what sits in a frame inside the page, such as a chat box, are now right, and a picture of the page says how it lines up with the page, so a click at a place the bot picked lands there.",
      "pt-BR":
        "Quando ele pede, os lugares do que fica num quadro dentro da página, como uma caixa de chat, agora estão certos, e uma imagem da página diz como ela se alinha com a página, então um clique num lugar que o bot escolheu cai ali.",
    },
  ],
  where: {
    en: "A bot’s work in its browser.",
    "pt-BR": "O trabalho de um bot no navegador dele.",
  },
  pulls: [520],
};

const littleOnesOpen: Feature = {
  title: {
    en: "See what your bots’ little ones did",
    "pt-BR": "Veja o que os filhotes dos seus bots fizeram",
  },
  body: [
    {
      en: "When a bot splits into little ones, press one to read what it was asked, the steps it took and what it found, and open the little ones it handed work to in turn. While it works, what it did grows as it goes; once it ends, it stays there to read with the turn.",
      "pt-BR":
        "Quando um bot se divide em filhotes, toque num deles para ler o que pediram a ele, os passos que deu e o que encontrou, e abra os filhotes a quem ele passou trabalho. Enquanto ele trabalha, o que ele fez cresce conforme avança; quando termina, fica lá para ler junto com o turno.",
    },
    {
      en: "Little ones that are home are listed with the turn’s steps, so you can still open one after the work folds.",
      "pt-BR":
        "Os filhotes que já voltaram aparecem com os passos do turno, para você ainda abrir um depois que o trabalho se recolhe.",
    },
  ],
  where: {
    en: "A little one under a bot’s face, or the turn’s steps, in the web app, the desktop app and the Android app.",
    "pt-BR":
      "Um filhote sob o rosto de um bot, ou os passos do turno, no app web, no app para computador e no app Android.",
  },
  pulls: [518],
};

const sitesApart: Feature = {
  title: {
    en: "Each app on vercel.app, github.io and the like is a site of its own",
    "pt-BR": "Cada app no vercel.app, github.io e afins é um site à parte",
  },
  body: [
    {
      en: "Settings → Browser lists your sign-in to an app such as myapp.vercel.app on its own, and clearing its data leaves the other apps on vercel.app signed in. Before, they were all one site, vercel.app, and clearing it signed you out of every one.",
      "pt-BR":
        "Configurações → Navegador lista o seu login num app como myapp.vercel.app à parte, e apagar os dados dele mantém os outros apps do vercel.app conectados. Antes, todos eram um site só, vercel.app, e apagá-lo desconectava você de todos.",
    },
  ],
  pulls: [514],
};

const chromeLink: Feature = {
  title: {
    en: "Stay signed in to your sites in your own Chrome and in J3 Bots",
    "pt-BR": "Fique conectado aos seus sites no seu próprio Chrome e no J3 Bots",
  },
  body: [
    {
      en: "J3 Link for Chrome is an extension for your own Chrome, Edge or Brave. Share a site from its button, and that site stays signed in both there and in J3 Bots, either way: sign in on one side and the other follows, and your bots browse it signed in as you. Only the sites you share cross, one by one, each with your browser’s own question, and the extension talks only to the J3 Bots app on the same computer, never over the network. It works on Windows too, where Chrome keeps its sign-ins from other apps, since your browser hands them over itself.",
      "pt-BR":
        "O J3 Link for Chrome é uma extensão para o seu próprio Chrome, Edge ou Brave. Compartilhe um site pelo botão dela, e esse site fica com o login feito tanto lá quanto no J3 Bots, nos dois sentidos: entre de um lado e o outro acompanha, e seus bots navegam nele com a sua conta. Só os sites que você compartilha passam, um por um, cada um com a pergunta do seu próprio navegador, e a extensão fala só com o app J3 Bots no mesmo computador, nunca pela rede. Funciona no Windows também, onde o Chrome guarda os logins longe de outros apps, já que o próprio navegador os entrega.",
    },
    {
      en: "You load it yourself, with Developer mode on in your browser’s extensions page: Settings shows the steps, opens the folder, and says when the app carries a newer J3 Link than your browser runs. Unlink it, from the extension or from Settings, and J3 Bots asks whether to stay signed in to those sites. In Chrome on Windows, Google may keep its own sign-in tied to that Chrome.",
      "pt-BR":
        "Você mesmo a carrega, com o Modo do desenvolvedor ligado na página de extensões do navegador: as Configurações mostram os passos, abrem a pasta e avisam quando o app traz um J3 Link mais novo do que o que o seu navegador usa. Desvincule, pela extensão ou pelas Configurações, e o J3 Bots pergunta se continua conectado a esses sites. No Chrome no Windows, o Google pode manter o próprio login preso àquele Chrome.",
    },
  ],
  where: {
    en: "Settings → Browser → Chrome, Edge and Brave, in the desktop app.",
    "pt-BR": "Configurações → Navegador → Chrome, Edge e Brave, no app para computador.",
  },
  pulls: [514, 516, 517],
};

const browserWindows: Feature = {
  title: {
    en: "J3 Browser opens more than one window",
    "pt-BR": "O J3 Browser abre mais de uma janela",
  },
  body: [
    {
      en: "New window, in the browser’s menu or Ctrl+N, opens another window with tabs of its own. Drag a tab off the strip and it takes a window of its own along, as Move tab to new window in its menu does; drag it onto another window’s strip and it goes in there. Searching the tabs finds a tab in any window. A bot’s new tab opens in the window you used last.",
      "pt-BR":
        "Nova janela, no menu do navegador ou Ctrl+N, abre outra janela com abas próprias. Arraste uma aba para fora da faixa e ela leva uma janela só dela, como Mover aba para uma nova janela no menu dela faz; arraste-a para a faixa de outra janela e ela entra lá. A busca de abas encontra uma aba em qualquer janela. Uma aba nova de um bot abre na janela que você usou por último.",
    },
    {
      en: "Closing a window keeps its tabs open for your bots, and the globe opens it again with them; after a restart, each window comes back where it was, with its tabs. Ctrl+Shift+W closes the window you are in, a tab’s menu also opens a new tab right after it, and with the window maximized the tabs reach the top of the screen.",
      "pt-BR":
        "Fechar uma janela mantém as abas dela abertas para os seus bots, e o globo a abre de novo com elas; depois de reiniciar, cada janela volta onde estava, com as suas abas. Ctrl+Shift+W fecha a janela em que você está, o menu de uma aba também abre uma aba nova logo depois dela, e com a janela maximizada as abas vão até o topo da tela.",
    },
  ],
  where: {
    en: "The browser’s menu and a tab’s menu, in the desktop app.",
    "pt-BR": "O menu do navegador e o menu de uma aba, no app para computador.",
  },
  pulls: [511, 513],
};

const addresses: Feature = {
  title: {
    en: "Your browser fills in your addresses",
    "pt-BR": "Seu navegador preenche os seus endereços",
  },
  body: [
    {
      en: "After you send a form with an address in the desktop app’s browser, it asks to save it in Secrets. The next time you click into an address field, your saved addresses show in a list under it: pick one and the form fills in, ready for you to check and send. You can also add and edit addresses in Settings → Secrets, and bring them in from Chrome, Edge, Brave or Firefox in Settings → Browser.",
      "pt-BR":
        "Depois que você envia um formulário com um endereço no navegador do app para computador, ele pergunta se quer salvá-lo em Segredos. Na próxima vez que você clicar num campo de endereço, os seus endereços salvos aparecem numa lista embaixo dele: escolha um e o formulário é preenchido, pronto para você conferir e enviar. Você também pode adicionar e editar endereços em Configurações → Segredos, e trazê-los do Chrome, Edge, Brave ou Firefox em Configurações → Navegador.",
    },
    {
      en: "A bot you allow can fill a form with one of your addresses too, without ever seeing it. Addresses you save from a form or bring in are yours alone until you allow a bot.",
      "pt-BR":
        "Um bot que você permitir também pode preencher um formulário com um dos seus endereços, sem nunca vê-lo. Os endereços que você salva de um formulário ou traz de outro navegador são só seus até você permitir um bot.",
    },
  ],
  where: {
    en: "The desktop app’s browser, and Settings → Secrets.",
    "pt-BR": "O navegador do app para computador, e Configurações → Segredos.",
  },
  pulls: [515],
};

const cards: Feature = {
  title: {
    en: "Your browser fills in your cards, once you confirm",
    "pt-BR": "Seu navegador preenche os seus cartões, depois que você confirma",
  },
  body: [
    {
      en: "After you pay with a card in the desktop app’s browser, it asks to save it in Secrets, without its security code, which is never saved. The next time you click into a card field, even one a payment service shows inside the shop’s page, your cards show in a list under it: pick one, confirm with Touch ID on a Mac that has it or with Fill, and the card fills in where Chrome would fill it. Then type the security code and pay.",
      "pt-BR":
        "Depois que você paga com um cartão no navegador do app para computador, ele pergunta se quer salvá-lo em Segredos, sem o código de segurança, que nunca é salvo. Na próxima vez que você clicar num campo de cartão, mesmo num que um serviço de pagamento mostra dentro da página da loja, os seus cartões aparecem numa lista embaixo dele: escolha um, confirme com o Touch ID num Mac que tenha ou com Preencher, e o cartão é preenchido onde o Chrome o preencheria. Aí digite o código de segurança e pague.",
    },
    {
      en: "You can also add and edit cards in Settings → Secrets, and bring them in from Chrome, Chromium, Edge or Brave on Linux and macOS in Settings → Browser. A bot you allow can fill a form with one of your cards too, without ever seeing it.",
      "pt-BR":
        "Você também pode adicionar e editar cartões em Configurações → Segredos, e trazê-los do Chrome, Chromium, Edge ou Brave no Linux e no macOS em Configurações → Navegador. Um bot que você permitir também pode preencher um formulário com um dos seus cartões, sem nunca vê-lo.",
    },
  ],
  where: {
    en: "The desktop app’s browser, and Settings → Secrets.",
    "pt-BR": "O navegador do app para computador, e Configurações → Segredos.",
  },
  pulls: [531],
};

const computerLink: Feature = {
  title: {
    en: "Let your bots use this computer",
    "pt-BR": "Deixe seus bots usarem este computador",
  },
  body: [
    {
      en: "With the desktop app connected to your server, Settings → This computer lets the bots you pick run commands on the computer, as you, and read, write and list files in the folders you add. It says plainly what that means first: commands can do anything your account can, anywhere on the computer; the folders limit only the bots’ file tools, and a command can still read or change any file you can.",
      "pt-BR":
        "Com o app para computador conectado ao seu servidor, Configurações → Este computador deixa os bots que você escolher rodarem comandos no computador, como você, e lerem, escreverem e listarem arquivos nas pastas que você adicionar. Antes, ele diz com clareza o que isso significa: os comandos podem fazer tudo o que a sua conta pode, em qualquer lugar do computador; as pastas limitam só as ferramentas de arquivos dos bots, e um comando ainda pode ler ou mudar qualquer arquivo que você pode.",
    },
    {
      en: "Each command shows in the conversation as “Ran a command on” the computer, with its newest line while it runs and its output once it ends. Approvals ask first, as for anything else. Closing the window keeps the app in the tray, still connected; when the computer sleeps or the app quits, bots are told it is out of reach, and your choices come back with it. Only turning the switch off, or moving the app to another server, makes the server forget them.",
      "pt-BR":
        "Cada comando aparece na conversa como “Rodou um comando em” o computador, com a linha mais recente enquanto roda e a saída quando termina. As aprovações perguntam antes, como para qualquer outra coisa. Fechar a janela deixa o app na bandeja, ainda conectado; quando o computador dorme ou o app fecha, os bots ficam sabendo que ele está fora de alcance, e suas escolhas voltam com ele. Só desligar a chave, ou passar o app para outro servidor, faz o servidor esquecê-las.",
    },
  ],
  where: {
    en: "Settings → This computer, in the desktop app connected to a server.",
    "pt-BR": "Configurações → Este computador, no app para computador conectado a um servidor.",
  },
  pulls: [507, 508],
};

const livelierBots: Feature = {
  title: {
    en: "Bots with more life, and more to say when you tap them",
    "pt-BR": "Bots com mais vida, e mais respostas quando você toca neles",
  },
  body: [
    {
      en: "Your bots breathe, blink and look around less like clockwork: never on the same beat, and each shape with a few moves of its own. Left alone for a while, a bot calms down and dozes until something wakes it. A bot that waits for you calls less and less often instead of hopping every few seconds.",
      "pt-BR":
        "Seus bots respiram, piscam e olham em volta menos como um relógio: nunca no mesmo ritmo, e cada forma com alguns movimentos seus. Deixado sozinho um tempo, um bot se acalma e cochila até algo acordá-lo. Um bot que espera por você chama cada vez menos, em vez de pular a cada poucos segundos.",
    },
    {
      en: "Tap a bot a few times in a row: it hops, laughs, twirls, blushes and, at the fifth, gets dizzy and shakes it off. Hold it down a moment and let go, and it leaps. A bot stuck on an error only wobbles. With reduced motion on, a bot only breathes and blinks, and answers a tap with a smile of its eye.",
      "pt-BR":
        "Toque num bot algumas vezes seguidas: ele pula, ri, gira, fica corado e, na quinta, fica tonto e se recompõe. Segure-o um instante e solte, e ele salta. Um bot travado num erro só balança. Com movimento reduzido ligado, um bot só respira e pisca, e responde a um toque com um sorriso no olho.",
    },
  ],
  where: {
    en: "Any bot’s face, in the roster, a conversation or its details.",
    "pt-BR": "O rosto de qualquer bot, na lista, numa conversa ou nos detalhes.",
  },
  pulls: [510],
};

export const v0_21_0: ReleaseNotes = {
  version: "0.21.0",
  summary: {
    en: "Bots can use your computer through the desktop app, with the bots and folders you pick. Setting Telegram up takes three short steps, with QR codes for your phone, and J3 Bots turns on your hub’s Bot Management itself. Your own Chrome, Edge or Brave stays signed in to the sites you choose as J3 Bots is, with J3 Link for Chrome. The web and Android apps open your bots’ browser on the server whenever you want, to start a tab of your own. In the desktop app, the browser opens more than one window, saves and fills in your addresses and cards, and Sign in with Google works on sites that took it for a robot. The web sets up the desktop and Android apps with one link. Press a bot’s little one to see what it did. Your bots have more life, and more to say when you tap them. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Os bots podem usar o seu computador pelo app para computador, com os bots e as pastas que você escolher. Configurar o Telegram leva três passos curtos, com QR codes para o celular, e o J3 Bots liga sozinho o Bot Management do seu hub. Seu próprio Chrome, Edge ou Brave fica conectado aos sites que você escolher como o J3 Bots, com o J3 Link for Chrome. Os apps web e Android abrem o navegador dos seus bots no servidor quando você quiser, para abrir uma aba sua. No app para computador, o navegador abre mais de uma janela, salva e preenche os seus endereços e cartões, e Entrar com o Google funciona em sites que o tomavam por um robô. A web configura os apps para computador e Android com um link. Toque num filhote de um bot para ver o que ele fez. Seus bots têm mais vida, e mais respostas quando você toca neles. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Set Telegram up in three short steps, with QR codes for your phone.",
        "pt-BR": "Configure o Telegram em três passos curtos, com QR codes para o celular.",
      },
      feature: telegramSetup,
    },
    {
      text: {
        en: "Share a site from your own Chrome, Edge or Brave, and stay signed in to it there and in J3 Bots.",
        "pt-BR":
          "Compartilhe um site do seu próprio Chrome, Edge ou Brave e fique conectado a ele lá e no J3 Bots.",
      },
      feature: chromeLink,
    },
    {
      text: {
        en: "Open your bots’ browser from the web or your phone whenever you want, and start a tab of your own.",
        "pt-BR":
          "Abra o navegador dos seus bots pela web ou pelo celular quando quiser, e comece uma aba sua.",
      },
      feature: serverBrowserOnTheWeb,
    },
    {
      text: {
        en: "Set up the desktop app or the Android app from the web: one link opens it and asks before it connects to your server.",
        "pt-BR":
          "Configure o app para computador ou o app Android pela web: um link abre o app e pergunta antes de conectar ao seu servidor.",
      },
      feature: setUpAppsFromTheWeb,
    },
    {
      text: {
        en: "Press a bot’s little one to see what it was asked, what it did and what it found.",
        "pt-BR":
          "Toque num filhote de um bot para ver o que pediram a ele, o que fez e o que encontrou.",
      },
      feature: littleOnesOpen,
    },
    {
      text: {
        en: "Tap a bot a few times in a row and see what it does.",
        "pt-BR": "Toque num bot algumas vezes seguidas e veja o que ele faz.",
      },
      feature: livelierBots,
    },
  ],
  areas: [
    {
      title: { en: "Your computer", "pt-BR": "O seu computador" },
      features: [computerLink],
    },
    {
      title: { en: "Telegram", "pt-BR": "Telegram" },
      features: [telegramSetup],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [
        chromeLink,
        serverBrowserOnTheWeb,
        browserBatches,
        googleSignIn,
        shorterPages,
        sitesApart,
        browserWindows,
        addresses,
        cards,
      ],
    },
    {
      title: { en: "Apps", "pt-BR": "Apps" },
      features: [setUpAppsFromTheWeb],
    },
    {
      title: { en: "Little ones", "pt-BR": "Filhotes" },
      features: [littleOnesOpen],
    },
    {
      title: { en: "Your bots", "pt-BR": "Seus bots" },
      features: [livelierBots],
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
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first. Once it runs, it turns on the Bot Management of a hub you set up before, if it was off.",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes. Depois que ele roda, ele liga o Bot Management de um hub que você configurou antes, se estava desligado.",
          },
        },
        {
          text: {
            en: "The desktop app and the Android app follow the server from the prompt. With Update automatically on, they also update themselves as they open. The deb and the Mac build link to this release. J3 Link for Chrome syncs once both the desktop app and the server are on 0.21.0.",
            "pt-BR":
              "O app para computador e o app Android seguem o servidor pelo aviso. Com Atualizar automaticamente ligado, eles também se atualizam ao abrir. O deb e a versão para Mac levam a esta versão. O J3 Link for Chrome sincroniza quando o app para computador e o servidor estão na 0.21.0.",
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
        en: "A 0.20.0 app shows Settings → Telegram as it did, without the steps. The server turns on your hub’s Bot Management all the same, and the app shows that your hub creates your bots’ Telegram bots.",
        "pt-BR":
          "Um app 0.20.0 mostra Configurações → Telegram como antes, sem os passos. O servidor liga o Bot Management do seu hub do mesmo jeito, e o app mostra que o seu hub cria os bots do Telegram dos seus bots.",
      },
    },
    {
      text: {
        en: "The browser’s new name comes with the desktop app: a 0.20.0 desktop app’s browser still gets no Google button on those sites, whatever its server runs.",
        "pt-BR":
          "O novo nome do navegador vem com o app para computador: o navegador de um app para computador 0.20.0 continua sem o botão do Google nesses sites, seja qual for a versão do servidor.",
      },
    },
    {
      text: {
        en: "A desktop app still on 0.20.0 can’t follow the setup link from Settings → Devices. Update it first, or connect it as before.",
        "pt-BR":
          "Um app para computador ainda na 0.20.0 não segue o link de configuração de Configurações → Dispositivos. Atualize-o antes, ou conecte como antes.",
      },
    },
    {
      text: {
        en: "A 0.20.0 desktop app’s browser keeps working with this server. Its tabs give a bot where each part of the page sits only when the bot asks, and then nothing for what sits in a frame inside the page.",
        "pt-BR":
          "O navegador de um app para computador 0.20.0 continua funcionando com este servidor. As abas dele dão a um bot onde cada parte da página fica só quando o bot pede, e aí nada para o que fica num quadro dentro da página.",
      },
    },
    {
      text: {
        en: "An app older than 0.21 doesn’t list your addresses and cards in Secrets, and its browser neither saves nor fills them. Your logins and other secrets show there as before.",
        "pt-BR":
          "Um app anterior à 0.21 não lista os seus endereços e cartões em Segredos, e o navegador dele não os salva nem preenche. Os seus logins e outros segredos aparecem lá como antes.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.20.0 puts back the databases from the snapshot, and the globe shows again only while a bot is on a tab, on the web and on Android. Bot Management stays on for your hub in Telegram, but a 0.20.0 server that had it as off asks you for each bot’s token until you paste your hub’s token again in Settings → Telegram. The older server has no computer link: the desktop app keeps trying to connect until the server is updated again, and only the primary bot is picked again. The apps keep talking to the older server. A browser linked with J3 Link waits, signed in as it was, until the server is on 0.21.0 again. A 0.20.0 server can’t read the secrets 0.21.0 kept, since they can hold addresses and cards: until you update again, your bots can’t sign in with saved logins, and connectors that use a secret wait.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.20.0 devolve os bancos de dados do snapshot, e o globo volta a aparecer só enquanto um bot está numa aba, na web e no Android. O Bot Management continua ligado no seu hub no Telegram, mas um servidor 0.20.0 que o tinha como desligado pede o token de cada bot até você colar o token do seu hub de novo em Configurações → Telegram. O servidor mais antigo não tem o link do computador: o app para computador continua tentando se conectar até o servidor ser atualizado de novo, e só o bot principal volta a estar escolhido. Os apps continuam falando com o servidor mais antigo. Um navegador vinculado pelo J3 Link espera, com os logins como estavam, até o servidor voltar à 0.21.0. Um servidor 0.20.0 não consegue ler os segredos que a 0.21.0 guardou, já que eles podem ter endereços e cartões: até você atualizar de novo, os seus bots não entram com logins salvos, e os conectores que usam um segredo esperam.",
      },
    },
    {
      text: {
        en: "A desktop app put back to 0.20.0 calls its browser by its old name again, so those sites leave the Google button out again.",
        "pt-BR":
          "Um app para computador de volta à 0.20.0 volta a chamar o navegador pelo nome antigo, então esses sites voltam a não mostrar o botão do Google.",
      },
    },
    {
      text: {
        en: "Settings → Devices then no longer offers to set up the apps. An app already connected stays connected.",
        "pt-BR":
          "Configurações → Dispositivos então não oferece mais configurar os apps. Um app já conectado continua conectado.",
      },
    },
    {
      text: {
        en: "After a rollback, little ones no longer open, and the newer apps show them as before. The histories saved meanwhile go with the snapshot.",
        "pt-BR":
          "Depois de voltar atrás, os filhotes não abrem mais, e os apps mais novos os mostram como antes. Os históricos salvos nesse meio-tempo vão embora com o snapshot.",
      },
    },
    {
      text: {
        en: "A desktop app put back to 0.20.0 can’t read the windows its browser kept, so it opens none of the last run’s tabs again. The server keeps the tabs it knew.",
        "pt-BR":
          "Um app para computador de volta à 0.20.0 não consegue ler as janelas que o navegador guardou, então não abre de novo nenhuma aba da última vez. O servidor continua com as abas que conhecia.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Letting bots use your computer was tried for real on Linux only, and before its last changes, which tests alone cover: how a command’s time is kept, what it inherits from the app, which paths the file tools refuse, and the goodbye said to a server the app leaves. On Windows, running a command in Windows PowerShell and stopping it were checked by tests on a build machine, not on a real computer. On macOS it has not been tried at all yet.",
            "pt-BR":
              "Deixar os bots usarem o seu computador foi testado de verdade só no Linux, e antes das últimas mudanças, que só testes cobrem: como o tempo de um comando é contado, o que ele herda do app, que caminhos as ferramentas de arquivos recusam, e a despedida dita a um servidor que o app deixa. No Windows, rodar um comando no Windows PowerShell e pará-lo foram conferidos por testes numa máquina de build, não num computador de verdade. No macOS ainda não foi testado.",
          },
        },
        {
          text: {
            en: "J3 Bots turning on a hub’s Bot Management itself was checked only by tests against a stand-in for Telegram. If Telegram doesn’t let it, Settings → Telegram says so, and you turn it on in BotFather as before.",
            "pt-BR":
              "O J3 Bots ligar sozinho o Bot Management de um hub foi conferido só por testes contra um substituto do Telegram. Se o Telegram não deixar, Configurações → Telegram diz isso, e você o liga no BotFather como antes.",
          },
        },
        {
          text: {
            en: "Setting Telegram up step by step, and its QR codes, were checked by tests and not yet scanned with a phone.",
            "pt-BR":
              "Configurar o Telegram passo a passo, e os QR codes, foram conferidos por testes e ainda não foram escaneados com um celular.",
          },
        },
        {
          text: {
            en: "J3 Link for Chrome was checked by tests, and its host against a real Node process, on Linux; on Windows, only its launcher, started as Chrome starts it from folders whose names aren’t in plain English letters. It was not tried in a real Chrome, Edge or Brave, nor set up on Windows or macOS, where the app registers it in the registry or in each browser’s own folder as their documentation says.",
            "pt-BR":
              "O J3 Link for Chrome foi conferido por testes, e o host dele contra um processo Node de verdade, no Linux; no Windows, só o lançador dele, iniciado como o Chrome o inicia, a partir de pastas com acentos no nome. Não foi testado num Chrome, Edge ou Brave de verdade, nem configurado no Windows ou no macOS, onde o app o registra no registro ou na pasta de cada navegador como a documentação deles diz.",
          },
        },
        {
          text: {
            en: "Saving and filling your addresses was checked by tests on made-up pages in Chrome. Bringing addresses in from another browser was checked by tests on made-up profiles. Neither has been tried on real shops or sign-up forms yet.",
            "pt-BR":
              "Salvar e preencher os seus endereços foi conferido por testes em páginas inventadas no Chrome. Trazer endereços de outro navegador foi conferido por testes em perfis inventados. Nenhum dos dois foi testado ainda em lojas ou cadastros de verdade.",
          },
        },
        {
          text: {
            en: "Saving and filling your cards, a payment service’s card fields inside a shop’s page included, was checked by tests on made-up pages in the desktop app. Bringing cards in from Chrome was checked by tests on made-up profiles, and Touch ID not at all, since no Mac ran the tests. None of it has been tried on a real shop yet.",
            "pt-BR":
              "Salvar e preencher os seus cartões, incluindo os campos de cartão de um serviço de pagamento dentro da página de uma loja, foi conferido por testes em páginas inventadas no app para computador. Trazer cartões do Chrome foi conferido por testes em perfis inventados, e o Touch ID não foi conferido, já que nenhum Mac rodou os testes. Nada disso foi testado ainda numa loja de verdade.",
          },
        },
        {
          text: {
            en: "The bots’ new life was tried in a prototype in a browser, and in the apps by tests: it has not been felt on a real phone yet.",
            "pt-BR":
              "A nova vida dos bots foi testada num protótipo no navegador, e nos apps por testes: ainda não foi sentida num celular de verdade.",
          },
        },
        {
          text: {
            en: "Opening a tab of your own in your bots’ browser from the web was checked by tests and against a server whose browser could not start, since its machine blocks Chrome’s sandbox until `j3-bots doctor` sets it up. From Android, by tests alone.",
            "pt-BR":
              "Abrir uma aba sua no navegador dos seus bots pela web foi conferido por testes e num servidor cujo navegador não conseguia abrir, já que a máquina dele bloqueia a sandbox do Chrome até o `j3-bots doctor` configurá-la. Pelo Android, só por testes.",
          },
        },
        {
          text: {
            en: "A bot doing several browser steps at once was checked by tests, with no bot of a real AI account using it yet.",
            "pt-BR":
              "Um bot fazendo vários passos no navegador de uma vez foi conferido por testes, sem que nenhum bot de uma conta de IA real o tenha usado ainda.",
          },
        },
        {
          text: {
            en: "Signing in with Google on Mercado Livre all the way: the button was tried up to Google’s sign-in page, without an account. The browser’s new name was checked in the desktop app as developers run it, not in an installed one.",
            "pt-BR":
              "Entrar com o Google no Mercado Livre até o fim: o botão foi testado até a página de login do Google, sem conta. O novo nome do navegador foi conferido no app para computador como os desenvolvedores o rodam, não num instalado.",
          },
        },
        {
          text: {
            en: "The desktop app answering a setup link was tried on Linux, built from source. The web’s Apps section, macOS, Windows, the AppImage and the deb, and the Android app on a phone were checked by tests only.",
            "pt-BR":
              "O app para computador respondendo a um link de configuração foi testado no Linux, compilado do código-fonte. A seção Apps da web, o macOS, o Windows, o AppImage e o deb, e o app Android num celular foram conferidos só por testes.",
          },
        },
        {
          text: {
            en: "A bot clicking at a place inside a frame, or at a place in its picture of the page, was checked by tests in Chromium on made-up pages, not yet by a bot of a real AI account or in the desktop app’s browser.",
            "pt-BR":
              "Um bot clicando num lugar dentro de um quadro, ou num lugar da imagem que ele tem da página, foi conferido por testes no Chromium em páginas inventadas, e ainda não por um bot de uma conta de IA real nem no navegador do app para computador.",
          },
        },
        {
          text: {
            en: "Opening a little one was checked by tests against a stand-in for the engine, not yet with a bot’s real little ones.",
            "pt-BR":
              "Abrir um filhote foi conferido por testes contra um substituto do motor, ainda não com filhotes de verdade de um bot.",
          },
        },
        {
          text: {
            en: "More than one browser window, and dragging tabs between them, was tried by tests on Linux, under a virtual screen with no window manager, and not yet on Windows, a Mac or a Wayland desktop.",
            "pt-BR":
              "Mais de uma janela do navegador, e arrastar abas entre elas, foi testado por testes no Linux, numa tela virtual sem gerenciador de janelas, e ainda não no Windows, num Mac ou num desktop Wayland.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "On a Wayland desktop, a tab dragged off the strip gets its window only as you let it go, where the desktop puts it, and goes back only into its own window’s strip, since the app can’t know or set where its windows are there.",
            "pt-BR":
              "Num desktop Wayland, uma aba arrastada para fora da faixa só ganha a janela dela quando você a solta, onde o desktop a puser, e só volta para a faixa da própria janela, já que lá o app não consegue saber nem definir onde as janelas dele estão.",
          },
        },
        {
          text: {
            en: "Your bots’ browser on the server says it is headless Chrome, and Mercado Livre leaves its Google button out there too.",
            "pt-BR":
              "O navegador dos seus bots no servidor diz que é o Chrome headless, e o Mercado Livre também não mostra o botão do Google lá.",
          },
        },
        {
          text: {
            en: "An address is filled only into the page itself, not into a form inside a frame of it, and such a form isn’t offered to save either.",
            "pt-BR":
              "Um endereço só é preenchido na própria página, não num formulário dentro de um quadro dela, e esse formulário também não é oferecido para salvar.",
          },
        },
        {
          text: {
            en: "A form whose fields don’t say what they ask for, in their code or in English, Portuguese or Spanish, gets nothing filled in.",
            "pt-BR":
              "Um formulário cujos campos não dizem o que pedem, no código deles ou em inglês, português ou espanhol, não é preenchido.",
          },
        },
        {
          text: {
            en: "On the phone, Settings → Secrets shows an address and renames it; you change its fields on the web or the desktop app.",
            "pt-BR":
              "No celular, Configurações → Segredos mostra um endereço e o renomeia; você muda os campos dele na web ou no app para computador.",
          },
        },
        {
          text: {
            en: "Before a card is filled, Windows and Linux ask with J3 Bots’ own question, not Windows Hello or the system’s lock.",
            "pt-BR":
              "Antes de preencher um cartão, o Windows e o Linux perguntam com a pergunta do próprio J3 Bots, não com o Windows Hello nem com o bloqueio do sistema.",
          },
        },
        {
          text: {
            en: "Clicking into the shop’s own card field doesn’t fill a payment service’s fields inside the page, as in Chrome: click into the service’s own card number field instead.",
            "pt-BR":
              "Clicar no campo de cartão da própria loja não preenche os campos de um serviço de pagamento dentro da página, como no Chrome: clique no campo do número do cartão do próprio serviço.",
          },
        },
        {
          text: {
            en: "A bot fills a card only into the page itself, not into a payment service’s fields inside it.",
            "pt-BR":
              "Um bot só preenche um cartão na própria página, não nos campos de um serviço de pagamento dentro dela.",
          },
        },
        {
          text: {
            en: "Cards can’t be brought in from Firefox, nor from any browser on Windows, nor the cards of your Google account. On a Mac, bringing in sign-ins and cards may ask for your Keychain twice.",
            "pt-BR":
              "Não dá para trazer cartões do Firefox, nem de nenhum navegador no Windows, nem os cartões da sua conta Google. Num Mac, trazer logins e cartões pode pedir o seu Keychain duas vezes.",
          },
        },
        {
          text: {
            en: "On the phone, Settings → Secrets shows a card and renames it; you change it on the web or the desktop app.",
            "pt-BR":
              "No celular, Configurações → Segredos mostra um cartão e o renomeia; você o muda na web ou no app para computador.",
          },
        },
      ],
    },
  ],
};
