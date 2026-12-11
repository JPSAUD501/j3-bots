// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.28.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

// Rooms.

const formRoom: Feature = {
  title: {
    en: "Drag a bot onto another to form a room",
    "pt-BR": "Arraste um bot até outro para formar uma sala",
  },
  body: [
    {
      en: "Pick up a bot in your list and drop it on another: a room of the two is born. The bot you carry is a little frightened, the two look at each other on the way, and it’s relieved when you let go. Then the bots build their team themselves: each says in one sentence what it brings, and together they choose the room’s name. The room’s line reads “Building the team…” until they are done, then “Ready to work”.",
      "pt-BR":
        "Pegue um bot na sua lista e solte em outro: nasce uma sala com os dois. O bot que você carrega fica um pouco assustado, os dois se olham no caminho, e ele fica aliviado quando você solta. Depois os bots montam o time sozinhos: cada um diz numa frase o que traz, e juntos eles escolhem o nome da sala. A linha da sala diz “Montando o time…” até eles terminarem, e então “Pronto para trabalhar”.",
    },
    {
      en: "Drop a bot on a room and it joins, with a sentence of its own. Undo stays a few seconds, before your bots spend any usage, and a room holds up to six bots. It works in the list, the folded list and your pinned bots, and on Android with a long press. A bot’s menu has Form a room with… to do the same without dragging.",
      "pt-BR":
        "Solte um bot numa sala e ele entra, com uma frase dele. Desfazer fica disponível por alguns segundos, antes que os seus bots gastem qualquer uso, e uma sala tem no máximo seis bots. Funciona na lista, na lista recolhida e nos seus bots fixados, e no Android com um toque longo. O menu de um bot tem Formar sala com… para fazer o mesmo sem arrastar.",
    },
  ],
  media: {
    kind: "video",
    file: "join-room.webm",
    poster: "join-room.webp",
    width: 608,
    height: 1100,
    alt: {
      en: "A list of bots and rooms. Juniper is picked up and lifts out of the list as a card, with a frightened face. Carried over the room Calendar crew, whose row gets a dashed outline, it is let go: its face flies into the room’s picture, which goes from three faces to four, and a line at the bottom says “Juniper joined Calendar crew”.",
      "pt-BR":
        "Uma lista de bots e salas. A Juniper é pega e sai da lista como um cartão, com o rosto assustado. Levada até a sala Calendar crew, cuja linha ganha um contorno tracejado, ela é solta: o rosto dela voa para a imagem da sala, que passa de três rostos para quatro, e uma linha embaixo diz “Juniper joined Calendar crew” (em português, “Juniper entrou em Calendar crew”).",
    },
  },
  pulls: [663],
};

const roomPicture: Feature = {
  title: {
    en: "A room’s picture shows who is in it",
    "pt-BR": "A imagem de uma sala mostra quem está nela",
  },
  body: [
    {
      en: "A room’s picture showed only two of its bots, so a third one joining changed nothing you could see. It now shows up to four faces, three in a triangle and four in a square, and from five on three faces and how many more. When a bot joins, the faces already there make room for it.",
      "pt-BR":
        "A imagem de uma sala mostrava só dois dos bots dela, então um terceiro entrando não mudava nada que desse para ver. Agora ela mostra até quatro rostos, três num triângulo e quatro num quadrado, e a partir de cinco, três rostos e quantos mais há. Quando um bot entra, os rostos que já estavam ali abrem espaço para ele.",
    },
  ],
  pulls: [663],
};

// The bots' personality.

