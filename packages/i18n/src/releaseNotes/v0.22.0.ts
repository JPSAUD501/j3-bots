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

const tabGroups: Feature = {
  title: {
    en: "Group your tabs",
    "pt-BR": "Agrupe as suas abas",
  },
  body: [
    {
      en: "In the desktop app’s browser, a tab’s menu adds it to a new group, with a name and a color, or to one you have. A group’s tabs sit together after its chip, over a line in its color. Drag a tab between two of a group’s tabs to add it, or past the group’s edge to take it out.",
      "pt-BR":
        "No navegador do app para computador, o menu de uma aba a adiciona a um grupo novo, com um nome e uma cor, ou a um que você já tem. As abas de um grupo ficam juntas depois da etiqueta dele, sobre uma linha da cor dele. Arraste uma aba entre duas abas de um grupo para adicioná-la, ou para além da borda do grupo para tirá-la.",
    },
    {
      en: "A click on the chip collapses the group to the chip alone, and another opens it again. Right-click the chip to rename it, change its color, open a new tab in it, ungroup it or close it. Your groups come back as they were when the app starts again.",
      "pt-BR":
        "Um clique na etiqueta recolhe o grupo só na etiqueta, e outro o abre de novo. Clique com o botão direito na etiqueta para renomear o grupo, mudar a cor, abrir uma aba nova nele, desagrupá-lo ou fechá-lo. Os seus grupos voltam como estavam quando o app abre de novo.",
    },
  ],
  where: {
    en: "Right-click a tab in the desktop app’s browser.",
    "pt-BR": "Clique com o botão direito numa aba do navegador do app para computador.",
  },
  pulls: [512],
};

const botTabGroups: Feature = {
  title: {
    en: "A bot groups the tabs of a task",
    "pt-BR": "Um bot agrupa as abas de uma tarefa",
  },
  body: [
    {
      en: "In the desktop app’s browser, a bot can put the tabs it opens for a task in a group named for the task, in its color. A tab joins a group of that name already in its window, yours included. Collapse it, rename it or ungroup it as any other group.",
      "pt-BR":
        "No navegador do app para computador, um bot pode pôr as abas que abre para uma tarefa num grupo com o nome da tarefa, na cor dele. Uma aba entra num grupo desse nome que já esteja na janela dela, inclusive um seu. Recolha, renomeie ou desagrupe como qualquer outro grupo.",
    },
  ],
  where: {
    en: "The tab strip of the desktop app’s browser.",
    "pt-BR": "A faixa de abas do navegador do app para computador.",
  },
  pulls: [532],
};

const devTools: Feature = {
  title: {
    en: "Developer tools in the browser",
    "pt-BR": "Ferramentas do desenvolvedor no navegador",
  },
  body: [
    {
      en: "In the desktop app’s browser, F12 or Ctrl+Shift+I (⌥⌘I on a Mac) opens Chromium’s developer tools for the tab, in a window of their own, and so does Developer tools in the browser’s menu. Inspect, at the end of a page’s right-click menu, opens them on what is under the pointer.",
      "pt-BR":
        "No navegador do app para computador, F12 ou Ctrl+Shift+I (⌥⌘I no Mac) abre as ferramentas do desenvolvedor do Chromium para a aba, numa janela própria, e Ferramentas do desenvolvedor, no menu do navegador, também. Inspecionar, no fim do menu do botão direito de uma página, as abre no que está sob o ponteiro.",
    },
    {
      en: "They open on a tab a bot is working in too, and the bot goes on while you watch what it does to the page.",
      "pt-BR":
        "Elas abrem também numa aba em que um bot está trabalhando, e o bot continua enquanto você vê o que ele faz na página.",
    },
  ],
  where: {
    en: "F12 in the desktop app’s browser.",
    "pt-BR": "F12 no navegador do app para computador.",
  },
  pulls: [519],
};

