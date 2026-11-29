// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.18.0. docs/operations/releasing.md says how notes are
// written, and docs/operations/release-media.md how their media is made.

const ownBrowser: Feature = {
  title: {
    en: "J3 Browser, a browser of its own",
    "pt-BR": "J3 Browser, um navegador à parte",
  },
  body: [
    {
      en: "Start the desktop app’s browser straight in its own window, without J3 Bots’ window, like any other browser on your computer. The app keeps running while either window is open.",
      "pt-BR":
        "Abra o navegador do app para computador direto na janela dele, sem a janela do J3 Bots, como qualquer outro navegador do seu computador. O app continua rodando enquanto qualquer uma das janelas estiver aberta.",
    },
    {
      en: "On Windows its window has its own place on the taskbar, to pin.",
      "pt-BR": "No Windows a janela dele tem o próprio lugar na barra de tarefas, para fixar.",
    },
  ],
  where: {
    en: "J3 Browser in the Start menu, the dock or the app grid; Window → Open the browser in its own window; or a right click on the globe.",
    "pt-BR":
      "J3 Browser no menu Iniciar, no dock ou na grade de apps; Janela → Abrir o navegador em janela própria; ou um clique direito no globo.",
  },
  pulls: [466],
};

const askAboutPage: Feature = {
  title: {
    en: "Ask a bot about a page",
    "pt-BR": "Pergunte a um bot sobre uma página",
  },
  body: [
    {
      en: "In the desktop app’s browser, right-click a page, a link, an image or what you selected, and choose Ask about this. A small chip with the site’s icon and the page’s title goes into your message where you are typing, instead of a long address.",
      "pt-BR":
        "No navegador do app para computador, clique com o botão direito numa página, num link, numa imagem ou no que você selecionou e escolha Perguntar sobre isto. Um chip pequeno com o ícone do site e o título da página entra na sua mensagem onde você está digitando, em vez de um endereço comprido.",
    },
    {
      en: "The bot is told which tab it came from, so it can look at that tab itself.",
      "pt-BR": "O bot fica sabendo de qual aba ele veio, para poder olhar essa aba ele mesmo.",
    },
  ],
  media: {
    kind: "video",
    file: "page-chip.webm",
    poster: "page-chip.webp",
    width: 1164,
    height: 188,
    alt: {
      en: "A message being written to a bot, with chips that name pages in the middle of the sentence.",
      "pt-BR":
        "Uma mensagem sendo escrita para um bot, com chips que nomeiam páginas no meio da frase.",
    },
  },
  pulls: [468],
};

const noEmptyBookmarks: Feature = {
  title: {
    en: "No empty bookmarks bar",
    "pt-BR": "Sem barra de favoritos vazia",
  },
  body: [
    {
      en: "The browser’s bookmarks bar shows once there is a bookmark, instead of a hint.",
      "pt-BR":
        "A barra de favoritos do navegador aparece quando há um favorito, em vez de uma dica.",
    },
  ],
  pulls: [466],
};

const passedOn: Feature = {
  title: {
    en: "Bots pass your requests on to each other",
    "pt-BR": "Os bots repassam seus pedidos entre si",
  },
  body: [
    {
      en: "Ask Scout to have Wren do something, and Wren takes it as your request instead of asking you again, weighing it as a colleague would. Each bot still judges what it is asked.",
      "pt-BR":
        "Peça ao Scout que a Wren faça algo, e a Wren aceita como pedido seu em vez de perguntar de novo, pesando como um colega faria. Cada bot continua julgando o que pedem a ele.",
    },
  ],
};

const teammateLook: Feature = {
  title: {
    en: "A bot can change a teammate’s look",
    "pt-BR": "Um bot pode mudar o visual de um colega",
  },
  body: [
    {
      en: "Ask any bot to give a teammate another name, title, color or shape, and it does. The teammate’s conversation says who changed its look.",
      "pt-BR":
        "Peça a qualquer bot que dê a um colega outro nome, título, cor ou forma, e ele faz. A conversa do colega diz quem mudou o visual dele.",
    },
  ],
};