const temperament: Feature = {
  title: {
    en: "Each bot has a temperament of its own",
    "pt-BR": "Cada bot tem um temperamento próprio",
  },
  body: [
    {
      en: "A bot now carries itself its own way: calm or lively, curious or settled, warm or reserved. It picks this itself from its job, in its next conversation after the update, and picks again when its job changes. There is nothing to set.",
      "pt-BR":
        "Agora cada bot tem o próprio jeito: calmo ou animado, curioso ou sossegado, caloroso ou reservado. Ele escolhe isso sozinho a partir do trabalho dele, na próxima conversa depois da atualização, e escolhe de novo quando o trabalho dele muda. Não há nada para configurar.",
    },
    {
      en: "A calm bot breathes slower and moves less; a lively one stands on its toes and answers a tap with more bounce. A curious one looks around more, and a warm one shows its mood more and turns toward you. Until a bot has picked, it sits in the middle of each.",
      "pt-BR":
        "Um bot calmo respira mais devagar e se mexe menos; um animado fica na ponta dos pés e responde a um toque com mais pulo. Um curioso olha mais em volta, e um caloroso mostra mais o humor e se vira para você. Até escolher, um bot fica no meio de cada um.",
    },
  ],
  media: {
    kind: "video",
    file: "temperament.webm",
    poster: "temperament.webp",
    width: 728,
    height: 352,
    alt: {
      en: "Three bots at rest, labeled Calm, Middle and Lively. The calm green one breathes slowly and barely moves; the blue one in the middle glances about now and then; the lively red one bobs on its toes with a small smile.",
      "pt-BR":
        "Três bots parados, com os nomes Calm, Middle e Lively (em português, calmo, no meio e animado). O verde, calmo, respira devagar e quase não se mexe; o azul, no meio, olha em volta de vez em quando; o vermelho, animado, balança na ponta dos pés com um sorrisinho.",
    },
  },
  pulls: [664],
};

const mood: Feature = {
  title: {
    en: "A bot’s face shows how its work went",
    "pt-BR": "O rosto de um bot mostra como foi o trabalho",
  },
  body: [
    {
      en: "After something that really happened, a bot’s face shows a mood that fades by itself within minutes: proud after work you asked for, relieved once it gets going again after something failed, focused in a long task and content after any other. With nothing to do it grows calm, and sleepy after an hour and a half.",
      "pt-BR":
        "Depois de algo que aconteceu de verdade, o rosto de um bot mostra um humor que some sozinho em alguns minutos: orgulhoso depois de um trabalho que você pediu, aliviado quando volta a andar depois de algo que falhou, concentrado numa tarefa longa e contente depois de qualquer outra. Sem nada para fazer ele fica calmo, e com sono depois de uma hora e meia.",
    },
    {
      en: "Moods are only good or neutral: a bot is never shown sad or bored. Waiting for you and being stuck show as they did, with no mood.",
      "pt-BR":
        "Os humores são só bons ou neutros: um bot nunca aparece triste ou entediado. Esperando por você ou travado, ele aparece como antes, sem humor.",
    },
  ],
  media: {
    kind: "video",
    file: "moods.webm",
    poster: "moods.webp",
    width: 1128,
    height: 488,
    alt: {
      en: "Two rows of bots, a calm green one above and a lively red one below, each in six moods: proud, standing tall with a broad smile; relieved, shoulders down; focused, with a narrowed eye; content, smiling and blushing; calm, its lids lowered; sleepy, nodding off.",
      "pt-BR":
        "Duas fileiras de bots, um verde calmo em cima e um vermelho animado embaixo, cada um em seis humores: orgulhoso, de pé e alto com um sorriso largo; aliviado, de ombros baixos; concentrado, com o olho apertado; contente, sorrindo e corado; calmo, com as pálpebras baixas; com sono, cochilando.",
    },
  },
  pulls: [664],
};

