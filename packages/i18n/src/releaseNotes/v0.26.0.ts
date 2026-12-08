// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.26.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

// Tabs and windows.

const tabsTogether: Feature = {
  title: {
    en: "Move tabs and groups around as in Chrome",
    "pt-BR": "Mova abas e grupos como no Chrome",
  },
  body: [
    {
      en: "Ctrl+click or Shift+click selects several tabs, and dragging, closing, pinning, muting or grouping one of them then acts on all of them. A group moves whole when you drag it by its name, and a tab’s menu moves it to any window or group already open.",
      "pt-BR":
        "Ctrl+clique ou Shift+clique seleciona várias abas, e arrastar, fechar, fixar, silenciar ou agrupar uma delas passa a valer para todas. Um grupo se move inteiro quando você o arrasta pelo nome, e o menu de uma aba a leva para qualquer janela ou grupo já aberto.",
    },
    {
      en: "Tabs dragged over another window’s tab strip join it right away, where the pointer holds them, with their pages as they were, and leave again if you drag them out. A window can have a name of its own (Name window… in the browser’s menu), and Ctrl+Shift+D bookmarks all its tabs in a new folder.",
      "pt-BR":
        "Abas arrastadas sobre a fileira de abas de outra janela entram nela na hora, onde o ponteiro as segura, com as páginas como estavam, e saem de novo se você as arrastar para fora. Uma janela pode ter um nome próprio (Nomear janela… no menu do navegador), e Ctrl+Shift+D adiciona todas as abas dela aos favoritos numa pasta nova.",
    },
  ],
  pulls: [616, 620, 643, 606, 603, 611],
};

const savedGroups: Feature = {
  title: {
    en: "Save a tab group and open it again later",
    "pt-BR": "Salve um grupo de abas e abra de novo depois",
  },
  body: [
    {
      en: "Turn on Save group in a group’s editor and the group sits at the start of the bookmarks bar, in its color. Close it, and a click on it opens it again; while it is open, what you change in it is kept. Your server keeps saved groups, so every computer of yours shows the same ones.",
      "pt-BR":
        "Ligue Salvar grupo no editor de um grupo e ele fica no começo da barra de favoritos, na cor dele. Feche, e um clique nele abre de novo; enquanto ele está aberto, o que você muda nele fica guardado. O seu servidor guarda os grupos salvos, então todos os seus computadores mostram os mesmos.",
    },
  ],
  pulls: [622],
};

const closedComeBack: Feature = {
  title: {
    en: "What you closed comes back whole",
    "pt-BR": "O que você fechou volta inteiro",
  },
  body: [
    {
      en: "Ctrl+Shift+T brings back a closed tab in its window, its group and its place, with Back going to the pages before and the page scrolled where it was. A group or a window closed whole comes back whole. The History menu and the tab search (Ctrl+Shift+A) list what was closed recently.",
      "pt-BR":
        "Ctrl+Shift+T traz de volta uma aba fechada na janela, no grupo e no lugar dela, com o Voltar indo para as páginas de antes e a página rolada onde estava. Um grupo ou uma janela fechados inteiros voltam inteiros. O menu Histórico e a busca de abas (Ctrl+Shift+A) listam o que foi fechado recentemente.",
    },
    {
      en: "You choose what the browser opens when it starts: where you left off, a new tab, or pages you pick. A tab whose page crashed now stays where it was and says so, and Reload brings its page back.",
      "pt-BR":
        "Você escolhe o que o navegador abre quando inicia: de onde parou, uma aba nova, ou páginas que você escolhe. Uma aba cuja página travou agora fica onde estava e avisa, e Recarregar traz a página de volta.",
    },
  ],
  where: {
    en: "Settings → Browser → On startup.",
    "pt-BR": "Configurações → Navegador → Ao iniciar.",
  },
  pulls: [586, 600, 624],
};

const quietBrowser: Feature = {
  title: {
    en: "A browser that feels like Chrome, with your bots out of the way",
    "pt-BR": "Um navegador com jeito de Chrome, com os seus bots fora do caminho",
  },
  body: [
    {
      en: "Tabs, menus and buttons now move with Chrome’s timing: menus open at once, nothing bounces, and a loading tab spins around its icon. A bot on a tab is just its face on the tab’s icon, and its pointer a plain arrow that shows its name when your mouse rests on it.",
      "pt-BR":
        "Abas, menus e botões agora se movem no ritmo do Chrome: os menus abrem na hora, nada quica, e uma aba carregando gira em volta do ícone. Um bot numa aba é só o rosto dele no ícone da aba, e o ponteiro dele uma seta simples que mostra o nome quando o seu mouse para em cima.",
    },
    {
      en: "The lines and pills that described what a bot was doing are gone, and so is the bar over the message box on the web and on Android. The browser’s button in the header is still the way in.",
      "pt-BR":
        "As linhas e etiquetas que descreviam o que um bot estava fazendo saíram, e a barra sobre a caixa de mensagem na web e no Android também. O botão do navegador no cabeçalho continua sendo o caminho.",
    },
  ],
  media: {
    kind: "image",
    file: "bot-on-tab.webp",
    width: 964,
    height: 68,
    alt: {
      en: "Two browser tabs, Corner Bakery and City Tickets, each with a small bot face on the corner of its icon, and nothing else about the bots.",
      "pt-BR":
        "Duas abas do navegador, Corner Bakery e City Tickets, cada uma com um rostinho de bot no canto do ícone, e nada mais sobre os bots.",
    },
  },
  pulls: [623, 589, 590, 591],
};