const androidConversations: Feature = {
  title: {
    en: "Your phone’s notifications read like a messaging app’s",
    "pt-BR": "As notificações do celular parecem as de um app de mensagens",
  },
  body: [
    {
      en: "On Android, a conversation’s messages now show together in one notification, each under the face and name of the bot that wrote it, and a room’s under its name. Reply from the notification, or mark the conversation read, and it goes away once you read it on any device.",
      "pt-BR":
        "No Android, as mensagens de uma conversa agora aparecem juntas numa notificação só, cada uma com o rosto e o nome do bot que a escreveu, e as de uma sala com o nome dela. Responda pela própria notificação, ou marque a conversa como lida, e ela some assim que você lê em qualquer dispositivo.",
    },
    {
      en: "With Show what the bot wrote off, the notification says who wrote and how many messages arrived, and keeps Mark as read.",
      "pt-BR":
        "Com Mostrar o que o bot escreveu desligado, a notificação diz quem escreveu e quantas mensagens chegaram, e continua com Marcar como lida.",
    },
  ],
  where: {
    en: "Android notifications, while the phone stays connected.",
    "pt-BR": "Notificações do Android, com o celular conectado.",
  },
  pulls: [546],
};

const pageScreenshot: Feature = {
  title: {
    en: "Screenshots of a page",
    "pt-BR": "Capturas de tela de uma página",
  },
  body: [
    {
      en: "In the desktop app’s browser, Ctrl+Shift+S (⌘⇧S on a Mac), or Screenshot in the browser’s menu, takes a picture of what you see or of the whole page, top to bottom. Copy it, or save it as a PNG where you pick.",
      "pt-BR":
        "No navegador do app para computador, Ctrl+Shift+S (⌘⇧S no Mac), ou Captura de tela no menu do navegador, tira uma foto do que você vê ou da página inteira, de cima a baixo. Copie, ou salve como PNG onde você escolher.",
    },
  ],
  where: {
    en: "Ctrl+Shift+S in the desktop app’s browser.",
    "pt-BR": "Ctrl+Shift+S no navegador do app para computador.",
  },
  pulls: [522],
};

const mediaControls: Feature = {
  title: {
    en: "Audio and video controls, and picture in picture",
    "pt-BR": "Controles de áudio e vídeo, e picture in picture",
  },
  body: [
    {
      en: "Once a tab in the desktop app’s browser plays sound or video, a button comes in the bar: it lists each such tab, to play or pause it, mute it, put its video in picture in picture, or go to it. A right click on a video puts it in picture in picture too, a small window over everything else.",
      "pt-BR":
        "Quando uma aba do navegador do app para computador toca som ou vídeo, um botão aparece na barra: ele lista cada aba assim, para reproduzir ou pausar, silenciar, pôr o vídeo em picture in picture, ou ir até ela. Um clique com o botão direito num vídeo também o põe em picture in picture, uma janelinha por cima de tudo.",
    },
  ],
  where: {
    en: "The sound-waves button in the desktop app’s browser bar.",
    "pt-BR": "O botão de ondas sonoras na barra do navegador do app para computador.",
  },
  pulls: [523],
};

const answerFromComputer: Feature = {
  title: {
    en: "Reply and mark as read from a notification on your computer",
    "pt-BR": "Responda e marque como lida pela notificação no computador",
  },
  body: [
    {
      en: "On a Mac or a Windows computer, the desktop app’s notification of a bot’s message has Mark as read, and Reply while notifications show what the bot wrote. A reply goes as a message you wrote in the app, and the conversation is read up to the message you saw, so one the bot wrote meanwhile stays unread. If a reply can’t be sent, the app says so. The desktop app keeps one notification for each conversation or room, the newest in place of the one before.",
      "pt-BR":
        "Num Mac ou num computador com Windows, a notificação do app para computador de uma mensagem de um bot tem Marcar como lida, e Responder enquanto as notificações mostram o que o bot escreveu. A resposta vai como uma mensagem que você escreveu no app, e a conversa fica lida até a mensagem que você viu, então uma que o bot escreveu nesse meio-tempo continua não lida. Se uma resposta não puder ser enviada, o app avisa. O app para computador mantém uma notificação para cada conversa ou sala, a mais nova no lugar da anterior.",
    },
    {
      en: "In Chrome and other Chromium browsers, the installed web app’s notification has Mark as read. A browser keeps one notification for each conversation or room, the newest in place of the one before, with the face of the bot that wrote. Once you read a conversation anywhere, its notifications leave your computer.",
      "pt-BR":
        "No Chrome e em outros navegadores Chromium, a notificação do app web instalado tem Marcar como lida. O navegador mantém uma notificação para cada conversa ou sala, a mais nova no lugar da anterior, com o rosto do bot que escreveu. Depois que você lê uma conversa em qualquer lugar, as notificações dela saem do seu computador.",
    },
  ],
  pulls: [547],
};