const behindTheScenes: Feature = {
  title: {
    en: "Conversations you are not in stay behind the scenes",
    "pt-BR": "Conversas em que você não está ficam nos bastidores",
  },
  body: [
    {
      en: "Conversations between bots, and rooms of bots only, wait under Behind the scenes at the end of your list instead of filling it. They still notify you as before.",
      "pt-BR":
        "Conversas entre bots e salas só de bots ficam em “Nos bastidores”, no fim da sua lista, em vez de enchê-la. Elas continuam avisando você como antes.",
    },
    {
      en: "A room a bot starts with you in it is listed. A room’s menu brings it back to your list.",
      "pt-BR":
        "Uma sala que um bot abre com você nela aparece na lista. O menu da sala a traz de volta para a sua lista.",
    },
  ],
  media: {
    kind: "image",
    file: "behind-the-scenes.webp",
    width: 680,
    height: 480,
    alt: {
      en: "Behind the scenes, with a bot and two rooms, each with Bring back to the list.",
      "pt-BR": "Nos bastidores, com um bot e duas salas, cada um com Trazer para a lista.",
    },
  },
  where: {
    en: "Behind the scenes, at the end of your list.",
    "pt-BR": "Nos bastidores, no fim da sua lista.",
  },
};

const noUrgent: Feature = {
  title: {
    en: "Messages between bots no longer say “Urgent”",
    "pt-BR": "Mensagens entre bots não dizem mais “Urgente”",
  },
  body: [
    {
      en: "Bots mark a message urgent to wake a teammate right away, which says nothing to you, so the label is gone on the web and on Android.",
      "pt-BR":
        "Os bots marcam uma mensagem como urgente para acordar um colega na hora, o que não diz nada a você, então o rótulo sumiu na web e no Android.",
    },
  ],
};

const updatesWait: Feature = {
  title: {
    en: "Updating the desktop app no longer stops you",
    "pt-BR": "Atualizar o app para computador não interrompe mais você",
  },
  body: [
    {
      en: "A new version downloads in the background and waits for you: press Update now or Restart to update when it suits you, or it installs as you quit J3 Bots. The app never restarts by itself.",
      "pt-BR":
        "A versão nova baixa em segundo plano e espera por você: toque em Atualizar agora ou Reiniciar para atualizar quando for melhor, ou ela instala quando você fecha o J3 Bots. O app nunca reinicia sozinho.",
    },
  ],
  where: {
    en: "Its progress is in Settings → About and updates.",
    "pt-BR": "O andamento fica em Configurações → Sobre e atualizações.",
  },
  pulls: [470],
};

const oneChannel: Feature = {
  title: {
    en: "One release channel for the server and its apps",
    "pt-BR": "Um só canal de versões para o servidor e os apps",
  },
  body: [
    {
      en: "Choose Stable or Nightly once, and every app paired with your server follows it. An app that was on another channel moves to the server’s.",
      "pt-BR":
        "Escolha Estável ou Nightly uma vez, e todos os apps pareados com o seu servidor seguem a escolha. Um app que estava em outro canal passa para o do servidor.",
    },
  ],
  where: {
    en: "Settings → About and updates, on the web, the desktop app and Android.",
    "pt-BR": "Configurações → Sobre e atualizações, na web, no app para computador e no Android.",
  },
  pulls: [470],
};

const keyring: Feature = {
  title: {
    en: "A paired Linux app shows itself while the keyring answers",
    "pt-BR": "No Linux, o app pareado aparece enquanto o chaveiro responde",
  },
  body: [
    {
      en: "The window shows J3 Bots starting at once, instead of staying blank, and says when it is waiting for the system’s keyring, where your sign-in is kept.",
      "pt-BR":
        "A janela mostra o J3 Bots iniciando na hora, em vez de ficar em branco, e diz quando está esperando o chaveiro do sistema, onde o seu login fica guardado.",
    },
  ],
  pulls: [470],
};