const typingAfterNewTab: Feature = {
  title: {
    en: "What you type right after Ctrl+T goes to the new tab",
    "pt-BR": "O que você digita logo depois do Ctrl+T vai para a aba nova",
  },
  body: [
    {
      en: "Typing an address straight after Ctrl+T, or a click on +, could land in the tab before and send that one away, leaving the new tab blank. The new tab now takes your keys from the first one.",
      "pt-BR":
        "Digitar um endereço logo depois do Ctrl+T, ou de um clique no +, podia cair na aba anterior e mandar aquela para outro lugar, deixando a aba nova em branco. A aba nova agora recebe as suas teclas desde a primeira.",
    },
  ],
  pulls: [636],
};

// Browsing.

const downloads: Feature = {
  title: {
    en: "Downloads as in Chrome",
    "pt-BR": "Downloads como no Chrome",
  },
  body: [
    {
      en: "A download shows its progress around the toolbar’s button, and a small list opens by itself with its size and time left, to pause, resume, cancel or retry. A file that can run as a program, or one fetched over an insecure connection from a secure page, waits for you to keep or discard it.",
      "pt-BR":
        "Um download mostra o progresso em volta do botão na barra de ferramentas, e uma listinha abre sozinha com o tamanho e o tempo restante, para pausar, retomar, cancelar ou tentar de novo. Um arquivo que pode rodar como programa, ou um baixado por uma conexão insegura a partir de uma página segura, espera você manter ou descartar.",
    },
    {
      en: "Ctrl+J opens every download by day, with a search, and a download cut short can resume after a restart. You choose where files go, or have the browser ask each time.",
      "pt-BR":
        "Ctrl+J abre todos os downloads por dia, com busca, e um download interrompido pode continuar depois de reiniciar. Você escolhe para onde os arquivos vão, ou pede para o navegador perguntar a cada vez.",
    },
  ],
  where: {
    en: "Settings → Browser → Downloads.",
    "pt-BR": "Configurações → Navegador → Downloads.",
  },
  pulls: [588, 638],
};

const privateWindows: Feature = {
  title: {
    en: "Private browsing is a window of its own",
    "pt-BR": "A navegação privada é uma janela própria",
  },
  body: [
    {
      en: "Ctrl+Shift+N opens a dark private window, as Chrome’s Incognito. Its tabs share one sign-in that is forgotten, with their history and site data, when the last private window closes. Your bots never see it, and its downloads and open tabs stay in it.",
      "pt-BR":
        "Ctrl+Shift+N abre uma janela privada escura, como a anônima do Chrome. As abas dela compartilham um login que é esquecido, com o histórico e os dados dos sites, quando a última janela privada fecha. Os seus bots nunca a veem, e os downloads e as abas abertas dela ficam nela.",
    },
    {
      en: "Closing the last one while a file is still downloading asks first. Your bookmarks open in it, and a page opened from them leaves no visit in your history.",
      "pt-BR":
        "Fechar a última enquanto um arquivo ainda está baixando pergunta antes. Os seus favoritos abrem nela, e uma página aberta a partir deles não deixa visita no histórico.",
    },
  ],
  media: {
    kind: "image",
    file: "private-window.webp",
    width: 1280,
    height: 1040,
    alt: {
      en: "A dark private window’s new tab, with “Private” beside the menu. It says your bots don’t see private windows, and that closing the last one forgets their history, cookies and site data.",
      "pt-BR":
        "A aba nova de uma janela privada escura, com “Private” (em português, “Privada”) ao lado do menu. Ela diz que os seus bots não veem janelas privadas, e que fechar a última esquece o histórico, os cookies e os dados dos sites delas.",
    },
  },
  pulls: [618, 633, 635],
};