const work: Feature = {
  title: {
    en: "A bot’s face shows what it is working on",
    "pt-BR": "O rosto de um bot mostra no que ele está trabalhando",
  },
  body: [
    {
      en: "While a bot works, its face moves its own way for each kind of work, so you can tell them apart at a glance: its eye runs along lines as it reads, ticks in short bursts as it writes, glides across a page as it browses, holds still while a command runs, and darts about as it searches.",
      "pt-BR":
        "Enquanto um bot trabalha, o rosto dele se mexe de um jeito para cada tipo de trabalho, então dá para diferenciar num relance: o olho corre pelas linhas quando ele lê, dá toquinhos rápidos quando ele escreve, desliza pela página quando ele navega, fica parado enquanto um comando roda, e salta de um ponto a outro quando ele procura.",
    },
  ],
  media: {
    kind: "video",
    file: "work.webm",
    poster: "work.webp",
    width: 1224,
    height: 320,
    alt: {
      en: "Six blue bots at work, labeled reading, writing, browsing, running, searching and other work, each moving its eye and antenna in a rhythm of its own.",
      "pt-BR":
        "Seis bots azuis trabalhando, com os nomes reading, writing, browsing, running, searching e other work (em português, lendo, escrevendo, navegando, rodando, procurando e outro trabalho), cada um mexendo o olho e a antena num ritmo próprio.",
    },
  },
  pulls: [664],
};

const teamGlances: Feature = {
  title: {
    en: "The bots in a room look at each other",
    "pt-BR": "Os bots de uma sala olham uns para os outros",
  },
  body: [
    {
      en: "At the top of a room’s conversation, its members’ faces are alive: they look at whoever answers, and nod to a teammate as it finishes. Bots that share two or more rooms wave their antennas at each other.",
      "pt-BR":
        "No alto da conversa de uma sala, os rostos dos membros estão vivos: eles olham para quem está respondendo, e acenam com a cabeça para um colega quando ele termina. Bots que estão juntos em duas ou mais salas balançam as antenas um para o outro.",
    },
  ],
  media: {
    kind: "video",
    file: "team-glances.webm",
    poster: "team-glances.webp",
    width: 560,
    height: 248,
    alt: {
      en: "Three bots of a room side by side, a green one, a red one and a purple one, turning their eyes toward the one that answers, which works with its antenna humming.",
      "pt-BR":
        "Três bots de uma sala lado a lado, um verde, um vermelho e um roxo, virando os olhos para o que está respondendo, que trabalha com a antena vibrando.",
    },
  },
  pulls: [664],
};

const moments: Feature = {
  title: {
    en: "Bots celebrate milestones, and get sleepy at night",
    "pt-BR": "Os bots comemoram marcos, e ficam com sono à noite",
  },
  body: [
    {
      en: "A bot marks a few moments once, its own way: a big task you asked for done, its first task, its 10th, 25th, 50th and later ones, and pulling itself together after an error. A calm bot stands tall and smiles, and a lively one jumps and spins.",
      "pt-BR":
        "Um bot marca alguns momentos uma vez, do jeito dele: uma tarefa grande que você pediu terminada, a primeira tarefa dele, a 10ª, a 25ª, a 50ª e as seguintes, e se recompor depois de um erro. Um bot calmo fica de pé e alto e sorri, e um animado pula e gira.",
    },
    {
      en: "At rest, bots grow drowsy from 9:30 in the evening, most after midnight, and they stretch the first time you open the app in a day.",
      "pt-BR":
        "Parados, os bots vão ficando sonolentos a partir das 21:30, mais ainda depois da meia-noite, e se espreguiçam na primeira vez que você abre o app no dia.",
    },
  ],
  media: {
    kind: "video",
    file: "moments.webm",
    poster: "moments.webp",
    width: 864,
    height: 536,
    alt: {
      en: "A calm green bot above and a lively red one below, each marking four moments: a task done, a first task, a milestone and composing itself. The calm one stands tall and smiles; the lively one jumps and spins.",
      "pt-BR":
        "Um bot verde calmo em cima e um vermelho animado embaixo, cada um marcando quatro momentos: uma tarefa terminada, uma primeira tarefa, um marco e se recompor. O calmo fica de pé e alto e sorri; o animado pula e gira.",
    },
  },
  pulls: [664],
};

// Conversations.

