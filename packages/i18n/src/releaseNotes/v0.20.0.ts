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

const storeExtensions: Feature = {
  title: {
    en: "Add extensions from the Chrome Web Store",
    "pt-BR": "Adicione extensões da Chrome Web Store",
  },
  body: [
    {
      en: "Add an extension to the desktop app’s browser with the Chrome Web Store’s own Add to Chrome button, or paste its link on the extensions page. J3 Bots downloads it from the store, checks that the store signed it, and shows you what it can read and change: it is added only when you say yes.",
      "pt-BR":
        "Adicione uma extensão ao navegador do app para computador pelo próprio botão de instalar da Chrome Web Store, ou cole o link dela na página de extensões. O J3 Bots a baixa da loja, confere que a loja a assinou e mostra o que ela pode ler e mudar: ela só é adicionada quando você diz sim.",
    },
    {
      en: "Extensions from the store update every day, waiting for your yes when a new version asks for more, and one Google withdraws from the store is turned off. They run in your bots’ browser on the server too, so a bot sees a page as you do.",
      "pt-BR":
        "As extensões da loja se atualizam todo dia, esperando o seu sim quando uma versão nova pede mais, e uma que o Google retira da loja é desligada. Elas rodam também no navegador dos seus bots no servidor, então um bot vê uma página como você.",
    },
  ],
  media: {
    kind: "image",
    file: "extensions-store.webp",
    width: 1440,
    height: 940,
    alt: {
      en: "The browser’s window on the extensions page: uBlock Origin Lite’s shield and the puzzle button beside the address, Add from the Chrome Web Store, with a field for an extension’s link or id and a link to the store, and uBlock Origin Lite below.",
      "pt-BR":
        "A janela do navegador na página de extensões: o escudo do uBlock Origin Lite e o botão de quebra-cabeça ao lado do endereço, Adicionar da Chrome Web Store, com um campo para o link ou id de uma extensão e um link para a loja, e o uBlock Origin Lite abaixo.",
    },
  },
  where: {
    en: "The puzzle button in the browser’s toolbar → Manage extensions, or the Chrome Web Store’s page of an extension.",
    "pt-BR":
      "O botão de quebra-cabeça na barra do navegador → Gerenciar extensões, ou a página de uma extensão na Chrome Web Store.",
  },
  pulls: [488],
};

const botExtensions: Feature = {
  title: {
    en: "Bots ask before they add an extension",
    "pt-BR": "Os bots pedem antes de adicionar uma extensão",
  },
  body: [
    {
      en: "A bot can ask to add an extension from the Chrome Web Store to your browsers, or to remove one, on a card in its conversation that shows what you see before you add one yourself: what it is, where it comes from and what it can read and change. Nothing changes until you say yes, on any of your devices. Then each desktop app adds or removes it, now or the next time it’s connected, and your bots’ browser on the server follows. If the store’s version by then asks for more than the card showed, it isn’t added, and you and the bot are told.",
      "pt-BR":
        "Um bot pode pedir para adicionar uma extensão da Chrome Web Store aos seus navegadores, ou para remover uma, num cartão na conversa dele que mostra o que você vê antes de adicionar uma você mesmo: o que ela é, de onde vem e o que pode ler e mudar. Nada muda até você dizer sim, em qualquer um dos seus aparelhos. Aí cada app para computador a adiciona ou remove, na hora ou da próxima vez que se conectar, e o navegador dos seus bots no servidor acompanha. Se a versão da loja passar a pedir mais do que o cartão mostrou, ela não é adicionada, e você e o bot ficam sabendo.",
    },
    {
      en: "A bot can also turn uBlock Origin Lite off for a site it works on, and on again, with uBlock Origin Lite’s own switch for that site, which counts for every tab of the site in that browser, yours too, so the conversation tells you each time. Turned back on, the site gets the filtering it had. No other extension can be turned off for one site, so a bot tells you, and you turn it off for the whole browser. uBlock Origin Lite’s switch for a site in its popup now works in the desktop app too.",
      "pt-BR":
        "Um bot também pode desligar o uBlock Origin Lite para um site em que trabalha, e religar, com o próprio botão do uBlock Origin Lite para aquele site, que vale para todas as abas do site naquele navegador, as suas também, então a conversa te avisa a cada vez. Religado, o site volta à filtragem que tinha. Nenhuma outra extensão pode ser desligada para um site só, então o bot te avisa, e você a desliga para o navegador inteiro. O botão do uBlock Origin Lite para um site, no pop-up dele, agora funciona também no app para computador.",
    },
  ],
  pulls: [492],
};