const preparingOnAndroid: Feature = {
  title: {
    en: "The Android app says it is preparing the browser",
    "pt-BR": "O app Android diz que está preparando o navegador",
  },
  body: [
    {
      en: "On Android, a new tab you open in the live view says “Preparing the browser…” until it opens, as on the web. The first one waits for the server to download its browser, which can take minutes on a small machine.",
      "pt-BR":
        "No Android, uma aba nova que você abre na visão ao vivo diz “Preparando o navegador…” até abrir, como na web. A primeira espera o servidor baixar o navegador, o que pode levar minutos numa máquina pequena.",
    },
  ],
  pulls: [549],
};

const readerMode: Feature = {
  title: {
    en: "Reader mode",
    "pt-BR": "Modo de leitura",
  },
  body: [
    {
      en: "On an article in the desktop app’s browser, a book shows in the address bar. Press it to read the article alone, in large, quiet type, without the site’s menus, boxes and ads, light or dark with your system. Press it again to get the page back.",
      "pt-BR":
        "Num artigo no navegador do app para computador, um livro aparece na barra de endereço. Clique nele para ler só o artigo, em letras grandes e tranquilas, sem os menus, caixas e anúncios do site, claro ou escuro como o seu sistema. Clique de novo para voltar à página.",
    },
  ],
  where: {
    en: "The book in the desktop app’s address bar, on an article.",
    "pt-BR": "O livro na barra de endereço do app para computador, num artigo.",
  },
  pulls: [524],
};

const savePage: Feature = {
  title: {
    en: "Save a page, and see its source",
    "pt-BR": "Salve uma página, e veja o código-fonte dela",
  },
  body: [
    {
      en: "In the desktop app’s browser, Ctrl+S (⌘S on a Mac), Save page as… in the browser’s menu or Save as… in a page’s right-click menu saves the page where you pick, with its images and files in a folder beside it, or as one file when you name it .mhtml. A PDF or a picture is saved as the file it is.",
      "pt-BR":
        "No navegador do app para computador, Ctrl+S (⌘S no Mac), Salvar página como… no menu do navegador ou Salvar como… no menu do botão direito de uma página salva a página onde você escolher, com as imagens e os arquivos dela numa pasta ao lado, ou num arquivo só quando você o nomeia .mhtml. Um PDF ou uma imagem é salvo como o arquivo que é.",
    },
    {
      en: "Ctrl+U (⌥⌘U on a Mac), or View page source in that menu, opens the page’s source in a new tab beside it.",
      "pt-BR":
        "Ctrl+U (⌥⌘U no Mac), ou Ver código-fonte da página nesse menu, abre o código-fonte da página numa aba nova ao lado dela.",
    },
  ],
  where: {
    en: "Ctrl+S in the desktop app’s browser.",
    "pt-BR": "Ctrl+S no navegador do app para computador.",
  },
  pulls: [527],
};

const computerForEveryBot: Feature = {
  title: {
    en: "Every bot can use your computer, from the start",
    "pt-BR": "Todos os bots podem usar o seu computador, desde o começo",
  },
  body: [
    {
      en: "The desktop app connected to your server now lets every bot run commands and use files on the computer it runs on, without anything to set up: no bots to pick, no folders to add. The file tools reach what commands do, anywhere your account can. Your bots’ permission mode still asks before a command or a write, unless you let them act without asking.",
      "pt-BR":
        "O app para computador conectado ao seu servidor agora deixa todos os bots rodarem comandos e usarem arquivos no computador em que ele roda, sem nada para configurar: nenhum bot para escolher, nenhuma pasta para adicionar. As ferramentas de arquivos chegam onde os comandos chegam, em qualquer lugar que a sua conta alcança. O modo de permissão dos seus bots continua perguntando antes de um comando ou de uma escrita, a não ser que você os deixe agir sem perguntar.",
    },
    {
      en: "While it is on, the app stays in the tray when you close its window. Turn it off and it stays off.",
      "pt-BR":
        "Enquanto está ligado, o app fica na bandeja quando você fecha a janela. Desligue e ele continua desligado.",
    },
  ],
  where: {
    en: "Settings → This computer → Let bots use this computer.",
    "pt-BR": "Configurações → Este computador → Deixar os bots usarem este computador.",
  },
  pulls: [550],
};