const calmWork: Feature = {
  title: {
    en: "A bot’s work reads calm",
    "pt-BR": "O trabalho de um bot fica tranquilo de ler",
  },
  body: [
    {
      en: "While a bot works, its line says in one short sentence what it is trying to do, such as “Going to a page”, with no step counter. When it is done, a small “See what it did” under its reply opens its steps in plain words. A step that didn’t work at first, which the bot got past, says so quietly: red is kept for work that failed as a whole and for when the bot needs you.",
      "pt-BR":
        "Enquanto um bot trabalha, a linha dele diz numa frase curta o que ele está tentando fazer, como “Indo para uma página”, sem contador de passos. Quando ele termina, um pequeno “Ver o que fez” embaixo da resposta abre os passos dele em palavras simples. Um passo que não deu certo de primeira, e que o bot contornou, diz isso discretamente: o vermelho fica para um trabalho que falhou por inteiro e para quando o bot precisa de você.",
    },
    {
      en: "A card you already answered, such as a sign-in, a question or an approval, closes up into one line, like “Signed in to the account · shop.example.com”. A press opens the card again.",
      "pt-BR":
        "Um cartão que você já respondeu, como um login, uma pergunta ou uma aprovação, se fecha numa linha só, como “Entrou na conta · shop.example.com”. Um toque abre o cartão de novo.",
    },
  ],
  media: {
    kind: "image",
    file: "settled-cards.webp",
    width: 1164,
    height: 304,
    alt: {
      en: "Four quiet lines in a conversation, each a card already answered: “Signed in to the account · shop.example.com”, “You answered · Friday afternoon” and “Allowed until it starts fresh”, each with a check, and “You didn’t send “GitHub token””, with a dash.",
      "pt-BR":
        "Quatro linhas discretas numa conversa, cada uma um cartão já respondido: “Signed in to the account · shop.example.com”, “You answered · Friday afternoon” e “Allowed until it starts fresh” (em português, “Entrou na conta”, “Você respondeu · sexta à tarde” e “Permitido até recomeçar”), cada uma com um tique, e “You didn’t send “GitHub token”” (“Você não enviou “GitHub token””), com um traço.",
    },
  },
  pulls: [662],
};

const details: Feature = {
  title: {
    en: "A bot’s details show what it does, with its settings a page away",
    "pt-BR":
      "Os detalhes de um bot mostram o que ele faz, com as configurações numa página à parte",
  },
  body: [
    {
      en: "A bot’s Details now open on what it does: its job in two lines, then its routines, the apps it made, its teammates and its files, three of each with See all for the rest. A list with nothing in it doesn’t show.",
      "pt-BR":
        "Os Detalhes de um bot agora abrem no que ele faz: o trabalho dele em duas linhas, depois as rotinas, os apps que ele fez, os colegas e os arquivos, três de cada, e um link leva à lista inteira. Uma lista vazia não aparece.",
    },
    {
      en: "Its AI, what it can use, its memory, Start fresh and Delete are on a Settings page at the end. A notice whose fix is a setting has a button that opens it there.",
      "pt-BR":
        "A IA dele, o que ele pode usar, a memória, Recomeçar e Excluir ficam numa página de Configurações no fim. Um aviso que se resolve numa configuração tem um botão que a abre ali.",
    },
  ],
  media: {
    kind: "image",
    file: "details.webp",
    width: 1360,
    height: 1440,
    alt: {
      en: "Two pages of Scout’s details side by side. The first shows Scout’s face, its job in two lines with See all, Edit and Share, and its routines with See all 8. The second, Settings, shows its AI, Claude Code, its permission mode, the switch to browse the web, its connectors and its memory.",
      "pt-BR":
        "Duas páginas dos detalhes do Scout lado a lado. A primeira mostra o rosto do Scout, o trabalho dele em duas linhas com See all, Edit e Share, e as rotinas com See all 8 (em português, Ver tudo, Editar, Compartilhar e Ver as 8). A segunda, Settings (Configurações), mostra a IA dele, o Claude Code, o modo de permissão, a chave para navegar na web, os conectores e a memória.",
    },
  },
  pulls: [661],
};