const steadyPopups: Feature = {
  title: {
    en: "Extension popups hold still",
    "pt-BR": "Os pop-ups das extensões ficam parados",
  },
  body: [
    {
      en: "An extension’s popup, such as uBlock Origin Lite’s, opens at its size under its button and stays there. On a screen scaled to 125%, it could jump left and right without end, with scrollbars it didn’t need. Now it shows a scrollbar only when what it shows is taller or wider than a popup may be.",
      "pt-BR":
        "O pop-up de uma extensão, como o do uBlock Origin Lite, abre no tamanho dele embaixo do botão e fica assim. Numa tela com escala de 125%, ele podia pular para a esquerda e para a direita sem parar, com barras de rolagem de que não precisava. Agora ele só mostra uma barra de rolagem quando o que mostra é mais alto ou mais largo do que um pop-up pode ser.",
    },
  ],
  pulls: [489],
};

const answeredOnTheEnd: Feature = {
  title: {
    en: "A message sent as a bot finishes gets its answer",
    "pt-BR": "Uma mensagem mandada quando um bot termina recebe resposta",
  },
  body: [
    {
      en: "A message you sent just as a bot finished answering could go unanswered: the bot answered it, but the answer never reached the conversation. Now it does.",
      "pt-BR":
        "Uma mensagem mandada bem na hora em que um bot terminava de responder podia ficar sem resposta: o bot respondia, mas a resposta não chegava à conversa. Agora chega.",
    },
  ],
  pulls: [490],
};

const appWindow: Feature = {
  title: {
    en: "An app’s window keeps clear of the window’s buttons",
    "pt-BR": "A janela de um app não fica embaixo dos botões da janela",
  },
  body: [
    {
      en: "In an app’s own window, its icon sat against the window’s edge and Pin under the window’s close button. Its header now sits as far in from the edges as the main window’s, beside the window’s buttons.",
      "pt-BR":
        "Na janela própria de um app, o ícone dele ficava encostado na borda da janela e o Fixar embaixo do botão de fechar. Agora o cabeçalho fica tão afastado das bordas quanto o da janela principal, ao lado dos botões da janela.",
    },
  ],
  pulls: [493],
};

const appControls: Feature = {
  title: {
    en: "An app’s buttons and fields follow your theme",
    "pt-BR": "Os botões e campos de um app seguem o seu tema",
  },
  body: [
    {
      en: "A button or a field a bot left plain took the system’s font and colors, so a button given only a dark background had a black label you couldn’t see. Now a button is filled in your theme’s main color with its label in the color made for it, and a field has your theme’s background, text, border and placeholder, in light and in dark. What a bot sets itself still wins.",
      "pt-BR":
        "Um botão ou um campo que um bot deixava sem estilo usava a fonte e as cores do sistema, então um botão com só um fundo escuro tinha um texto preto que não dava para ver. Agora um botão é preenchido com a cor principal do seu tema e o texto na cor feita para ela, e um campo tem o fundo, o texto, a borda e o texto de exemplo do seu tema, no claro e no escuro. O que um bot define por conta própria continua valendo.",
    },
  ],
  pulls: [495],
};

const appsAreYours: Feature = {
  title: {
    en: "An app is yours, whichever bot made it",
    "pt-BR": "Um app é seu, seja qual for o bot que o fez",
  },
  body: [
    {
      en: "An app’s header, card and tile no longer name the bot that made it, and the Apps page shows every app in one list instead of one per bot. Who made each version still shows in Versions, and a bot’s details list the apps it made.",
      "pt-BR":
        "O cabeçalho, o cartão e o ícone de um app não dizem mais qual bot o fez, e a página Apps mostra todos os apps numa lista só, em vez de uma por bot. Quem fez cada versão continua aparecendo em Versões, e os detalhes de um bot listam os apps que ele fez.",
    },
  ],
  pulls: [493],
};