const protectedVideo: Feature = {
  title: {
    en: "Protected video plays in the browser",
    "pt-BR": "Vídeo protegido toca no navegador",
  },
  body: [
    {
      en: "The desktop app now runs on castlabs’ Electron, which carries Widevine, the protection streaming services put on films, series and music. On Linux it plays. On Windows and macOS, services that require a signature this version doesn’t have yet still refuse; Limits below says more.",
      "pt-BR":
        "O app para computador agora roda no Electron da castlabs, que traz o Widevine, a proteção que os serviços de streaming colocam em filmes, séries e músicas. No Linux ele toca. No Windows e no macOS, os serviços que exigem uma assinatura que esta versão ainda não tem continuam recusando; os Limites, mais abaixo, contam mais.",
    },
    {
      en: "When a page’s protected video can’t play here but would in Chrome, a crossed-out video icon shows in the address bar, and Open in Chrome takes the page there, or to Edge or your default browser.",
      "pt-BR":
        "Quando o vídeo protegido de uma página não toca aqui mas tocaria no Chrome, um ícone de vídeo riscado aparece na barra de endereço, e Abrir no Chrome leva a página para lá, ou para o Edge ou o seu navegador padrão.",
    },
  ],
  media: {
    kind: "image",
    file: "protected-video.webp",
    width: 1440,
    height: 292,
    alt: {
      en: "The top of a browser window on a films site. A crossed-out video icon in the address bar has opened a small bubble: “Protected video can’t play here on this computer.”, with an Open in Chrome button.",
      "pt-BR":
        "O alto de uma janela do navegador num site de filmes. Um ícone de vídeo riscado na barra de endereço abriu um balãozinho: “Protected video can’t play here on this computer.” (em português, “Não é possível reproduzir vídeo protegido aqui neste computador.”), com um botão Abrir no Chrome.",
    },
  },
  where: {
    en: "Settings → Browser says why when protected video couldn’t be set up.",
    "pt-BR":
      "Configurações → Navegador diz o motivo quando o vídeo protegido não pôde ser preparado.",
  },
  pulls: [627, 641, 642],
};

const addressBar: Feature = {
  title: {
    en: "An address bar like Chrome’s",
    "pt-BR": "Uma barra de endereço como a do Chrome",
  },
  body: [
    {
      en: "Pick the search engine, from Google, Bing, DuckDuckGo, Brave, Ecosia, Yahoo or Startpage, or add your own, and search any of them by typing its shortcut and Tab. Suggestions now include your bookmarks and the engine’s own searches, ranked as Chrome ranks them, and a sum typed shows its answer.",
      "pt-BR":
        "Escolha o mecanismo de pesquisa, entre Google, Bing, DuckDuckGo, Brave, Ecosia, Yahoo ou Startpage, ou adicione o seu, e pesquise em qualquer um digitando o atalho dele e Tab. As sugestões agora incluem os seus favoritos e as pesquisas do próprio mecanismo, na ordem do Chrome, e uma conta digitada mostra o resultado.",
    },
    {
      en: "Its right-click menu has Paste and go and Always show full URLs, Shift+Enter opens in a new window, and Shift+Delete removes a visited page from your history. A link’s address shows at the foot of the page while you point at it.",
      "pt-BR":
        "O menu do botão direito dela tem Colar e acessar e Sempre mostrar URLs completos, Shift+Enter abre numa janela nova, e Shift+Delete tira uma página visitada do seu histórico. O endereço de um link aparece no pé da página enquanto você aponta para ele.",
    },
  ],
  where: {
    en: "Settings → Browser: the search engine, and Autocomplete searches and URLs to stop asking the engine as you type.",
    "pt-BR":
      "Configurações → Navegador: o mecanismo de pesquisa, e Preenchimento automático de pesquisas e URLs para parar de consultar o mecanismo enquanto você digita.",
  },
  pulls: [599, 608, 609, 596],
};

const readingList: Feature = {
  title: {
    en: "A reading list, and reader mode in a side panel",
    "pt-BR": "Uma lista de leitura, e o modo leitura num painel lateral",
  },
  body: [
    {
      en: "Add a page to your reading list from the browser’s menu, and find it in a panel beside the page, unread first. Your server keeps the list, and no bot reads it.",
      "pt-BR":
        "Adicione uma página à lista de leitura pelo menu do navegador, e encontre ela num painel ao lado da página, as não lidas primeiro. O seu servidor guarda a lista, e nenhum bot a lê.",
    },
    {
      en: "Reader mode’s controls open in the same panel: the type, its size, spacing and colors, including sepia, and Read aloud, which marks each sentence as it reads.",
      "pt-BR":
        "Os controles do modo leitura abrem no mesmo painel: a fonte, o tamanho, o espaçamento e as cores, sépia incluída, e Ler em voz alta, que marca cada frase enquanto lê.",
    },
  ],
  pulls: [617, 621],
};