// Bots in the browser.

const browserHelp: Feature = {
  title: {
    en: "When a bot asks for help on a site, you help in its own tab",
    "pt-BR": "Quando um bot pede ajuda num site, você ajuda na aba dele",
  },
  body: [
    {
      en: "When a bot needs you on a site, such as to sign in, Open browser on its card in the desktop app now shows the bot’s own tab. You sign in there, press Done and watch it carry on in the same tab, with no extra tab left over. When its tab is on another computer, a tab of yours opens at the very page the bot was on, not the site’s front page.",
      "pt-BR":
        "Quando um bot precisa de você num site, como para entrar numa conta, Abrir navegador no cartão dele, no app para computador, agora mostra a aba do próprio bot. Você entra ali, aperta Pronto e vê ele continuar na mesma aba, sem sobrar aba nenhuma. Quando a aba dele está em outro computador, uma aba sua abre exatamente na página em que o bot estava, e não na página inicial do site.",
    },
    {
      en: "While the card waits, no bot acts in that tab, and the tab stops telling sites that a bot drives it.",
      "pt-BR":
        "Enquanto o cartão espera, nenhum bot age naquela aba, e a aba deixa de dizer aos sites que um bot a controla.",
    },
  ],
  pulls: [660],
};

// Around the app.

const icons: Feature = {
  title: {
    en: "New icons: your bots arrive",
    "pt-BR": "Ícones novos: os seus bots chegando",
  },
  body: [
    {
      en: "J3 Bots’ icon is now a pair of bots coming in from its bottom edge, looking at each other. J3 Browser’s is a browser window the same pair peeks into. Each size is drawn on its own, so the small ones in a taskbar or a tab stay sharp.",
      "pt-BR":
        "O ícone do J3 Bots agora é um par de bots entrando pela borda de baixo, olhando um para o outro. O do J3 Browser é uma janela de navegador onde o mesmo par espia. Cada tamanho é desenhado à parte, então os pequenos, numa barra de tarefas ou numa aba, continuam nítidos.",
    },
    {
      en: "In the system tray, while something waits for you, their antenna lights take the waiting color and the pair looks out at you.",
      "pt-BR":
        "Na bandeja do sistema, enquanto algo espera por você, as luzes das antenas ficam na cor de espera e o par olha para você.",
    },
  ],
  media: {
    kind: "image",
    file: "icons.webp",
    width: 1104,
    height: 512,
    alt: {
      en: "Two app icons on a near-black rounded square. J3 Bots: a green bot and a larger purple one rising from the bottom edge, looking at each other with their antenna lights on and a small smile. J3 Browser: a white browser window with an address bar, the same green and purple pair peeking up from the bottom of the page.",
      "pt-BR":
        "Dois ícones de app num quadrado arredondado quase preto. J3 Bots: um bot verde e um roxo maior surgindo pela borda de baixo, olhando um para o outro com as luzes das antenas acesas e um sorrisinho. J3 Browser: uma janela de navegador branca com a barra de endereço, com o mesmo par verde e roxo espiando pela parte de baixo da página.",
    },
  },
  pulls: [665],
};

const spelling: Feature = {
  title: {
    en: "Right-click a misspelled word to correct it",
    "pt-BR": "Clique com o botão direito numa palavra errada para corrigi-la",
  },
  body: [
    {
      en: "In the desktop app, a misspelled word in the message box, quick access and the app’s other fields was underlined, but a right-click on it did nothing. It now offers its corrections, Add to dictionary, copy and paste. It checks in the language the app shows.",
      "pt-BR":
        "No app para computador, uma palavra errada na caixa de mensagem, no acesso rápido e nos outros campos do app ficava sublinhada, mas um clique com o botão direito nela não fazia nada. Agora ele oferece as correções, Adicionar ao dicionário, copiar e colar. A verificação é no idioma que o app mostra.",
    },
  ],
  pulls: [659],
};