const panel: Feature = {
  title: {
    en: "A bot’s panel and apps, inside Telegram",
    "pt-BR": "O painel e os apps de um bot, dentro do Telegram",
  },
  body: [
    {
      en: "Panel, beside the message field of a bot’s Telegram chat, opens the bot’s panel right there: what it is doing, with Stop while it works, its routines to turn on and off, whether it may use its browser, and the apps it made. An app’s card in Telegram has Open, which opens the app there too, with its data as in the app. The panel reaches only that bot: nothing else of J3 Bots opens from Telegram.",
      "pt-BR":
        "Painel, ao lado do campo de mensagem da conversa de um bot no Telegram, abre o painel do bot ali mesmo: o que ele está fazendo, com Parar enquanto trabalha, as rotinas dele para ligar e desligar, se ele pode usar o navegador e os apps que ele fez. O cartão de um app no Telegram tem Abrir, que abre o app ali também, com os dados como no app. O painel alcança só aquele bot: nada mais do J3 Bots abre pelo Telegram.",
    },
    {
      en: "Telegram opens it from your server’s public https address, or from Tailscale on a phone in your tailnet. Without either, Settings → Telegram says so, and an app’s card says to open it in the app.",
      "pt-BR":
        "O Telegram o abre pelo endereço https público do seu servidor, ou pelo Tailscale num celular da sua tailnet. Sem nenhum dos dois, Configurações → Telegram avisa, e o cartão de um app diz para abri-lo no app.",
    },
  ],
  where: {
    en: "Panel, in a bot’s chat on Telegram.",
    "pt-BR": "Painel, na conversa de um bot no Telegram.",
  },
  pulls: [491],
};

const answeredInTelegram: Feature = {
  title: {
    en: "Answer your bots from Telegram",
    "pt-BR": "Responda aos seus bots pelo Telegram",
  },
  body: [
    {
      en: "When a bot on Telegram needs a secret, wants one kept, or needs you for a step in its browser, Telegram says so with Answer, which opens its panel there. You type a secret into the page, never into the chat, and one you keep this way is that bot’s alone until you share it in the app. A step in its browser opens its tab, filling the page, with Done under it.",
      "pt-BR":
        "Quando um bot no Telegram precisa de um segredo, quer guardar um ou precisa de você para um passo no navegador dele, o Telegram avisa com Responder, que abre o painel dele ali. Você digita o segredo na página, nunca na conversa, e um que você guarda assim é só daquele bot até você compartilhá-lo no app. Um passo no navegador dele abre a aba dele, ocupando a página, com Pronto embaixo.",
    },
    {
      en: "A picture a bot shows comes with See it, and an app a connector opened for it with Open, each opening inside Telegram.",
      "pt-BR":
        "Uma imagem que um bot mostra vem com Ver, e um app que um conector abriu para ele com Abrir, cada um abrindo dentro do Telegram.",
    },
  ],
  where: {
    en: "Answer, See it and Open, in a bot’s chat on Telegram.",
    "pt-BR": "Responder, Ver e Abrir, na conversa de um bot no Telegram.",
  },
  pulls: [496],
};

const widgets: Feature = {
  title: {
    en: "Small widgets in a bot’s Telegram messages",
    "pt-BR": "Pequenos widgets nas mensagens de um bot no Telegram",
  },
  body: [
    {
      en: "Under its words in Telegram, a bot can draw something small inside the message: one of its routines with Run now and Pause, the first items of a list in an app it made, checked with a tap, a chart, a scoreboard, search results to open, or a sketch of a route. They take the chat’s colors and the bot’s, stay current while on screen, and only your taps do anything.",
      "pt-BR":
        "Embaixo das palavras dele no Telegram, um bot pode desenhar algo pequeno dentro da mensagem: uma das rotinas dele com Rodar agora e Pausar, os primeiros itens de uma lista num app que ele fez, marcados com um toque, um gráfico, um placar, resultados de uma busca para abrir ou o esboço de um trajeto. Eles usam as cores da conversa e as do bot, ficam atualizados enquanto estão na tela, e só os seus toques fazem alguma coisa.",
    },
    {
      en: "The app’s history of the Telegram chat shows each one as what it held, in words.",
      "pt-BR":
        "O histórico da conversa do Telegram no app mostra cada um como o que ele tinha, em palavras.",
    },
  ],
  where: {
    en: "In a bot’s chat on Telegram, when the bot shows you something.",
    "pt-BR": "Na conversa de um bot no Telegram, quando o bot mostra algo a você.",
  },
  pulls: [497],
};