const accountSetup: Feature = {
  title: {
    en: "Set up an AI account fully",
    "pt-BR": "Configure uma conta de IA por completo",
  },
  body: [
    {
      en: "An AI account can have its own environment variables, to reach a gateway or use an API key, and models added by id that the program runs but doesn’t list, which bots can then pick.",
      "pt-BR":
        "Uma conta de IA pode ter as próprias variáveis de ambiente, para chegar a um gateway ou usar uma chave de API, e modelos adicionados pelo id que o programa roda mas não lista, que os bots passam a poder escolher.",
    },
    {
      en: "A variable’s value stays on your server and is never shown again. On Android you can add models; set variables from the web or the desktop app.",
      "pt-BR":
        "O valor de uma variável fica no seu servidor e nunca mais é mostrado. No Android dá para adicionar modelos; as variáveis, defina pela web ou pelo app para computador.",
    },
  ],
  where: {
    en: "Settings → Providers, under the account’s Advanced.",
    "pt-BR": "Configurações → Provedores, no Avançado da conta.",
  },
  pulls: [471],
};

const accountChecks: Feature = {
  title: {
    en: "Your accounts are checked by themselves",
    "pt-BR": "Suas contas são conferidas sozinhas",
  },
  body: [
    {
      en: "J3 Bots checks your AI accounts every 5 minutes, so a sign-in made elsewhere or a limit that reset shows on its own. The page says when they were last checked, with Check again.",
      "pt-BR":
        "O J3 Bots confere suas contas de IA a cada 5 minutos, então um login feito em outro lugar ou um limite que renovou aparece sozinho. A página diz quando elas foram conferidas, com Conferir de novo.",
    },
    {
      en: "You choose how often, or only when J3 Bots starts, and when a waiting bot’s context is compacted: before the cache expires, when the bot is next woken, or never.",
      "pt-BR":
        "Você escolhe a frequência, ou só quando o J3 Bots inicia, e quando o contexto de um bot em espera é compactado: antes de o cache expirar, quando o bot for acordado de novo, ou nunca.",
    },
  ],
  where: {
    en: "Settings → Providers, under the page’s Advanced.",
    "pt-BR": "Configurações → Provedores, no Avançado da página.",
  },
  pulls: [471],
};

const t3Sharing: Feature = {
  title: {
    en: "Settings → T3 Code opens T3 Code’s Sharing & access",
    "pt-BR": "Configurações → T3 Code abre o Compartilhamento e acesso do T3 Code",
  },
  body: [
    {
      en: "There you revoke the approval you gave J3 Bots, when your T3 Code is on this computer or at an address the device reaches.",
      "pt-BR":
        "Lá você revoga a autorização que deu ao J3 Bots, quando o seu T3 Code está neste computador ou num endereço que o aparelho alcança.",
    },
  ],
  pulls: [471],
};

const topRow: Feature = {
  title: {
    en: "The window’s top row matches what you see",
    "pt-BR": "A faixa de cima da janela combina com o que você vê",
  },
  body: [
    {
      en: "On the first-run screens the row under minimize, maximize and close is the dark stage, not a white band, and the controls take the color of whatever lies under them.",
      "pt-BR":
        "Nas telas da primeira execução, a faixa sob minimizar, maximizar e fechar é o palco escuro, não uma faixa branca, e os controles ganham a cor do que estiver embaixo deles.",
    },
  ],
  pulls: [466],
};

const dotAndStar: Feature = {
  title: {
    en: "The working dot and the primary bot’s star no longer overlap",
    "pt-BR": "O ponto de trabalho e a estrela do bot principal não se sobrepõem mais",
  },
  body: [
    {
      en: "The star keeps the avatar’s lower corner and the status dot takes the other, on the web, the desktop app and Android.",
      "pt-BR":
        "A estrela fica no canto de baixo do avatar e o ponto de status no outro, na web, no app para computador e no Android.",
    },
  ],
  pulls: [466],
};