const overThePage: Feature = {
  title: {
    en: "Find, zoom and site questions float over the page",
    "pt-BR": "Buscar, zoom e perguntas dos sites flutuam sobre a página",
  },
  body: [
    {
      en: "The find box, the zoom bubble and a site’s request for the camera or your location now float over the live page instead of pushing it down. F3 and Ctrl+G step through matches, and full screen says how to leave it.",
      "pt-BR":
        "A caixa de busca, o balão de zoom e o pedido de um site pela câmera ou pela sua localização agora flutuam sobre a página viva em vez de empurrá-la para baixo. F3 e Ctrl+G passam pelos resultados, e a tela cheia diz como sair dela.",
    },
  ],
  pulls: [601],
};

const movingAround: Feature = {
  title: {
    en: "Chrome’s ways of moving around",
    "pt-BR": "Os jeitos do Chrome de se movimentar",
  },
  body: [
    {
      en: "A mouse’s back and forward buttons and a two-finger swipe go back and forward, and a right-click on Back lists the pages behind. An optional Home button, F6 between the address, the bookmarks bar and the page, caret browsing on F7, and Ctrl+F4 work as in Chrome.",
      "pt-BR":
        "Os botões de voltar e avançar do mouse e um deslize com dois dedos voltam e avançam, e um clique com o botão direito em Voltar lista as páginas de trás. Um botão Página inicial opcional, F6 entre o endereço, a barra de favoritos e a página, a navegação por cursor no F7, e Ctrl+F4 funcionam como no Chrome.",
    },
  ],
  pulls: [594, 595, 597],
};

const pageMenuAndShare: Feature = {
  title: {
    en: "More in a page’s menus: share, QR code, print preview",
    "pt-BR": "Mais nos menus da página: compartilhar, QR code, visualização de impressão",
  },
  body: [
    {
      en: "The right-click menu gains Chrome’s rows for links, images, video and selections, such as Search image with Google and Copy link to highlight. Save and share, in the browser’s menu, copies the page’s link or makes a QR code of it.",
      "pt-BR":
        "O menu do botão direito ganha as linhas do Chrome para links, imagens, vídeo e seleções, como Pesquisar imagem com o Google e Copiar link para o destaque. Salvar e compartilhar, no menu do navegador, copia o link da página ou faz um QR code dele.",
    },
    {
      en: "Ctrl+P opens a print preview with Chrome’s choices of pages, layout, margins and scale. Ctrl+Shift+S takes a screenshot you can crop and draw on before you copy or save it.",
      "pt-BR":
        "Ctrl+P abre uma visualização de impressão com as escolhas do Chrome de páginas, layout, margens e escala. Ctrl+Shift+S tira uma captura de tela que você pode recortar e desenhar antes de copiar ou salvar.",
    },
  ],
  pulls: [583, 584, 610, 613],
};

const siteApps: Feature = {
  title: {
    en: "Install a site as an app",
    "pt-BR": "Instale um site como app",
  },
  body: [
    {
      en: "A site that can be installed, such as a mail or chat app, shows an install icon in the address bar, also under Save and share. It then opens in a window of its own, without tabs, and on Linux and Windows it gets a shortcut among your computer’s apps. The Apps page in the browser’s menu lists them.",
      "pt-BR":
        "Um site que pode ser instalado, como um app de e-mail ou de chat, mostra um ícone de instalar na barra de endereço, também em Salvar e compartilhar. Aí ele abre numa janela própria, sem abas, e no Linux e no Windows ganha um atalho entre os apps do seu computador. A página Apps, no menu do navegador, lista todos.",
    },
  ],
  pulls: [626],
};

const forTheCurious: Feature = {
  title: {
    en: "Developer tools beside the page, and a task manager",
    "pt-BR": "Ferramentas de desenvolvedor ao lado da página, e um gerenciador de tarefas",
  },
  body: [
    {
      en: "Developer tools now dock beside the page, on the side you pick, as in Chrome. Shift+Esc opens a task manager that shows what each tab costs and ends one that hangs, and the audio and video list shows what plays, with its artwork and a bar to move through it.",
      "pt-BR":
        "As ferramentas de desenvolvedor agora ficam encaixadas ao lado da página, no lado que você escolher, como no Chrome. Shift+Esc abre um gerenciador de tarefas que mostra quanto cada aba gasta e encerra uma que travou, e a lista de áudio e vídeo mostra o que está tocando, com a capa e uma barra para avançar ou voltar.",
    },
  ],
  pulls: [585, 587, 592],
};

// Signing in and safety.