const dropToOpen: Feature = {
  title: {
    en: "Drop a link or words on the tabs",
    "pt-BR": "Solte um link ou palavras nas abas",
  },
  body: [
    {
      en: "In the desktop app’s browser, drag a link from a page or another app onto a tab to open it there, between two tabs to open it in a new tab there, or onto the empty part of the tab strip to open it in a new tab. Drop it on a new tab to open it in that tab. Words are searched for, as if typed in the address bar.",
      "pt-BR":
        "No navegador do app para computador, arraste um link de uma página ou de outro app para uma aba para abri-lo nela, entre duas abas para abri-lo numa aba nova ali, ou para a parte vazia da faixa de abas para abri-lo numa aba nova. Solte-o numa aba nova para abri-lo nessa aba. Palavras são pesquisadas, como se digitadas na barra de endereço.",
    },
  ],
  where: {
    en: "The tab strip of the desktop app’s browser.",
    "pt-BR": "A faixa de abas do navegador do app para computador.",
  },
  pulls: [529],
};

const passkeys: Feature = {
  title: {
    en: "A site that asks for a passkey says so, instead of hanging",
    "pt-BR": "Um site que pede uma chave de acesso diz isso, em vez de travar",
  },
  body: [
    {
      en: "In the desktop app’s browser, a site that asks for a passkey or a security key now shows a strip under the toolbar, with the site’s name. Touch your security key to go on, or press Cancel and the site offers its other ways in. On Windows, the system’s own Windows Hello dialog asks instead. A passkey on your phone or saved on your computer doesn’t work here yet.",
      "pt-BR":
        "No navegador do app para computador, um site que pede uma chave de acesso ou uma chave de segurança agora mostra uma faixa abaixo da barra de ferramentas, com o nome do site. Toque na sua chave de segurança para seguir, ou aperte Cancelar e o site oferece as outras formas de entrar. No Windows, quem pergunta é a própria janela do Windows Hello. Uma chave de acesso no celular ou salva no computador ainda não funciona aqui.",
    },
    {
      en: "Your bots’ browser on the server has no key to give, so the site is told no at once and the bot asks you on a help card. In the desktop app, Open browser opens that site in a tab of your own, where your key works, and the sign-in reaches the bot.",
      "pt-BR":
        "O navegador dos seus bots no servidor não tem chave para dar, então o site recebe um não na hora e o bot pede a você num cartão de ajuda. No app para computador, Abrir navegador abre esse site numa aba sua, onde a sua chave funciona, e o login chega ao bot.",
    },
  ],
  where: {
    en: "The browser in the desktop app, and a bot’s help card.",
    "pt-BR": "O navegador do app para computador, e o cartão de ajuda de um bot.",
  },
  pulls: [504],
};

const phoneForEveryBot: Feature = {
  title: {
    en: "Every bot can use your phone, as far as Android allows",
    "pt-BR": "Todos os bots podem usar o seu celular, até onde o Android permite",
  },
  body: [
    {
      en: "While your Android phone stays connected, every bot can use its calendar, contacts, photos, location and clipboard: no switches to turn on, no bots to pick. Allow each one once, in Android’s own dialog, and take it back in Android’s settings.",
      "pt-BR":
        "Enquanto o seu celular Android fica conectado, todos os bots podem usar a agenda, os contatos, as fotos, a localização e a área de transferência dele: nenhum botão para ligar, nenhum bot para escolher. Permita cada um uma vez, no próprio aviso do Android, e retire nas configurações do Android.",
    },
    {
      en: "Your bots’ permission mode still asks before they change anything on the phone, unless you let them act without asking.",
      "pt-BR":
        "O modo de permissão dos seus bots continua perguntando antes de eles mudarem qualquer coisa no celular, a não ser que você os deixe agir sem perguntar.",
    },
  ],
  where: {
    en: "Settings → Phone → What bots can use, in the Android app.",
    "pt-BR": "Configurações → Celular → O que os bots podem usar, no app Android.",
  },
  pulls: [551],
};

