// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.19.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const telegram: Feature = {
  title: {
    en: "Talk to your bots on Telegram",
    "pt-BR": "Converse com os seus bots no Telegram",
  },
  body: [
    {
      en: "Each bot can have a Telegram bot of its own: write to it there and it answers there, with its files, a draft while it writes, and buttons to answer its questions and approvals. Your own Telegram bot, the hub, links your account and creates your bots’ Telegram bots, each reachable only by you. Your server talks to Telegram itself: nothing of J3 Bots sits in between, and your server opens no port for it.",
      "pt-BR":
        "Cada bot pode ter um bot próprio no Telegram: escreva para ele lá e ele responde lá, com os arquivos, um rascunho enquanto escreve e botões para responder às perguntas e aprovações dele. O seu próprio bot do Telegram, o hub, vincula a sua conta e cria os bots do Telegram dos seus bots, que só você consegue acessar. O seu servidor fala com o Telegram diretamente: nada do J3 Bots fica no meio, e o servidor não abre nenhuma porta para isso.",
    },
    {
      en: "Send a bot a voice message and it reads what you said, written down by the dictation service you chose in Settings → Voice, with your key; the app shows the words under the audio. Without a dictation service, the bot gets the audio and knows it has no transcript.",
      "pt-BR":
        "Mande uma mensagem de voz a um bot e ele lê o que você disse, transcrito pelo serviço de ditado que você escolheu em Configurações → Voz, com a sua chave; o app mostra as palavras embaixo do áudio. Sem serviço de ditado, o bot recebe o áudio e sabe que ele não tem transcrição.",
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

const phoneLink: Feature = {
  title: {
    en: "Notifications on Android, straight from your server",
    "pt-BR": "Notificações no Android, direto do seu servidor",
  },
  body: [
    {
      en: "Turn on Stay connected and your phone keeps a quiet connection to your own server, so your bots’ messages, questions and approvals reach it as notifications while the app is closed. No Google or Expo service sits in between, and nothing goes through anyone else’s servers. A small ongoing notification, J3 Bots connected, shows the connection is up; tap it to open the app.",
      "pt-BR":
        "Ligue Ficar conectado e o seu celular mantém uma conexão discreta com o seu próprio servidor, então as mensagens, perguntas e aprovações dos seus bots chegam como notificações com o app fechado. Nenhum serviço do Google ou da Expo fica no meio, e nada passa pelos servidores de outra pessoa. Uma pequena notificação fixa, J3 Bots conectado, mostra que a conexão está de pé; toque nela para abrir o app.",
    },
    {
      en: "Android may pause the connection to save battery, so the page asks you to let J3 Bots run without battery restrictions, and says the extra step a Samsung, Xiaomi or Motorola phone needs. A phone out of reach gets what it missed once it connects again, within the hour. Your bots can see whether your phone is connected, and since when.",
      "pt-BR":
        "O Android pode pausar a conexão para economizar bateria, então a página pede que você deixe o J3 Bots rodar sem restrições de bateria, e diz o passo a mais que um celular Samsung, Xiaomi ou Motorola precisa. Um celular fora de alcance recebe o que perdeu assim que se conecta de novo, dentro de uma hora. Os seus bots conseguem ver se o seu celular está conectado, e desde quando.",
    },
  ],
  where: {
    en: "Settings → Phone, on the Android app.",
    "pt-BR": "Configurações → Celular, no app Android.",
  },
  pulls: [481],
};

const phoneTools: Feature = {
  title: {
    en: "Your bots can use your phone’s calendar, contacts, photos and location",
    "pt-BR":
      "Os seus bots podem usar a agenda, os contatos, as fotos e a localização do seu celular",
  },
  body: [
    {
      en: "On the Phone page, turn on what your bots may use: the calendar, the contacts, the photos, where the phone is, and the clipboard. Each asks Android for what it needs as you turn it on, and is on for your primary bot; pick which other bots may use it too. A bot can then read your events and add or change one, a repeating one just that once or every time, find a contact and add or change one, look at a photo you took or save an image to a J3 Bots album, know where your phone is, or copy a text for you to paste.",
      "pt-BR":
        "Na página Celular, ligue o que os seus bots podem usar: a agenda, os contatos, as fotos, onde o celular está e a área de transferência. Cada um pede ao Android o que precisa quando você o liga, e fica ligado para o seu bot principal; escolha que outros bots também podem usá-lo. Um bot pode então ler os seus eventos e criar ou mudar um, um que se repete só daquela vez ou em todas, achar um contato e criar ou mudar um, ver uma foto que você tirou ou salvar uma imagem num álbum J3 Bots, saber onde o seu celular está, ou copiar um texto para você colar.",
    },
    {
      en: "Each thing a bot reads or changes there shows in its work, with what it was and on which phone: “Found 2 contacts”, with their names under it. A change on the phone asks first, as the bot’s permission mode says, and leaves what WhatsApp or another app syncs to a contact as that app has it. A bot can copy to your clipboard but can’t read what you copy: Android lets only the app you’re using read it. With the phone out of reach, the bot hears so at once, with since when, and goes on with what it was doing.",
      "pt-BR":
        "Cada coisa que um bot lê ou muda ali aparece no trabalho dele, com o que era e em qual celular: “Achou 2 contatos”, com os nomes embaixo. Uma mudança no celular pergunta antes, como o modo de permissão do bot diz, e deixa o que o WhatsApp ou outro app sincroniza num contato como esse app deixou. Um bot pode copiar para a sua área de transferência, mas não consegue ler o que você copia: o Android deixa só o app que você está usando ler. Com o celular fora de alcance, o bot fica sabendo na hora, com desde quando, e segue com o que estava fazendo.",
    },
  ],
  where: {
    en: "Settings → Phone → What bots can use, on the Android app, with Stay connected on.",
    "pt-BR":
      "Configurações → Celular → O que os bots podem usar, no app Android, com Ficar conectado ligado.",
  },
  pulls: [484],
};

const botApps: Feature = {
  title: {
    en: "Your bots make apps for you",
    "pt-BR": "Os seus bots fazem apps para você",
  },
  body: [
    {
      en: "Ask a bot for a shopping list, a tracker, a scoreboard or a small game, and it makes an app you use right in its reply, in full screen, in a window of its own in the desktop app, or from the new Apps page, on the web, the desktop app and Android. You and every bot share its data: tick something off on your phone and any bot reads it at once; ask any bot to add to it and you see the change as it happens, marked in the color of who made it.",
      "pt-BR":
        "Peça a um bot uma lista de compras, um controle, um placar ou um joguinho, e ele faz um app que você usa ali mesmo na resposta, em tela cheia, numa janela própria no app para computador ou pela nova página Apps, na web, no app para computador e no Android. Você e todos os bots compartilham os dados dele: marque algo no celular e qualquer bot lê na hora; peça a qualquer bot para acrescentar algo e você vê a mudança acontecendo, marcada na cor de quem fez.",
    },
    {
      en: "An app is yours, not the bot’s: deleting the bot that made it keeps the app and its data, and only you delete one; a bot that wants to asks you on a card first. Any bot can change any app, also one whose bot was deleted: it publishes a new version with a note of what changed, and Versions shows which bot published each. When a change reshapes the data your server keeps the records as they were, so Versions → Restore brings an earlier version back with them.",
      "pt-BR":
        "Um app é seu, não do bot: apagar o bot que o fez mantém o app e os dados dele, e só você apaga um; um bot que queira apagar pergunta antes num cartão. Qualquer bot pode mudar qualquer app, até um cujo bot foi apagado: ele publica uma versão nova com uma nota do que mudou, e Versões mostra qual bot publicou cada uma. Quando uma mudança reorganiza os dados o seu servidor guarda os registros como estavam, então Versões → Restaurar traz uma versão anterior de volta com eles.",
    },
  ],
  where: {
    en: "Apps, at the foot of the list beside Settings, or in a bot’s reply.",
    "pt-BR": "Apps, no pé da lista ao lado de Configurações, ou na resposta de um bot.",
  },
  pulls: [483],
};

const pinned: Feature = {
  title: {
    en: "Pin bots, rooms and apps, in your order",
    "pt-BR": "Fixe bots, salas e apps, na sua ordem",
  },
  body: [
    {
      en: "Pinned holds bots, rooms and apps together now, up to 24, in the order you choose: drag a tile on a computer, or use Move left and Move right in its menu. What you had pinned stays, bots first, then rooms.",
      "pt-BR":
        "Os Fixados agora juntam bots, salas e apps, até 24, na ordem que você escolher: arraste um bloco no computador, ou use Mover para a esquerda e Mover para a direita no menu dele. O que você já tinha fixado continua, primeiro os bots, depois as salas.",
    },
    {
      en: "Ask a bot to pin its new app or tidy the strip and it does, with a line in the conversation saying what it changed. A move you make on one device is never lost to one made at the same moment on another, or by a bot.",
      "pt-BR":
        "Peça a um bot para fixar o app novo dele ou arrumar os Fixados e ele faz, com uma linha na conversa dizendo o que mudou. Uma mudança que você faz num aparelho nunca se perde para outra feita no mesmo instante em outro aparelho, ou por um bot.",
    },
  ],
  where: {
    en: "Pinned, at the top of the list.",
    "pt-BR": "Fixados, no topo da lista.",
  },
  pulls: [483],
};

const extensions: Feature = {
  title: {
    en: "The browser blocks ads, and runs extensions",
    "pt-BR": "O navegador bloqueia anúncios e roda extensões",
  },
  body: [
    {
      en: "uBlock Origin Lite comes with the browser, on: ads and trackers are blocked in every tab you and your bots share, in the desktop app and in a bot’s browser on the server. Its button in the toolbar opens its panel, where you can make it filter less, or not at all, on a site. Private tabs run no extension.",
      "pt-BR":
        "O uBlock Origin Lite vem com o navegador, ligado: anúncios e rastreadores ficam bloqueados em todas as abas que você divide com os seus bots, no app para computador e no navegador de um bot no servidor. O botão dele na barra abre o painel, onde você pode fazê-lo filtrar menos, ou nada, num site. Abas privadas não rodam nenhuma extensão.",
    },
    {
      en: "The desktop app’s browser runs other Chrome extensions too. The extensions page shows what each one can read and change in plain words, with its switch, whether it shows in the toolbar and its options, and Load unpacked adds one from a folder, as Chrome’s developer mode does.",
      "pt-BR":
        "O navegador do app para computador roda outras extensões do Chrome também. A página de extensões mostra o que cada uma pode ler e mudar, em palavras simples, com a chave dela, se ela aparece na barra e as opções dela, e Carregar sem compactação adiciona uma a partir de uma pasta, como o modo de desenvolvedor do Chrome.",
    },
  ],
  media: {
    kind: "image",
    file: "extensions.webp",
    width: 1440,
    height: 940,
    alt: {
      en: "The browser’s window on the extensions page: uBlock Origin Lite’s shield and the puzzle button beside the address, and uBlock Origin Lite on, with what it can read and change, Show in the toolbar and Options.",
      "pt-BR":
        "A janela do navegador na página de extensões: o escudo do uBlock Origin Lite e o botão de quebra-cabeça ao lado do endereço, e o uBlock Origin Lite ligado, com o que ele pode ler e mudar, Mostrar na barra e Opções.",
    },
  },
  where: {
    en: "The puzzle button in the browser’s toolbar, the browser’s menu, or Settings → Browser.",
    "pt-BR":
      "O botão de quebra-cabeça na barra do navegador, o menu do navegador ou Configurações → Navegador.",
  },
  pulls: [480],
};

export const v0_19_0: ReleaseNotes = {
  version: "0.19.0",
  summary: {
    en: "Your bots make apps you use with them, a shopping list, a tracker or a small game, with data you and every bot share, and Pinned holds bots, rooms and apps in your order. You can talk to each bot on Telegram. Dark mode is a soft charcoal, with pure black kept as a theme of its own, the browser blocks ads with uBlock Origin Lite and runs Chrome extensions, it always opens in its own window, a bot can watch a part of a page for you, Android notifications come straight from your own server, your bots can use your phone’s calendar, contacts, photos and location, and each release now opens as a page of what it brought, with pictures, the first time you open the app after an update. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Os seus bots fazem apps que você usa com eles, uma lista de compras, um controle ou um joguinho, com dados que você e todos os bots compartilham, e os Fixados juntam bots, salas e apps na sua ordem. Você pode conversar com cada bot no Telegram. O modo escuro é um carvão suave, com o preto puro guardado como um tema próprio, o navegador bloqueia anúncios com o uBlock Origin Lite e roda extensões do Chrome, ele sempre abre numa janela própria, um bot pode vigiar uma parte de uma página para você, as notificações no Android vêm direto do seu servidor, os seus bots podem usar a agenda, os contatos, as fotos e a localização do seu celular, e cada versão agora abre como uma página do que ela trouxe, com imagens, na primeira vez que você abre o app depois de uma atualização. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Your bots make apps you use with them, with data you and every bot share.",
        "pt-BR":
          "Os seus bots fazem apps que você usa com eles, com dados que você e todos os bots compartilham.",
      },
      feature: botApps,
    },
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
        en: "Android notifications come straight from your own server, with no Google or Expo in between.",
        "pt-BR":
          "As notificações no Android vêm direto do seu servidor, sem Google nem Expo no meio.",
      },
      feature: phoneLink,
    },
  ],
  areas: [
    {
      title: { en: "Apps", "pt-BR": "Apps" },
      features: [botApps],
    },
    {
      title: { en: "The list", "pt-BR": "A lista" },
      features: [pinned],
    },
    {
      title: { en: "Telegram", "pt-BR": "Telegram" },
      features: [telegram],
    },
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [extensions, browserWindow, browserIcon],
    },
    {
      title: { en: "Appearance", "pt-BR": "Aparência" },
      features: [charcoal],
    },
    {
      title: { en: "Routines", "pt-BR": "Rotinas" },
      features: [pageWatch],
    },
    {
      title: { en: "Phone", "pt-BR": "Celular" },
      features: [phoneLink, phoneTools],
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
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first, then runs this release’s migrations:",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes, depois rodam as migrações desta versão:",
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
              en: "0080 replaces the push tables, which no build ever used, with the phones’ connections and the notifications kept for them.",
              "pt-BR":
                "0080 troca as tabelas de push, que nenhuma versão chegou a usar, pelas conexões dos celulares e as notificações guardadas para eles.",
            },
            {
              en: "0081 adds what each phone lets bots use, and which bots, and what each of their calls did there.",
              "pt-BR":
                "0081 guarda o que cada celular deixa os bots usarem, quais bots, e o que cada chamada deles fez ali.",
            },
            {
              en: "0082 adds the bots’ apps: their versions, their records, the records kept before a version reshapes them, and the app cards in conversations.",
              "pt-BR":
                "0082 acrescenta os apps dos bots: as versões, os registros, os registros guardados antes de uma versão os reorganizar e os cartões dos apps nas conversas.",
            },
            {
              en: "0083 moves what you pinned into one strip in order, the bots first and then the rooms, as you saw them.",
              "pt-BR":
                "0083 passa o que você fixou para uma só fileira em ordem, primeiro os bots e depois as salas, como você os via.",
            },
            {
              en: "0084 adds Telegram: a bot’s Telegram conversation as a third place beside its conversation and the rooms, and your hub, your account and your bots’ Telegram bots, and keeps a voice message’s transcript with its file. It rewrites the conversations’ entries and the tables of turns and wakes in place, which takes a moment on a large history.",
              "pt-BR":
                "0084 adiciona o Telegram: a conversa de um bot no Telegram como um terceiro lugar, ao lado da conversa dele e das salas, e o seu hub, a sua conta e os bots do Telegram dos seus bots, e guarda a transcrição de uma mensagem de voz junto do arquivo. Ela reescreve as entradas das conversas e as tabelas de turnos e acordares no lugar, o que leva um instante num histórico grande.",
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
        en: "The server downloads uBlock Origin Lite from its author’s release on GitHub the first time its browser starts after the update, and checks it. Should it not reach GitHub, the browser runs without it, `j3-bots doctor` says so, and the next start tries again.",
        "pt-BR":
          "O servidor baixa o uBlock Origin Lite da versão do autor no GitHub na primeira vez que o navegador dele abre depois da atualização, e o confere. Se ele não alcançar o GitHub, o navegador roda sem ele, o `j3-bots doctor` avisa, e a próxima abertura tenta de novo.",
      },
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
        en: "No build of 0.18.0 or before could turn notifications on while the app was closed, so an Android app not updated yet loses nothing. Update it, then turn on Settings → Phone → Stay connected.",
        "pt-BR":
          "Nenhuma versão até a 0.18.0 conseguia ligar notificações com o app fechado, então um app Android ainda não atualizado não perde nada. Atualize-o e depois ligue Configurações → Celular → Ficar conectado.",
      },
    },
    {
      text: {
        en: "A 0.18.0 app has no Apps page, and shows an app’s card, a bot’s ask to delete one and a bot’s change to Pinned as a line saying it needs a newer version. Its Pinned shows the bots and rooms you pinned, in its own order, and no apps. A 0.19.0 app on a 0.18.0 server shows no apps, and its Pinned holds bots and rooms as before, with no way to reorder them. A 0.18.0 app has no Telegram button, page or section, and shows only the bot’s conversation in the app. Your bots talk on Telegram all the same: update the app to set Telegram up and read those conversations.",
        "pt-BR":
          "Um app 0.18.0 não tem a página Apps e mostra o cartão de um app, o pedido de um bot para apagar um e a mudança de um bot nos Fixados como uma linha dizendo que precisa de uma versão mais nova. Os Fixados dele mostram os bots e salas que você fixou, na ordem dele, e nenhum app. Um app 0.19.0 num servidor 0.18.0 não mostra apps, e os Fixados dele têm bots e salas como antes, sem como reordená-los. Um app 0.18.0 não tem o botão, a página nem a seção do Telegram, e mostra só a conversa do bot no app. Os seus bots conversam no Telegram do mesmo jeito: atualize o app para configurar o Telegram e ler essas conversas.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.18.0 puts back the databases from the snapshot, so a theme 0078 moved goes back to `preto`, the phones’ connections are gone, and so are the apps, every app made or changed since the update and its data with it, and Pinned goes back to how it was. An app put back to 0.18.0 shows Palco in pure black again, and a device that picked Black shows the server’s default. A 0.19.0 Android app on a 0.18.0 server finds no connection there and stops trying until the app next starts, so it gets no notifications while it is closed.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.18.0 devolve os bancos de dados do snapshot, então um tema que a 0078 moveu volta para `preto`, as conexões dos celulares somem, e os apps também, com tudo o que foi feito ou mudado neles desde a atualização, e os Fixados voltam a ser como eram. Um app de volta à 0.18.0 mostra o Palco em preto puro de novo, e um aparelho que escolheu o Preto mostra o padrão do servidor. Um app Android 0.19.0 num servidor 0.18.0 não encontra a conexão lá e para de tentar até o app abrir de novo, então não recebe notificações com o app fechado.",
      },
    },
    {
      text: {
        en: "A desktop app or a server put back to 0.18.0 runs no extension, so pages show their ads again. What the extensions kept stays on disk, unused, and is there again after the next update.",
        "pt-BR":
          "Um app para computador ou um servidor de volta à 0.18.0 não roda nenhuma extensão, então as páginas voltam a mostrar anúncios. O que as extensões guardaram fica no disco, sem uso, e volta a valer depois da próxima atualização.",
      },
    },
    {
      text: {
        en: "Rolling back forgets Telegram on the server: your bots stop answering there, and what was said there since the update stays only in Telegram, whose bots stay in your account. Telegram’s tokens are kept in a file of their own, which 0.18.0 doesn’t read and the secrets don’t depend on. Updating again forgets them too, so you set Telegram up again in Settings → Telegram.",
        "pt-BR":
          "Voltar atrás faz o servidor esquecer o Telegram: os seus bots param de responder lá, e o que foi dito lá desde a atualização fica só no Telegram, cujos bots continuam na sua conta. Os tokens do Telegram ficam num arquivo só deles, que a 0.18.0 não lê e do qual os segredos não dependem. Atualizar de novo também os esquece, então você configura o Telegram de novo em Configurações → Telegram.",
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
            en: "A bot making and changing an app with a real model, checked only by tests that call its tools.",
            "pt-BR":
              "Um bot fazendo e mudando um app com um modelo de verdade, conferido só por testes que chamam as ferramentas dele.",
          },
        },
        {
          text: {
            en: "Apps and the new Pinned on Android, checked only by their types and tests.",
            "pt-BR":
              "Os apps e os novos Fixados no Android, conferidos só pelos tipos e testes deles.",
          },
        },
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
            en: "Extensions in the Mac build, and an extension’s rows in a page’s menu, which neither uBlock Origin Lite nor a test adds.",
            "pt-BR":
              "Extensões na versão para Mac, e as linhas de uma extensão no menu de uma página, que nem o uBlock Origin Lite nem um teste adiciona.",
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
        {
          text: {
            en: "The phone’s connection, and what bots use on the phone, on a real phone: the server’s side is tested, the Android side only compiled. What it costs in battery over a day is not measured yet, and the makers’ extra battery steps come from their own guides.",
            "pt-BR":
              "A conexão do celular, e o que os bots usam no celular, num celular de verdade: o lado do servidor é testado, o lado do Android só foi compilado. Quanto ela gasta de bateria ao longo de um dia ainda não foi medido, e os passos de bateria a mais de cada fabricante vêm dos guias deles.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "An app reaches no network: it shows only what you and your bots put in it. It holds up to 5,000 records and 10 MB, a bot makes up to 50 apps, and Restore reaches an app’s 20 newest versions, bringing their data back while it is kept, up to 30 MB an app.",
            "pt-BR":
              "Um app não acessa a rede: ele mostra só o que você e os seus bots põem nele. Ele guarda até 5.000 registros e 10 MB, um bot faz até 50 apps, e Restaurar alcança as 20 versões mais novas de um app, trazendo os dados delas de volta enquanto estão guardados, até 30 MB por app.",
          },
        },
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
            en: "A bot’s browser on the server always runs uBlock Origin Lite: turning it off in the desktop app turns it off there only.",
            "pt-BR":
              "O navegador de um bot no servidor sempre roda o uBlock Origin Lite: desligá-lo no app para computador o desliga só ali.",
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
            en: "An extension comes only from a folder, with Load unpacked. One that needs what the desktop app’s browser lacks, such as bookmarks, history, downloads or a side panel, loads, and the extensions page names what won’t work. One whose blocking rules are only in its manifest blocks nothing there yet.",
            "pt-BR":
              "Uma extensão vem só de uma pasta, com Carregar sem compactação. Uma que precisa do que o navegador do app para computador não tem, como favoritos, histórico, downloads ou um painel lateral, carrega, e a página de extensões diz o que não vai funcionar. Uma cujas regras de bloqueio estão só no manifesto ainda não bloqueia nada ali.",
          },
        },
        {
          text: {
            en: "A desktop app started with `--no-sandbox` runs no extension, and its extensions page says so.",
            "pt-BR":
              "Um app para computador aberto com `--no-sandbox` não roda nenhuma extensão, e a página de extensões dele avisa.",
          },
        },
        {
          text: {
            en: "What’s new loads its pictures and clips from GitHub: a device that can’t reach it reads each one’s description in its place.",
            "pt-BR":
              "As novidades carregam as imagens e vídeos do GitHub: um aparelho que não o alcança lê a descrição de cada um no lugar.",
          },
        },
        {
          text: {
            en: "On an iPhone, the app shows notifications only while it is open: the phone connection is Android’s.",
            "pt-BR":
              "No iPhone, o app mostra notificações só enquanto está aberto: a conexão do celular é do Android.",
          },
        },
        {
          text: {
            en: "A bot uses only an Android phone, and saves an image to it only on Android 10 or later.",
            "pt-BR":
              "Um bot usa só um celular Android, e salva uma imagem nele só no Android 10 ou mais novo.",
          },
        },
        {
          text: {
            en: "A phone reaches your server only from where the server can be reached: one on your home network notifies the phone only while it is on that network, or on a private network such as a VPN that reaches it.",
            "pt-BR":
              "Um celular só alcança o seu servidor de onde o servidor pode ser alcançado: um servidor na rede de casa só notifica o celular enquanto ele está nessa rede, ou numa rede privada, como uma VPN, que chega até ele.",
          },
        },
      ],
    },
  ],
};