const passwordCheckup: Feature = {
  title: {
    en: "Password Checkup",
    "pt-BR": "Verificação de senhas",
  },
  body: [
    {
      en: "Settings → Secrets now finds the saved passwords that were found in a data breach, are used on more than one site, or are easy to guess, as Chrome’s Password Checkup does. Each one opens its login to change it.",
      "pt-BR":
        "Configurações → Segredos agora encontra as senhas salvas que apareceram num vazamento de dados, são usadas em mais de um site ou são fáceis de adivinhar, como a Verificação de senhas do Chrome. Cada uma abre o login dela para você trocar.",
    },
    {
      en: "When you sign in to a site with a leaked password, the browser tells you and offers to open the site’s page to change it. To check, your server sends Have I Been Pwned only the first 5 characters of each password’s hash, and a switch turns that off.",
      "pt-BR":
        "Quando você entra num site com uma senha vazada, o navegador avisa e oferece abrir a página do site para trocá-la. Para verificar, o seu servidor manda para o Have I Been Pwned só os 5 primeiros caracteres do hash de cada senha, e uma chave desliga isso.",
    },
  ],
  media: {
    kind: "image",
    file: "password-checkup.webp",
    width: 840,
    height: 1040,
    alt: {
      en: "Password Checkup, last checked at 2:40 PM, with Check again. One login is under Compromised passwords; none is reused or weak. At the foot, the switch “Warn you if passwords are exposed in a data breach”, on.",
      "pt-BR":
        "A Verificação de senhas (em inglês, Password Checkup), conferida pela última vez às 14h40, com Verificar de novo. Um login aparece em Senhas comprometidas; nenhum é reutilizado ou fraco. No pé, a chave “Avisar se senhas forem expostas em um vazamento de dados”, ligada.",
    },
  },
  where: {
    en: "Settings → Secrets → Password Checkup, and its switch at the foot.",
    "pt-BR": "Configurações → Segredos → Verificação de senhas, e a chave no pé dela.",
  },
  pulls: [628, 634],
};

const loginsUnderTheField: Feature = {
  title: {
    en: "Saved logins and strong passwords under the field",
    "pt-BR": "Logins salvos e senhas fortes embaixo do campo",
  },
  body: [
    {
      en: "A click in a sign-in field lists your saved logins for the site right under it. On a sign-up, Use a strong password fills in a new one, and the browser then offers to save it.",
      "pt-BR":
        "Um clique num campo de login lista os seus logins salvos para o site logo embaixo dele. Num cadastro, Usar uma senha forte preenche uma senha nova, e depois o navegador oferece salvá-la.",
    },
  ],
  pulls: [614, 615],
};

const signInAndCertificates: Feature = {
  title: {
    en: "Routers, intranets and other sites that sign in their own way",
    "pt-BR": "Roteadores, intranets e outros sites que pedem login do jeito deles",
  },
  body: [
    {
      en: "A router’s or printer’s page that asks for a user name and password now gets Chrome’s sign-in, with your saved logins. A site that asks for a certificate lets you pick it, and past a certificate error you can go on under Advanced, never on a tab a bot uses.",
      "pt-BR":
        "A página de um roteador ou impressora que pede usuário e senha agora ganha o login do Chrome, com os seus logins salvos. Um site que pede um certificado deixa você escolher, e diante de um erro de certificado você pode seguir em Avançado, nunca numa aba que um bot usa.",
    },
    {
      en: "Names are looked up over an encrypted connection (secure DNS), as in Chrome. A link for another app, such as Zoom, asks before it opens it, and sites can ask to manage windows across your screens.",
      "pt-BR":
        "Os nomes dos sites são consultados por uma conexão criptografada (DNS seguro), como no Chrome. Um link para outro app, como o Zoom, pergunta antes de abri-lo, e os sites podem pedir para organizar janelas entre as suas telas.",
    },
  ],
  where: {
    en: "Settings → Browser → Security → Use secure DNS.",
    "pt-BR": "Configurações → Navegador → Segurança → Usar DNS seguro.",
  },
  pulls: [607, 602, 604, 605, 598, 612],
};

// Extensions.

const extensions: Feature = {
  title: {
    en: "Extensions do more, and you choose where they run",
    "pt-BR": "As extensões fazem mais, e você escolhe onde elas rodam",
  },
  body: [
    {
      en: "Extensions now run on J3 Bots’ own extension support, and can open a side panel, work with tab groups, and use your bookmarks, history and downloads, as in Chrome. Their keyboard shortcuts work, and you can change them or make them work outside the browser. An extension that fails shows Errors on its card.",
      "pt-BR":
        "As extensões agora rodam no suporte a extensões do próprio J3 Bots, e podem abrir um painel lateral, mexer em grupos de abas e usar os seus favoritos, histórico e downloads, como no Chrome. Os atalhos de teclado delas funcionam, e você pode mudá-los ou fazê-los funcionar fora do navegador. Uma extensão que falha mostra Erros no cartão dela.",
    },
    {
      en: "Each extension’s details have Site access: on all sites or on the sites you name. Site permissions keeps a list of sites no extension may run on, and the extensions menu says which ones can read the page in front.",
      "pt-BR":
        "Os detalhes de cada extensão têm Acesso aos sites: em todos os sites ou nos sites que você indicar. Permissões de sites guarda uma lista de sites em que nenhuma extensão pode rodar, e o menu de extensões diz quais podem ler a página da frente.",
    },
  ],
  where: {
    en: "The extensions page: Details → Site access, Keyboard shortcuts and Site permissions.",
    "pt-BR":
      "A página de extensões: Detalhes → Acesso aos sites, Atalhos de teclado e Permissões de sites.",
  },
  pulls: [629, 625, 630, 631, 632, 644],
};