const translatePage: Feature = {
  title: {
    en: "Translate a page with an extension",
    "pt-BR": "Traduza uma página com uma extensão",
  },
  body: [
    {
      en: "In the desktop app’s browser, right-click a page and choose Translate this page. With DeepL’s or Immersive Translate’s extension added, its window opens, where you pick the languages and start it. With neither, the menu offers Add a translator…, which opens DeepL’s page on the Chrome Web Store, to add it with the store’s button: the browser has no translation of its own, as Chrome’s is Google’s.",
      "pt-BR":
        "No navegador do app para computador, clique com o botão direito numa página e escolha Traduzir esta página. Com a extensão do DeepL ou do Immersive Translate adicionada, a janela da extensão abre, onde você escolhe os idiomas e começa. Sem nenhuma das duas, o menu oferece Adicionar um tradutor…, que abre a página do DeepL na Chrome Web Store, para adicioná-la com o botão da loja: o navegador não tem tradução própria, já que a do Chrome é do Google.",
    },
  ],
  where: {
    en: "The menu of a page in the desktop app’s browser, outside a private tab.",
    "pt-BR": "O menu de uma página no navegador do app para computador, fora de uma aba privada.",
  },
  pulls: [530],
};

const titleOptional: Feature = {
  title: {
    en: "A bot needs only a name",
    "pt-BR": "Um bot só precisa de um nome",
  },
  body: [
    {
      en: "A title still says what a bot is for, under its name, and helps you tell your bots apart, but you can create one with its name alone, and empty a title in its profile. A bot creating a teammate gives it a title whenever it can say what the teammate is for.",
      "pt-BR":
        "Um cargo continua dizendo para que um bot serve, embaixo do nome dele, e ajuda você a diferenciar os seus bots, mas dá para criar um só com o nome, e apagar o cargo no perfil dele. Um bot que cria um colega dá a ele um cargo sempre que consegue dizer para que o colega serve.",
    },
  ],
  where: {
    en: "New bot, and Edit in a bot’s details.",
    "pt-BR": "Novo bot, e Editar nos detalhes de um bot.",
  },
  pulls: [554],
};

const chromiumName: Feature = {
  title: {
    en: "Sites that turned the browser away open in it",
    "pt-BR": "Sites que recusavam o navegador abrem nele",
  },
  body: [
    {
      en: "The desktop app’s browser now names itself as any Chromium browser does, without the app’s name or Electron’s, the engine the app is built on. Sites that turned it away for that, like Microsoft Teams, open as they do in other browsers.",
      "pt-BR":
        "O navegador do app para computador agora se apresenta como qualquer navegador Chromium, sem o nome do app nem o do Electron, o motor em que o app é feito. Sites que o recusavam por isso, como o Microsoft Teams, abrem como em outros navegadores.",
    },
  ],
  where: {
    en: "Every site in the desktop app’s browser.",
    "pt-BR": "Todo site no navegador do app para computador.",
  },
  pulls: [556],
};