export const v0_20_0: ReleaseNotes = {
  version: "0.20.0",
  summary: {
    en: "Talk to each bot on Telegram, in a chat of its own that the app shows too, and open its panel, its apps and what it waits on from you right there. The browser adds extensions from the Chrome Web Store, keeps them up to date and runs them in your bots’ browser too, and a bot adds or removes one only when you say yes. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Converse com cada bot no Telegram, numa conversa própria que o app também mostra, e abra ali mesmo o painel dele, os apps dele e o que ele espera de você. O navegador adiciona extensões da Chrome Web Store, as mantém atualizadas e as roda também no navegador dos seus bots, e um bot só adiciona ou remove uma quando você diz sim. Ela fixa o T3 Code 0.1.13.",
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
    {
      text: {
        en: "Open a bot’s panel and the apps it made inside Telegram, for that bot alone.",
        "pt-BR":
          "Abra o painel de um bot e os apps que ele fez dentro do Telegram, só daquele bot.",
      },
      feature: panel,
    },
    {
      text: {
        en: "A bot draws small widgets in its Telegram messages: a routine to run or pause, a list to check, a chart.",
        "pt-BR":
          "Um bot desenha pequenos widgets nas mensagens dele no Telegram: uma rotina para rodar ou pausar, uma lista para marcar, um gráfico.",
      },
      feature: widgets,
    },
    {
      text: {
        en: "Add extensions from the Chrome Web Store, kept up to date, in your browser and your bots’.",
        "pt-BR":
          "Adicione extensões da Chrome Web Store, sempre atualizadas, no seu navegador e no dos seus bots.",
      },
      feature: storeExtensions,
    },
    {
      text: {
        en: "A bot adds or removes an extension only when you say yes.",
        "pt-BR": "Um bot só adiciona ou remove uma extensão quando você diz sim.",
      },
      feature: botExtensions,
    },
  ],
  areas: [
    {
      title: { en: "Telegram", "pt-BR": "Telegram" },
      features: [telegram, panel, answeredInTelegram, widgets],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [storeExtensions, botExtensions, steadyPopups],
    },
    {
      title: { en: "Bots and conversations", "pt-BR": "Bots e conversas" },
      features: [answeredOnTheEnd],
    },
    {
      title: { en: "Apps", "pt-BR": "Apps" },
      features: [appsAreYours, appWindow, appControls],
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
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first, then runs this release’s migrations:",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes, depois rodam as migrações desta versão:",
          },
          items: [
            {
              en: "0084 adds Telegram: a bot’s Telegram conversation as a third place beside its conversation and the rooms, and your hub, your account and your bots’ Telegram bots, keeps a voice message’s transcript with its file, and remembers a message Telegram refused until it gets there. It rewrites the conversations’ entries and the tables of turns and wakes in place, which takes a moment on a large history.",
              "pt-BR":
                "0084 adiciona o Telegram: a conversa de um bot no Telegram como um terceiro lugar, ao lado da conversa dele e das salas, e o seu hub, a sua conta e os bots do Telegram dos seus bots, guarda a transcrição de uma mensagem de voz junto do arquivo e lembra de uma mensagem que o Telegram recusou até ela chegar lá. Ela reescreve as entradas das conversas e as tabelas de turnos e acordares no lugar, o que leva um instante num histórico grande.",
            },
            {
              en: "0085 remembers the Telegram bots J3 Bots lets go of, so the token of one your hub made is revoked and stops working.",
              "pt-BR":
                "0085 lembra dos bots do Telegram que o J3 Bots deixa de usar, para que o token de um que o seu hub criou seja revogado e pare de funcionar.",
            },
            {
              en: "0086 adds the card a bot asks on to add or remove an extension, keeps each one still open, and keeps each answer in order until it is handed on. It rewrites the conversations’ entries in place, which takes a moment on a large history.",
              "pt-BR":
                "0086 adiciona o cartão em que um bot pede para adicionar ou remover uma extensão, guarda cada um ainda aberto e guarda cada resposta, em ordem, até ela ser repassada. Ela reescreve as entradas das conversas no lugar, o que leva um instante num histórico grande.",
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
    {
      text: {
        en: "A 0.20.0 desktop app on a 0.19.0 server runs the extensions you add from the store only in its own browser. Once the server is updated, its browser runs them too.",
        "pt-BR":
          "Um app para computador 0.20.0 num servidor 0.19.0 roda as extensões que você adiciona da loja só no navegador dele. Depois que o servidor é atualizado, o navegador dele as roda também.",
      },
    },
    {
      text: {
        en: "A bot asks to add an extension only once a 0.20.0 desktop app has connected, and a 0.19.0 app takes none you say yes to until it is updated. A bot turns uBlock Origin Lite off for a site only in a 0.20.0 app’s browser or your bots’ browser on the server.",
        "pt-BR":
          "Um bot só pede para adicionar uma extensão depois que um app para computador 0.20.0 se conectou, e um app 0.19.0 não pega nenhuma a que você diz sim até ser atualizado. Um bot só desliga o uBlock Origin Lite para um site no navegador de um app 0.20.0 ou no navegador dos seus bots no servidor.",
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
    {
      text: {
        en: "A desktop app put back to 0.19.0 runs no extension you added from the store, and a server put back runs none in its browser. They stay on disk, and run again after the next update, unless the 0.19.0 app changed an extension’s settings meanwhile: then add them again.",
        "pt-BR":
          "Um app para computador de volta à 0.19.0 não roda nenhuma extensão que você adicionou da loja, e um servidor de volta não roda nenhuma no navegador dele. Elas ficam no disco e voltam a rodar depois da próxima atualização, a menos que o app 0.19.0 tenha mudado a configuração de uma extensão nesse meio-tempo: aí adicione-as de novo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "A conversation on Telegram with a person writing in it: messages both ways, voice messages, quotes, forwards, taps on a card’s buttons and blocking the bot, checked only by tests against a stand-in for Telegram. Linking an account, creating a bot’s Telegram bot with its name, description and picture, and taking it off Telegram were tried against Telegram itself; revoking the token of a bot taken off Telegram was checked only against the stand-in.",
            "pt-BR":
              "Uma conversa no Telegram com uma pessoa escrevendo nela: mensagens nos dois sentidos, mensagens de voz, citações, encaminhamentos, toques nos botões de um cartão e bloquear o bot, conferidos só por testes contra um substituto do Telegram. Vincular uma conta, criar o bot do Telegram de um bot com o nome, a descrição e a foto, e tirá-lo do Telegram foram testados no próprio Telegram; revogar o token de um bot tirado do Telegram foi conferido só contra o substituto.",
          },
        },
        {
          text: {
            en: "A bot’s panel and apps opened in Telegram itself: the page, its Back button and its colors were checked only by tests, with what Telegram opens it with signed as Telegram signs it, by a key of the tests’ own.",
            "pt-BR":
              "O painel e os apps de um bot abertos no próprio Telegram: a página, o botão Voltar e as cores dela foram conferidos só por testes, com o que o Telegram passa para ela assinado como o Telegram assina, por uma chave dos próprios testes.",
          },
        },
        {
          text: {
            en: "Answering a bot’s secret or browser step, and seeing its pictures and connectors’ apps, in Telegram itself, checked only by tests.",
            "pt-BR":
              "Responder ao segredo ou ao passo no navegador de um bot, e ver as imagens dele e os apps dos conectores, no próprio Telegram, conferidos só por testes.",
          },
        },
        {
          text: {
            en: "Widgets in a bot’s Telegram messages: they have never been sent to Telegram itself. Their pages were checked only by tests, in a stand-in for the place Telegram runs them, and the server’s side only against a stand-in for Telegram.",
            "pt-BR":
              "Os widgets nas mensagens de um bot no Telegram: eles nunca foram enviados ao próprio Telegram. As páginas deles foram conferidas só por testes, num substituto do lugar onde o Telegram as roda, e o lado do servidor só contra um substituto do Telegram.",
          },
        },
        {
          text: {
            en: "The Telegram history and sections on Android, checked only by their types and tests.",
            "pt-BR":
              "O histórico e as seções do Telegram no Android, conferidos só pelos tipos e testes deles.",
          },
        },
        {
          text: {
            en: "The Chrome Web Store’s button in the Mac build.",
            "pt-BR": "O botão da Chrome Web Store na versão para Mac.",
          },
        },
        {
          text: {
            en: "The header of an app’s window, checked in the styles the build makes and not yet in a window open on Windows, Linux or the Mac.",
            "pt-BR":
              "O cabeçalho da janela de um app, conferido nos estilos que o build gera e ainda não numa janela aberta no Windows, no Linux ou no Mac.",
          },
        },
        {
          text: {
            en: "A bot’s card to add or remove an extension on Android, checked only by its types and tests.",
            "pt-BR":
              "O cartão de um bot para adicionar ou remover uma extensão no Android, conferido só pelos tipos e testes dele.",
          },
        },
        {
          text: {
            en: "Extension popups, checked on Linux at 100%, 125% and 150%, and not yet on Windows, where they jumped, or on the Mac.",
            "pt-BR":
              "Os pop-ups das extensões, conferidos no Linux em 100%, 125% e 150%, e ainda não no Windows, onde eles pulavam, nem no Mac.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "A button an app gives a light background and no text color of its own now shows a light label in the light theme, as one given a dark background did black before. Ask a bot to fix it: what bots are told about making apps now says which colors go together.",
            "pt-BR":
              "Um botão a que um app dá um fundo claro sem uma cor de texto própria agora mostra o texto claro no tema claro, como antes um com fundo escuro mostrava preto. Peça a um bot para corrigi-lo: o que os bots aprendem sobre fazer apps agora diz quais cores combinam.",
          },
        },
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
            en: "A card of several questions is answered only in the app, as the card says in Telegram.",
            "pt-BR":
              "Um cartão de várias perguntas é respondido só no app, como o cartão avisa no Telegram.",
          },
        },
        {
          text: {
            en: "A secret you keep from Telegram is only for the bot that asked: let other bots use it in the app.",
            "pt-BR":
              "Um segredo que você guarda pelo Telegram é só do bot que pediu: deixe outros bots usarem no app.",
          },
        },
        {
          text: {
            en: "Widgets show only in a bot’s own chat with you, not in a group. A scoreboard, a chart and a route are drawn as the bot sent them: they don’t change afterwards.",
            "pt-BR":
              "Os widgets aparecem só na conversa de um bot com você, não num grupo. Um placar, um gráfico e um trajeto ficam como o bot os mandou: eles não mudam depois.",
          },
        },
        {
          text: {
            en: "An app opened in Telegram can’t be pinned or archived there, nor propose a message to its bot: do that in the app.",
            "pt-BR":
              "Um app aberto no Telegram não pode ser fixado nem arquivado lá, nem propor uma mensagem ao bot: faça isso no app.",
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
            en: "Taking a bot off Telegram stops it there and, for one your hub made, makes its token stop working, but Telegram has no way to delete a bot for you: it stays in your account until you delete it with `/deletebot` in @BotFather.",
            "pt-BR":
              "Tirar um bot do Telegram faz ele parar lá e, para um que o seu hub criou, faz o token dele parar de funcionar, mas o Telegram não tem como apagar um bot por você: ele continua na sua conta até você apagá-lo com `/deletebot` no @BotFather.",
          },
        },
        {
          text: {
            en: "A Telegram bot you took off Telegram doesn’t come back: putting the bot on Telegram again through your hub makes it a new Telegram bot. Only a hub without Bot Management Mode takes a token you paste, which can be a new token of the one before.",
            "pt-BR":
              "Um bot do Telegram que você tirou do Telegram não volta: colocar o bot no Telegram de novo pelo seu hub cria um bot do Telegram novo para ele. Só um hub sem o Bot Management Mode aceita um token colado, que pode ser um token novo do bot de antes.",
          },
        },
        {
          text: {
            en: "The store’s page shows Google’s notice asking you to switch to Chrome, since the browser says it is J3 Bots. Its Add to Chrome button works through Google’s own interface for Chrome, which Google may change: should it stop working, paste the extension’s link on the extensions page.",
            "pt-BR":
              "A página da loja mostra o aviso do Google pedindo para mudar para o Chrome, já que o navegador diz que é o J3 Bots. O botão de instalar dela funciona pela interface do próprio Google para o Chrome, que o Google pode mudar: se ele parar de funcionar, cole o link da extensão na página de extensões.",
          },
        },
        {
          text: {
            en: "Your bots’ browser on the server runs only the extensions you added from the store, not one loaded unpacked, and takes one you add or change the next time it starts.",
            "pt-BR":
              "O navegador dos seus bots no servidor roda só as extensões que você adicionou da loja, não uma carregada sem compactação, e pega uma que você adiciona ou muda na próxima vez que abre.",
          },
        },
      ],
    },
  ],
};