// J3 Link.

const linkBookmarksHistory: Feature = {
  title: {
    en: "J3 Link keeps your Chrome’s bookmarks and history in step",
    "pt-BR": "O J3 Link mantém os favoritos e o histórico do seu Chrome em sincronia",
  },
  body: [
    {
      en: "Turn on bookmarks and your Chrome, Edge or Brave and J3 Bots share the same bookmarks bar and other bookmarks, changed on either side. Turn on history and the pages you visit there show in J3 Browser’s history and address bar on that computer, from the last 90 days.",
      "pt-BR":
        "Ligue os favoritos e o seu Chrome, Edge ou Brave e o J3 Bots passam a ter a mesma barra de favoritos e os mesmos outros favoritos, alterados de qualquer lado. Ligue o histórico e as páginas que você visita lá aparecem no histórico e na barra de endereço do J3 Browser naquele computador, dos últimos 90 dias.",
    },
    {
      en: "Give each browser profile a name in J3 Link, and J3 Bots tells them apart, as “Chrome · Work”.",
      "pt-BR":
        "Dê um nome a cada perfil do navegador no J3 Link, e o J3 Bots distingue cada um, como “Chrome · Trabalho”.",
    },
  ],
  where: {
    en: "In J3 Link’s window in your browser, or Settings → Browser.",
    "pt-BR": "Na janela do J3 Link no seu navegador, ou em Configurações → Navegador.",
  },
  pulls: [593],
};