const cardWaits: Feature = {
  title: {
    en: "A bot’s card waits for the pointer to rest",
    "pt-BR": "O cartão de um bot espera o ponteiro parar",
  },
  body: [
    {
      en: "It opens once the pointer has stayed still on a face or a name, so sweeping across the roster opens nothing. With a card open, a neighbour’s comes sooner.",
      "pt-BR":
        "Ele abre quando o ponteiro fica parado num rosto ou num nome, então passar pela lista não abre nada. Com um cartão aberto, o do vizinho vem mais rápido.",
    },
  ],
  pulls: [466],
};

const androidQuotes: Feature = {
  title: {
    en: "Quotes in your words on the phone too",
    "pt-BR": "Citações no meio do texto no celular também",
  },
  body: [
    {
      en: "On Android, Quote part puts the passage where your cursor was, as a chip that Backspace takes whole; tap it to write your comment. Messages show their quoted passages and the pages they ask about in place, as on the web.",
      "pt-BR":
        "No Android, Citar trecho coloca o trecho onde o cursor estava, como um chip que o Backspace apaga inteiro; toque nele para escrever seu comentário. As mensagens mostram os trechos citados e as páginas perguntadas no lugar, como na web.",
    },
  ],
  pulls: [468],
};

export const v0_18_0: ReleaseNotes = {
  version: "0.18.0",
  summary: {
    en: "The desktop app’s browser opens on its own, a bot takes what you asked a teammate to pass on as your request, conversations you are not in stay behind the scenes, and updates no longer stop you. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O navegador do app para computador abre sozinho, um bot aceita o que você pediu a um colega para repassar como pedido seu, as conversas em que você não está ficam nos bastidores, e as atualizações não interrompem mais você. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "Open the browser on its own, as J3 Browser.",
        "pt-BR": "Abra o navegador sozinho, como J3 Browser.",
      },
      feature: ownBrowser,
    },
    {
      text: {
        en: "Ask a bot about a page, and it lands as a chip where you are typing.",
        "pt-BR":
          "Pergunte a um bot sobre uma página, e ela entra como um chip onde você está digitando.",
      },
      feature: askAboutPage,
    },
    {
      text: {
        en: "Conversations you are not in stay behind the scenes.",
        "pt-BR": "Conversas em que você não está ficam nos bastidores.",
      },
      feature: behindTheScenes,
    },
    {
      text: {
        en: "Updating the desktop app no longer stops you working.",
        "pt-BR": "Atualizar o app para computador não interrompe mais o seu trabalho.",
      },
      feature: updatesWait,
    },
    {
      text: {
        en: "An AI account can have its own environment variables and models.",
        "pt-BR": "Uma conta de IA pode ter as próprias variáveis de ambiente e modelos.",
      },
      feature: accountSetup,
    },
  ],
  areas: [
    {
      title: { en: "The browser", "pt-BR": "O navegador" },
      features: [ownBrowser, askAboutPage, noEmptyBookmarks],
    },
    {
      title: { en: "Bots and conversations", "pt-BR": "Bots e conversas" },
      features: [passedOn, teammateLook, behindTheScenes, noUrgent],
    },
    {
      title: { en: "Updates", "pt-BR": "Atualizações" },
      features: [updatesWait, oneChannel, keyring],
    },
    {
      title: { en: "AI accounts", "pt-BR": "Contas de IA" },
      features: [accountSetup, accountChecks, t3Sharing],
    },
    {
      title: { en: "Around the app", "pt-BR": "Pelo app" },
      features: [topRow, dotAndStar, cardWaits],
    },
    {
      title: { en: "Android", "pt-BR": "Android" },
      features: [androidQuotes],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.17.0 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.17.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps.",
      },
    },
    {
      text: {
        en: "A 0.17.0 app shows a bot’s change to a teammate’s look as a line saying it needs a newer version, keeps the pairs of bots that wrote each other in the list, asks about a page in the draft’s words, and shows none of what is new in Settings → Providers. A 0.18.0 app on a 0.17.0 server shows none of that either, except the link to T3 Code’s Sharing & access.",
        "pt-BR":
          "Um app 0.17.0 mostra a mudança de visual de um colega como uma linha dizendo que precisa de uma versão mais nova, mantém na lista os pares de bots que se escreveram, pergunta sobre uma página com as palavras do rascunho e não mostra nada do que é novo em Configurações → Provedores. Um app 0.18.0 num servidor 0.17.0 também não mostra nada disso, exceto o link para o Compartilhamento e acesso do T3 Code.",
      },
    },
    {
      list: [
        {
          text: {
            en: "The server: from an app, in Settings → About and updates, or `j3-bots update` on its machine. Either copies the databases into a snapshot first, then runs this release’s migrations:",
            "pt-BR":
              "O servidor: por um app, em Configurações → Sobre e atualizações, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes, depois rodam as migrações desta versão:",
          },
          items: [
            {
              en: "0076 moves the rooms of bots only that a bot left in your list behind the scenes. One you showed or hid yourself stays where you put it.",
              "pt-BR":
                "0076 leva para os bastidores as salas só de bots que um bot deixou na sua lista. Uma que você mesmo mostrou ou escondeu fica onde você pôs.",
            },
            {
              en: "0077 lets an AI account keep environment variables and models added by id, none until you add one, how often the accounts are checked, every 5 minutes, and when a waiting bot’s context is compacted, before the cache expires, as before.",
              "pt-BR":
                "0077 deixa uma conta de IA guardar variáveis de ambiente e modelos adicionados pelo id, nenhum até você adicionar, a frequência com que as contas são conferidas, a cada 5 minutos, e quando o contexto de um bot em espera é compactado, antes de o cache expirar, como antes.",
            },
          ],
        },
        {
          text: {
            en: "The desktop app and the Android app update from the prompt every paired app shows. The Android app also updates itself as it opens; the desktop app, from 0.18.0 on, downloads in the background and installs as you quit it. The deb and the Mac build link to this release. On Windows, the installer adds J3 Browser to the Start menu.",
            "pt-BR":
              "O app para computador e o app Android atualizam pelo aviso que todo app pareado mostra. O app Android também se atualiza ao abrir; o app para computador, da 0.18.0 em diante, baixa em segundo plano e instala quando você o fecha. O deb e a versão para Mac levam a esta versão. No Windows, o instalador adiciona o J3 Browser ao menu Iniciar.",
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
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.17.0 puts back the databases from the snapshot, so what changed since the update is lost, and the rooms of bots only that 0076 moved go back to your list. The apps keep talking to it, since 0.17.0 speaks protocol 11 too; against it, the desktop app asks about a page in the draft’s words again, and a draft that already held a page’s chip sends its words without the page.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.17.0 devolve os bancos de dados do snapshot, então o que mudou desde a atualização se perde, e as salas só de bots que a 0076 moveu voltam para a sua lista. Os apps continuam falando com ele, já que a 0.17.0 também fala o protocolo 11; com ele, o app para computador volta a perguntar sobre uma página com as palavras do rascunho, e um rascunho que já tinha o chip de uma página envia as palavras sem a página.",
      },
    },
    {
      text: {
        en: "A desktop app put back to 0.17.0 has no J3 Browser window of its own to start from the system. On Windows, 0.17.0’s installer leaves 0.18.0’s J3 Browser entry in the Start menu, where it opens J3 Bots, and its uninstaller does not remove it: delete it from the Start menu.",
        "pt-BR":
          "Um app para computador de volta à 0.17.0 não tem uma janela própria do J3 Browser para abrir pelo sistema. No Windows, o instalador da 0.17.0 deixa a entrada do J3 Browser da 0.18.0 no menu Iniciar, onde ela abre o J3 Bots, e o desinstalador não a remove: apague-a do menu Iniciar.",
      },
    },
    {
      text: {
        en: "For AI accounts, the variables and models you added since the update are lost, and so are the check interval and the compaction choice. A variable’s value written to the engine’s secret store stays there, unused.",
        "pt-BR":
          "Nas contas de IA, as variáveis e os modelos que você adicionou desde a atualização se perdem, assim como a frequência das conferências e a escolha de compactação. O valor de uma variável gravado no cofre de segredos do motor fica lá, sem uso.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "J3 Browser’s Start menu entry, jump list and taskbar identity on Windows, and the dock’s menu on a Mac; the deb’s J3 Browser action was read in electron-builder’s source, not seen in a desktop’s menu. The window controls were not seen on Windows or macOS.",
            "pt-BR":
              "A entrada do J3 Browser no menu Iniciar, a lista de atalhos e a identidade na barra de tarefas no Windows, e o menu do dock num Mac; a ação do J3 Browser no deb foi lida no código do electron-builder, não vista no menu de um desktop. Os controles da janela não foram vistos no Windows nem no macOS.",
          },
        },
        {
          text: {
            en: "A bot passing on a request to a teammate, one changing a teammate’s look, and one reading the tab a page came from were checked by tests only, not with a real model.",
            "pt-BR":
              "Um bot repassando um pedido a um colega, um mudando o visual de um colega e um lendo a aba de onde uma página veio foram conferidos só por testes, não com um modelo de verdade.",
          },
        },
        {
          text: {
            en: "The Android changes were checked by tests and type checks only, not on a device. The desktop app’s update was not run on Windows.",
            "pt-BR":
              "As mudanças do Android foram conferidas só por testes e checagem de tipos, não num aparelho. A atualização do app para computador não foi rodada no Windows.",
          },
        },
        {
          text: {
            en: "An account’s variables and models, the accounts’ own checks and the compaction choice were never run against a running engine or a real harness. Whether a model added by id runs depends on the harness.",
            "pt-BR":
              "As variáveis e os modelos de uma conta, as conferências das contas e a escolha de compactação nunca rodaram contra um motor em execução nem um harness de verdade. Se um modelo adicionado pelo id roda depende do harness.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "An AppImage carries no desktop entry, so it has no J3 Browser action; start it with `--browser`.",
            "pt-BR":
              "Um AppImage não traz entrada de desktop, então não tem a ação do J3 Browser; abra-o com `--browser`.",
          },
        },
        {
          text: {
            en: "A bot can create a bot, start a room or save the name you want to be called only in a turn you spoke in, so a teammate passing on one of those requests is told to tell you, and you ask that bot yourself.",
            "pt-BR":
              "Um bot só cria um bot, abre uma sala ou guarda o nome pelo qual você quer ser chamado num turno em que você falou, então um colega que repassa um desses pedidos é orientado a avisar você, e você pede a esse bot diretamente.",
          },
        },
        {
          text: {
            en: "An app that is not paired, or is paired with a server older than update channels, keeps the channel it followed last and offers no choice of one.",
            "pt-BR":
              "Um app não pareado, ou pareado com um servidor anterior aos canais de versões, mantém o último canal que seguiu e não oferece escolha.",
          },
        },
        {
          text: {
            en: "No link opens T3 Code’s settings in its desktop app, so where the T3 Code page asks you to make a code there, it names the place instead of linking it.",
            "pt-BR":
              "Nenhum link abre as configurações do T3 Code no app para computador dele, então onde a página do T3 Code pede que você gere um código lá, ela diz o lugar em vez de levar até ele.",
          },
        },
        {
          text: {
            en: "Variables are not set on Android, and an account’s variables don’t move with an export: set them again on the new server.",
            "pt-BR":
              "Variáveis não são definidas no Android, e as variáveis de uma conta não vão junto numa exportação: defina-as de novo no servidor novo.",
          },
        },
        {
          text: {
            en: "A variable with a very short value can blur an account’s status: J3 Bots clears every value out of what the engine says about an account, and a value of a few letters is cleared out of ordinary words too.",
            "pt-BR":
              "Uma variável com valor muito curto pode embaralhar o status de uma conta: o J3 Bots apaga todos os valores do que o motor diz sobre a conta, e um valor de poucas letras é apagado também de palavras comuns.",
          },
        },
        {
          text: {
            en: "A message asks about at most three pages, and only in a bot’s conversation, not in a room.",
            "pt-BR":
              "Uma mensagem pergunta sobre no máximo três páginas, e só na conversa de um bot, não numa sala.",
          },
        },
      ],
    },
  ],
};