export const v0_22_0: ReleaseNotes = {
  version: "0.22.0",
  summary: {
    en: "Notifications show what your bots wrote, every bot can use your computer and your phone, and the desktop app’s browser gets tab groups, developer tools and reader mode. It pins T3 Code 0.1.13.",
    "pt-BR":
      "As notificações mostram o que os seus bots escreveram, todos os bots podem usar o seu computador e o seu celular, e o navegador do app para computador ganha grupos de abas, ferramentas de desenvolvedor e modo leitura. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Notifications show what your bots wrote, and on Android you can reply from them.",
        "pt-BR":
          "As notificações mostram o que os seus bots escreveram, e no Android dá para responder por elas.",
      },
      feature: androidConversations,
    },
    {
      text: {
        en: "Every bot can use your computer from the start: no folders or bots to pick.",
        "pt-BR":
          "Todos os bots podem usar o seu computador desde o começo: sem pastas nem bots para escolher.",
      },
      feature: computerForEveryBot,
    },
    {
      text: {
        en: "Every bot can use your phone’s calendar, contacts, location and more, as far as Android allows.",
        "pt-BR":
          "Todos os bots podem usar a agenda, os contatos, a localização e mais do seu celular, até onde o Android permite.",
      },
      feature: phoneForEveryBot,
    },
    {
      text: {
        en: "Group your tabs in the desktop app’s browser, and a bot can group the tabs it opens for a task, in its color.",
        "pt-BR":
          "Agrupe as suas abas no navegador do app para computador, e um bot pode agrupar as abas que abre para uma tarefa, na cor dele.",
      },
      feature: tabGroups,
    },
    {
      text: {
        en: "The browser gets developer tools, reader mode, page screenshots and Save page.",
        "pt-BR":
          "O navegador ganha ferramentas de desenvolvedor, modo leitura, captura da página e Salvar página.",
      },
      feature: devTools,
    },
  ],
  areas: [
    {
      title: { en: "Notifications", "pt-BR": "Notificações" },
      features: [previews, androidConversations, answerFromComputer],
    },
    {
      title: { en: "Your bots", "pt-BR": "Os seus bots" },
      features: [titleOptional],
    },
    {
      title: { en: "Your computer", "pt-BR": "O seu computador" },
      features: [computerForEveryBot],
    },
    {
      title: { en: "Your phone", "pt-BR": "O seu celular" },
      features: [phoneForEveryBot],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [
        tabGroups,
        botTabGroups,
        devTools,
        pageScreenshot,
        mediaControls,
        preparingOnAndroid,
        readerMode,
        savePage,
        dropToOpen,
        passkeys,
        translatePage,
        chromiumName,
      ],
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
    {
      text: {
        en: "Let bots use this computer comes on in the desktop app connected to a server, for every bot, unless you turned it off there after adding folders. To keep your computer to yourself, turn it off in Settings → This computer. Update the desktop app and the server together: an app on 0.22.0 doesn’t link to a server on 0.21, and an app on 0.21 can’t load its list of bots from a server on 0.22.0.",
        "pt-BR":
          "Deixar os bots usarem este computador é ligado no app para computador conectado a um servidor, para todos os bots, a não ser que você o tenha desligado ali depois de adicionar pastas. Para manter o seu computador só para você, desligue em Configurações → Este computador. Atualize o app para computador e o servidor juntos: um app na 0.22.0 não se conecta a um servidor na 0.21, e um app na 0.21 não carrega a lista de bots de um servidor na 0.22.0.",
      },
    },
    {
      text: {
        en: "On an Android phone that stays connected, every bot can use what Android allows the app there: what you turned on for some bots before is every bot’s now. Update the Android app and the server together: on different versions, bots can’t use the phone, or wait for it and hear it didn’t answer.",
        "pt-BR":
          "Num celular Android que fica conectado, todos os bots podem usar o que o Android permite ao app ali: o que você ligou antes para alguns bots agora é de todos. Atualize o app Android e o servidor juntos: em versões diferentes, os bots não conseguem usar o celular, ou esperam por ele e ouvem que ele não respondeu.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "A desktop app put back to 0.21.2 opens your tabs again in no group, and forgets the groups.",
        "pt-BR":
          "Um app para computador de volta à 0.21.2 abre as suas abas de novo sem grupo, e esquece os grupos.",
      },
    },
    {
      text: {
        en: "A desktop app put back to 0.21.2 has Let bots use this computer off: turn it on there and pick the bots and the folders again. `j3-bots update --rollback` puts back the bots each computer let use it, from the snapshot.",
        "pt-BR":
          "Um app para computador de volta à 0.21.2 fica com Deixar os bots usarem este computador desligado: ligue de novo ali e escolha os bots e as pastas outra vez. `j3-bots update --rollback` devolve os bots que cada computador deixava usá-lo, do snapshot.",
      },
    },
    {
      text: {
        en: "`j3-bots update --rollback` puts back, from the snapshot, what each phone had turned on and for which bots, and an Android app put back to 0.21.2 shows it again.",
        "pt-BR":
          "`j3-bots update --rollback` devolve, do snapshot, o que cada celular tinha ligado e para quais bots, e um app Android de volta à 0.21.2 mostra isso de novo.",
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
        {
          text: {
            en: "The Android app’s conversation notifications, their faces, Reply, Mark as read and what a locked phone shows were built and compiled, not yet tried on a phone.",
            "pt-BR":
              "As notificações de conversa do app Android, os rostos, Responder, Marcar como lida e o que um celular bloqueado mostra foram feitos e compilados, ainda não testados num celular.",
          },
        },
        {
          text: {
            en: "Reply and Mark as read in the desktop app’s notifications were checked by tests, not yet on a Mac or a Windows computer.",
            "pt-BR":
              "Responder e Marcar como lida nas notificações do app para computador foram conferidos por testes, ainda não num Mac nem num computador com Windows.",
          },
        },
        {
          text: {
            en: "Mark as read in a browser’s notification, and notifications leaving once their conversation is read, were checked by tests, not yet in a browser.",
            "pt-BR":
              "Marcar como lida na notificação do navegador, e as notificações saindo depois que a conversa é lida, foram conferidos por testes, ainda não num navegador.",
          },
        },
        {
          text: {
            en: "Groups of tabs in the Mac and Windows builds.",
            "pt-BR": "Os grupos de abas nas versões para Mac e Windows.",
          },
        },
        {
          text: {
            en: "The developer tools in the Mac and Windows builds, and ⌥⌘I on a Mac.",
            "pt-BR":
              "As ferramentas do desenvolvedor nas versões para Mac e Windows, e o ⌥⌘I no Mac.",
          },
        },
        {
          text: {
            en: "Screenshots in the Mac and Windows builds, and of pages taller than 16,384 pixels, which are cut there.",
            "pt-BR":
              "Capturas nas versões para Mac e Windows, e de páginas com mais de 16.384 pixels de altura, que são cortadas ali.",
          },
        },
        {
          text: {
            en: "The audio and video controls and picture in picture in the Mac and Windows builds, and on real sites’ players.",
            "pt-BR":
              "Os controles de áudio e vídeo e o picture in picture nas versões para Mac e Windows, e nos players de sites reais.",
          },
        },
        {
          text: {
            en: "“Preparing the browser…” in the Android app was checked by typecheck, not yet on a phone.",
            "pt-BR":
              "“Preparando o navegador…” no app Android foi conferido pela checagem de tipos, ainda não num celular.",
          },
        },
        {
          text: {
            en: "Reader mode in the Mac and Windows builds, and on real sites’ articles.",
            "pt-BR":
              "O modo de leitura nas versões para Mac e Windows, e em artigos de sites reais.",
          },
        },
        {
          text: {
            en: "Saving a page and seeing its source in the Mac and Windows builds, and ⌥⌘U on a Mac.",
            "pt-BR":
              "Salvar uma página e ver o código-fonte nas versões para Mac e Windows, e o ⌥⌘U no Mac.",
          },
        },
        {
          text: {
            en: "Every bot using a computer from the start, and the file tools anywhere on it, were checked by tests on Linux, not yet on a Mac or a Windows computer.",
            "pt-BR":
              "Todos os bots usando um computador desde o começo, e as ferramentas de arquivos em qualquer lugar dele, foram conferidos por testes no Linux, ainda não num Mac nem num computador com Windows.",
          },
        },
        {
          text: {
            en: "Dropping a link or words on the tabs in the Mac and Windows builds.",
            "pt-BR": "Soltar um link ou palavras nas abas nas versões para Mac e Windows.",
          },
        },
        {
          text: {
            en: "Passkeys and security keys: no real security key, Windows Hello or Mac was tried. A site asking, from its page or from a frame of another site in it, and Cancel were checked by tests on Linux, with a key that exists only in the browser standing in for yours. A security key that asks for its PIN is refused on Linux and macOS, since the app has no way to enter one yet.",
            "pt-BR":
              "Chaves de acesso e chaves de segurança: nenhuma chave de segurança de verdade, Windows Hello ou Mac foi testado. Um site pedindo, na própria página ou num quadro de outro site dentro dela, e Cancelar foram conferidos por testes no Linux, com uma chave que só existe no navegador no lugar da sua. Uma chave de segurança que pede o PIN é recusada no Linux e no macOS, já que o app ainda não tem como digitar um.",
          },
        },
        {
          text: {
            en: "Allow and Allowed on the Android app’s Phone page were built and compiled, not yet tried on a phone.",
            "pt-BR":
              "Permitir e Permitido na página Celular do app Android foram feitos e compilados, ainda não testados num celular.",
          },
        },
        {
          text: {
            en: "Translate this page with DeepL’s or Immersive Translate’s extension added: tests checked only that it opens DeepL’s page on the store.",
            "pt-BR":
              "Traduzir esta página com a extensão do DeepL ou do Immersive Translate adicionada: os testes conferiram só que ela abre a página do DeepL na loja.",
          },
        },
        {
          text: {
            en: "A bot grouping its tabs by task was checked by tests, with no bot of a real AI account using it yet.",
            "pt-BR":
              "Um bot agrupando as abas por tarefa foi conferido por testes, sem que nenhum bot de uma conta de IA real o tenha usado ainda.",
          },
        },
        {
          text: {
            en: "Microsoft Teams in the desktop app’s browser, and signing in to Google there under its new name: tests checked the name on Linux.",
            "pt-BR":
              "O Microsoft Teams no navegador do app para computador, e entrar no Google ali com o novo nome: os testes conferiram o nome no Linux.",
          },
        },
      ],
    },
  ],
};