export const v0_26_0: ReleaseNotes = {
  version: "0.26.0",
  summary: {
    en: "J3 Browser now works the way Chrome does: tabs and groups you move and save, downloads with warnings, private windows, protected video, Password Checkup, and extensions you control site by site. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O J3 Browser agora funciona do jeito do Chrome: abas e grupos que você move e salva, downloads com avisos, janelas privadas, vídeo protegido, Verificação de senhas, e extensões que você controla site a site. Ela fixa o T3 Code 0.1.13.",
  },
  hero: {
    kind: "image",
    file: "downloads.webp",
    width: 1280,
    height: 1040,
    alt: {
      en: "J3 Browser on a bakery’s orders page, a saved group, “Lisbon trip”, at the start of the bookmarks bar. The downloads list is open under its button: a finished PDF, a menu still downloading with its time left, and a setup program waiting for Keep or Discard.",
      "pt-BR":
        "O J3 Browser na página de pedidos de uma padaria, com um grupo salvo, “Lisbon trip”, no começo da barra de favoritos. A lista de downloads está aberta embaixo do botão: um PDF já baixado, um cardápio ainda baixando com o tempo restante, e um instalador esperando Manter ou Descartar.",
    },
  },
  highlights: [
    {
      text: {
        en: "Tabs work as in Chrome: select several, drag them between windows, save a group to the bookmarks bar, and bring back what you closed.",
        "pt-BR":
          "As abas funcionam como no Chrome: selecione várias, arraste entre janelas, salve um grupo na barra de favoritos e traga de volta o que fechou.",
      },
      feature: tabsTogether,
    },
    {
      text: {
        en: "Downloads show their progress, warn before risky files and have a page of their own.",
        "pt-BR":
          "Os downloads mostram o progresso, avisam antes de arquivos arriscados e têm uma página própria.",
      },
      feature: downloads,
    },
    {
      text: {
        en: "Password Checkup finds saved passwords that leaked, are reused or are weak.",
        "pt-BR":
          "A Verificação de senhas encontra senhas salvas que vazaram, são reutilizadas ou são fracas.",
      },
      feature: passwordCheckup,
    },
    {
      text: {
        en: "Private browsing is a dark window of its own, which your bots never see.",
        "pt-BR": "A navegação privada é uma janela escura própria, que os seus bots nunca veem.",
      },
      feature: privateWindows,
    },
    {
      text: {
        en: "Protected video plays in the browser on Linux, and where it can’t, one click opens the page in Chrome.",
        "pt-BR":
          "Vídeo protegido toca no navegador no Linux, e onde não dá, um clique abre a página no Chrome.",
      },
      feature: protectedVideo,
    },
  ],
  areas: [
    {
      title: { en: "Tabs and windows", "pt-BR": "Abas e janelas" },
      features: [tabsTogether, savedGroups, closedComeBack, quietBrowser, typingAfterNewTab],
    },
    {
      title: { en: "Browsing", "pt-BR": "Navegação" },
      features: [
        downloads,
        privateWindows,
        protectedVideo,
        addressBar,
        readingList,
        overThePage,
        movingAround,
        pageMenuAndShare,
        siteApps,
        forTheCurious,
      ],
    },
    {
      title: { en: "Passwords and safety", "pt-BR": "Senhas e segurança" },
      features: [passwordCheckup, loginsUnderTheField, signInAndCertificates],
    },
    {
      title: { en: "Extensions", "pt-BR": "Extensões" },
      features: [extensions],
    },
    {
      title: { en: "J3 Link", "pt-BR": "J3 Link" },
      features: [linkBookmarksHistory],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.25.0 do, so an app and a server on any of them keep talking in either order. An app of 0.26.0 against an older server offers no saved groups, reading list or Password Checkup, and keeps no bookmarks in step with Chrome, until the server is updated. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.25.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Um app 0.26.0 com um servidor mais antigo não oferece grupos salvos, lista de leitura nem Verificação de senhas, e não mantém favoritos em sincronia com o Chrome, até o servidor ser atualizado. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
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
            en: "A reading list, empty to begin with.",
            "pt-BR": "Uma lista de leitura, vazia no começo.",
          },
        },
        {
          text: {
            en: "For each browser linked with J3 Link, the bookmarks both sides last agreed on, so a change on either side crosses to the other.",
            "pt-BR":
              "Para cada navegador ligado com o J3 Link, os favoritos com que os dois lados concordaram por último, para que uma mudança de um lado passe para o outro.",
          },
        },
        {
          text: {
            en: "Saved tab groups, none to begin with.",
            "pt-BR": "Grupos de abas salvos, nenhum no começo.",
          },
        },
        {
          text: {
            en: "The switch for checking passwords against data breaches, on.",
            "pt-BR": "A chave da verificação de senhas em vazamentos de dados, ligada.",
          },
        },
        {
          text: {
            en: "In the secrets, for each saved login, whether its password was found in a breach and when it was checked. No password or hash is kept there.",
            "pt-BR":
              "Nos segredos, para cada login salvo, se a senha dele apareceu num vazamento e quando foi verificada. Nenhuma senha ou hash fica guardado ali.",
          },
        },
      ],
    },
    {
      text: {
        en: "The desktop app moves to castlabs’ Electron, Electron with Widevine, and follows the server from the update prompt as before. The first time it starts, it fetches Widevine from Google in the background. The Android app follows the server from the update prompt, and the web client comes with the server.",
        "pt-BR":
          "O app para computador passa para o Electron da castlabs, o Electron com Widevine, e segue o servidor pelo aviso de atualização, como antes. Na primeira vez que inicia, ele baixa o Widevine do Google em segundo plano. O app Android segue o servidor pelo aviso de atualização, e o cliente web vem com o servidor.",
      },
    },
    {
      text: {
        en: "J3 Link 1.1 asks your browser for access to bookmarks and history. When Settings → Browser says a browser runs an older J3 Link, open its folder from there and click Reload on J3 Link in that browser’s extensions page; if the browser asks you to accept the new access, accept it.",
        "pt-BR":
          "O J3 Link 1.1 pede ao seu navegador acesso aos favoritos e ao histórico. Quando Configurações → Navegador disser que um navegador roda um J3 Link mais antigo, abra a pasta dele por lá e clique em Recarregar no J3 Link, na página de extensões daquele navegador; se o navegador pedir para aceitar o acesso novo, aceite.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.25.0 puts back the databases from the snapshot, so the server forgets your reading list and saved groups, and Chrome’s bookmarks stop being kept in step; updating again starts them anew. 0.25.0 can’t read the secrets 0.26.0 kept: until you update again, your bots can’t sign in with saved logins, and connectors that use a secret wait. The apps keep talking to the older server.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.25.0 devolve os bancos de dados do snapshot, então o servidor esquece a sua lista de leitura e os grupos salvos, e os favoritos do Chrome deixam de ser sincronizados; atualizar de novo começa tudo isso do zero. A 0.25.0 não consegue ler os segredos que a 0.26.0 guardou: até você atualizar de novo, os seus bots não conseguem entrar com logins salvos, e os conectores que usam um segredo esperam. Os apps continuam se falando com o servidor mais antigo.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Most of the browser’s new features were tried on Linux; on Windows and macOS they were checked only by tests.",
            "pt-BR":
              "A maior parte das novidades do navegador foi testada no Linux; no Windows e no macOS, só conferida por testes.",
          },
        },
        {
          text: {
            en: "Protected video from real streaming services on Windows and macOS, and the production signature those need.",
            "pt-BR":
              "Vídeo protegido de serviços de streaming de verdade no Windows e no macOS, e a assinatura de produção de que eles precisam.",
          },
        },
        {
          text: {
            en: "J3 Link’s bookmarks and history with a real Chrome.",
            "pt-BR": "Os favoritos e o histórico do J3 Link com um Chrome de verdade.",
          },
        },
        {
          text: {
            en: "An installed site’s shortcut in Windows’ Start menu, and extensions’ shortcuts that work outside the browser on Wayland, where the system may refuse them.",
            "pt-BR":
              "O atalho de um site instalado no menu Iniciar do Windows, e os atalhos de extensões que funcionam fora do navegador no Wayland, onde o sistema pode recusá-los.",
          },
        },
        {
          text: {
            en: "Printing to a real printer, resuming a download after a real restart, and swipes and a mouse’s back and forward buttons by hand.",
            "pt-BR":
              "Imprimir numa impressora de verdade, retomar um download depois de reiniciar de verdade, e deslizes e os botões de voltar e avançar do mouse na mão.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "The Windows and macOS apps aren’t signed for Widevine’s Verified Media Path yet, so streaming services that require it refuse their video there, and the browser offers to open the page in Chrome. Linux needs no such signature. Bots on the server’s own browser can’t play protected video.",
            "pt-BR":
              "Os apps para Windows e macOS ainda não têm a assinatura do Verified Media Path do Widevine, então os serviços de streaming que a exigem recusam o vídeo deles ali, e o navegador oferece abrir a página no Chrome. O Linux não precisa dessa assinatura. Os bots no navegador do próprio servidor não conseguem tocar vídeo protegido.",
          },
        },
        {
          text: {
            en: "The browser runs on castlabs’ Electron 44.11.6. Electron 44.12.1 brought further Chromium security fixes, which come in an update once castlabs builds them.",
            "pt-BR":
              "O navegador roda no Electron 44.11.6 da castlabs. O Electron 44.12.1 trouxe mais correções de segurança do Chromium, que chegam numa atualização assim que a castlabs as publicar.",
          },
        },
        {
          text: {
            en: "Extensions’ site access has no “On click”, which the browser can’t give. A blocked site isn’t fully out of reach of an extension that asks for every site: scripts it adds while it runs can still reach it. An extension loaded from a folder without a `key` in its manifest keeps the access it asks for. Extensions don’t run in private windows.",
            "pt-BR":
              "O acesso aos sites das extensões não tem “Ao clicar”, que o navegador não consegue dar. Um site bloqueado não fica totalmente fora do alcance de uma extensão que pede todos os sites: scripts que ela adiciona enquanto roda ainda podem chegar nele. Uma extensão carregada de uma pasta sem `key` no manifesto fica com o acesso que pede. As extensões não rodam em janelas privadas.",
          },
        },
        {
          text: {
            en: "An installed site gets no shortcut on macOS: open it from the Apps page or the Dock’s menu while J3 Bots runs.",
            "pt-BR":
              "Um site instalado não ganha atalho no macOS: abra pela página Apps ou pelo menu do Dock enquanto o J3 Bots está aberto.",
          },
        },
        {
          text: {
            en: "On Wayland and in full screen, tabs dragged over another window don’t join its strip until you let go.",
            "pt-BR":
              "No Wayland e em tela cheia, abas arrastadas sobre outra janela só entram na fileira dela quando você solta.",
          },
        },
        {
          text: {
            en: "J3 Link brings history only from your browser to J3 Bots, and keeps one profile’s bookmarks in step per computer. Each linked browser now runs a copy of the app in the background, about 120 MB of memory.",
            "pt-BR":
              "O J3 Link traz o histórico só do seu navegador para o J3 Bots, e sincroniza os favoritos de um perfil por computador. Cada navegador ligado agora roda uma cópia do app em segundo plano, uns 120 MB de memória.",
          },
        },
        {
          text: {
            en: "The browser has no profiles, Guest window or Cast. A site’s own print button opens the system’s dialog, not the preview. Signing out of one site keeps a login it asked for over HTTP until you sign out of everything or quit.",
            "pt-BR":
              "O navegador não tem perfis, janela de convidado nem Transmitir. O botão de imprimir do próprio site abre a janela do sistema, não a visualização. Sair de um site mantém um login que ele pediu por HTTP até você sair de tudo ou fechar o app.",
          },
        },
      ],
    },
  ],
};