export const v0_28_0: ReleaseNotes = {
  version: "0.28.0",
  summary: {
    en: "Your bots now have a personality: each picks a temperament from its job, and its face shows its mood and what it is working on. Drag one bot onto another to form a room, and the bots build their team themselves. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Agora os seus bots têm personalidade: cada um escolhe um temperamento a partir do trabalho dele, e o rosto mostra o humor e no que ele está trabalhando. Arraste um bot até outro para formar uma sala, e os bots montam o time sozinhos. Ela fixa o T3 Code 0.1.13.",
  },
  hero: {
    kind: "video",
    file: "form-room.webm",
    poster: "form-room.webp",
    width: 608,
    height: 952,
    alt: {
      en: "A list of bots. Moss is picked up and lifts out of the list as a card, with a frightened face, and is carried over Otto, whose row gets a dashed outline and the words “Let go to form a room”. Let go, the two faces fly into a new row, “Otto and Moss”, where they melt into one turning blob while it reads “Building the team…”. A line at the bottom says “Room formed with Otto and Moss”, with Undo. Then the blob splits back into the two faces, and the room is named Calendar crew, “Ready to work”.",
      "pt-BR":
        "Uma lista de bots. O Moss é pego e sai da lista como um cartão, com o rosto assustado, e é levado até o Otto, cuja linha ganha um contorno tracejado e as palavras “Let go to form a room” (em português, “Solte para formar uma sala”). Solto, os dois rostos voam para uma linha nova, “Otto and Moss”, onde se fundem numa bolha que gira enquanto ela diz “Building the team…” (“Montando o time…”). Uma linha embaixo diz “Room formed with Otto and Moss” (“Sala formada com Otto e Moss”), com Undo (Desfazer). Depois a bolha se separa de novo nos dois rostos, e a sala ganha o nome Calendar crew, “Ready to work” (“Pronto para trabalhar”).",
    },
  },
  highlights: [
    {
      text: {
        en: "Drag a bot onto another to form a room, and the bots build their team: each says what it brings, and together they name the room.",
        "pt-BR":
          "Arraste um bot até outro para formar uma sala, e os bots montam o time: cada um diz o que traz, e juntos eles dão nome à sala.",
      },
      feature: formRoom,
    },
    {
      text: {
        en: "Each bot has a temperament it picks from its job, and its face shows its mood and what it is working on.",
        "pt-BR":
          "Cada bot tem um temperamento que ele escolhe a partir do trabalho, e o rosto dele mostra o humor e no que ele está trabalhando.",
      },
      feature: temperament,
    },
    {
      text: {
        en: "New icons: J3 Bots is a pair of bots arriving, and J3 Browser a window they peek into.",
        "pt-BR":
          "Ícones novos: o J3 Bots é um par de bots chegando, e o J3 Browser uma janela onde eles espiam.",
      },
      feature: icons,
    },
    {
      text: {
        en: "A bot’s work reads calm: one plain sentence while it works, and a card you answered closes up into one line.",
        "pt-BR":
          "O trabalho de um bot fica tranquilo de ler: uma frase simples enquanto ele trabalha, e um cartão que você respondeu se fecha numa linha.",
      },
      feature: calmWork,
    },
    {
      text: {
        en: "A bot’s details show what it does first, with its settings on a page of their own.",
        "pt-BR":
          "Os detalhes de um bot mostram primeiro o que ele faz, com as configurações numa página só delas.",
      },
      feature: details,
    },
  ],
  areas: [
    {
      title: { en: "Rooms", "pt-BR": "Salas" },
      features: [formRoom, roomPicture],
    },
    {
      title: { en: "Your bots’ personality", "pt-BR": "A personalidade dos seus bots" },
      features: [temperament, mood, work, teamGlances, moments],
    },
    {
      title: { en: "Conversations", "pt-BR": "Conversas" },
      features: [calmWork, details],
    },
    {
      title: { en: "Bots in the browser", "pt-BR": "Bots no navegador" },
      features: [browserHelp],
    },
    {
      title: { en: "Around the app", "pt-BR": "Pelo app" },
      features: [icons, spelling],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.27.0 do, so an app and a server on any of them keep talking in either order. An app of 0.28.0 against an older server can’t form rooms by dragging, shows every bot in the middle of its temperament, with no mood once it rests and no moments, and opens a sign-in card at the site’s front page when the bot’s tab is elsewhere, until the server is updated. An older app against a server of 0.28.0 shows two faces in a room’s picture. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.27.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Um app 0.28.0 com um servidor mais antigo não forma salas arrastando, mostra todo bot no meio do temperamento, sem humor quando está parado e sem momentos, e abre um cartão de login na página inicial do site quando a aba do bot está em outro lugar, até o servidor ser atualizado. Um app mais antigo com um servidor 0.28.0 mostra dois rostos na imagem de uma sala. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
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
            en: "The introductions of the bots you put in a room by dragging, and whether a room still waits for its members to name it: none to begin with.",
            "pt-BR":
              "As apresentações dos bots que você põe numa sala arrastando, e se uma sala ainda espera os membros darem o nome dela: nenhuma no começo.",
          },
        },
        {
          text: {
            en: "Each bot’s temperament, empty until the bot picks it in its next conversation.",
            "pt-BR": "O temperamento de cada bot, vazio até o bot escolher na próxima conversa.",
          },
        },
      ],
    },
    {
      text: {
        en: "The desktop app follows the server from the update prompt, as before, and brings its new icons with it. The Android app follows the server from the update prompt, and the web client comes with the server.",
        "pt-BR":
          "O app para computador segue o servidor pelo aviso de atualização, como antes, e traz os ícones novos com ele. O app Android segue o servidor pelo aviso de atualização, e o cliente web vem com o servidor.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.27.0 puts back the databases from the snapshot, as they were before the update: what happened since is lost, the rooms you formed by dragging and the temperaments your bots picked among it. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.27.0 devolve os bancos de dados do snapshot, como estavam antes da atualização: o que aconteceu depois se perde, e com isso as salas que você formou arrastando e os temperamentos que os seus bots escolheram. Os apps continuam se falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Forming a room by dragging, the flight of the faces and the bots’ personality on an Android phone: checked only by tests.",
            "pt-BR":
              "Formar uma sala arrastando, o voo dos rostos e a personalidade dos bots num celular Android: só conferidos por testes.",
          },
        },
        {
          text: {
            en: "The new icons on a real Windows taskbar, macOS dock, Linux tray, Android launcher or iOS home screen: they were only looked at in pictures made from their files.",
            "pt-BR":
              "Os ícones novos numa barra de tarefas do Windows, no Dock do macOS, na bandeja do Linux, num inicializador do Android ou na tela inicial do iOS de verdade: eles só foram vistos em imagens feitas a partir dos arquivos.",
          },
        },
        {
          text: {
            en: "The corrections on right-click on Windows and macOS: checked on Linux only.",
            "pt-BR":
              "As correções com o botão direito no Windows e no macOS: conferidas só no Linux.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "A site that checked for automation as its page loaded under the bot may still think a bot drives the tab you help in. The page isn’t reloaded for you, since that could lose a step in progress: reload it yourself if the site refuses you.",
            "pt-BR":
              "Um site que procurou automação enquanto a página carregava com o bot pode continuar achando que um bot controla a aba em que você ajuda. A página não é recarregada por você, porque isso poderia perder um passo em andamento: recarregue você mesmo se o site recusar.",
          },
        },
        {
          text: {
            en: "On Android, dragging a pinned bot only forms or joins a room: it doesn’t reorder your pinned bots, which their menu still does.",
            "pt-BR":
              "No Android, arrastar um bot fixado só forma uma sala ou entra numa: não muda a ordem dos seus bots fixados, o que o menu deles continua fazendo.",
          },
        },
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
      ],
    },
  ],
};
