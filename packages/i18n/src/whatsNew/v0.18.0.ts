// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WhatsNewRelease } from "./types.ts";

// What 0.18.0 lets people do. docs/operations/releasing.md says how an entry
// is written.

export const v0_18_0: WhatsNewRelease = {
  version: "0.18.0",
  entries: [
    {
      title: {
        en: "J3 Browser, a browser of its own",
        "pt-BR": "J3 Browser, um navegador à parte",
      },
      body: {
        en: "Start the browser straight in its own window, without J3 Bots’ window, like any other browser on your computer. On Windows it gets its own place on the taskbar to pin.",
        "pt-BR":
          "Abra o navegador direto na janela dele, sem a janela do J3 Bots, como qualquer outro navegador do seu computador. No Windows ele tem o próprio lugar na barra de tarefas, para fixar.",
      },
      where: {
        en: "J3 Browser in your Start menu or app menu, Window → Open the browser in its own window, or a right click on the globe.",
        "pt-BR":
          "J3 Browser no menu Iniciar ou no menu de apps, Janela → Abrir o navegador em janela própria, ou um clique direito no globo.",
      },
    },
    {
      title: {
        en: "Ask a bot about a page",
        "pt-BR": "Pergunte a um bot sobre uma página",
      },
      body: {
        en: "Right-click a page, a link, an image or what you selected, and choose Ask about this: a neat chip goes into your message where you’re typing, and the bot knows exactly which tab it came from.",
        "pt-BR":
          "Clique com o botão direito numa página, num link, numa imagem ou no que você selecionou e escolha Perguntar sobre isto: um chip entra na sua mensagem onde você está digitando, e o bot sabe exatamente de qual aba ele veio.",
      },
    },
    {
      title: {
        en: "Quotes in your words on the phone too",
        "pt-BR": "Citações no meio do texto no celular também",
      },
      body: {
        en: "On Android, a quoted passage now goes into your message where you’re typing, as it does on the computer.",
        "pt-BR":
          "No Android, um trecho citado agora entra na sua mensagem onde você está digitando, como no computador.",
      },
    },
    {
      title: {
        en: "Bots pass your requests on to each other",
        "pt-BR": "Os bots repassam seus pedidos entre si",
      },
      body: {
        en: "Ask one bot to have another do something, and the other takes it as your request. A bot can also change a teammate’s name, title and look.",
        "pt-BR":
          "Peça a um bot que outro faça algo, e o outro aceita como pedido seu. Um bot também pode mudar o nome, o título e o visual de um colega.",
      },
    },
    {
      title: {
        en: "A tidier list of conversations",
        "pt-BR": "Uma lista de conversas mais limpa",
      },
      body: {
        en: "Conversations between bots, and rooms you’re not in, wait behind the scenes instead of filling your list. They still notify you, and messages between bots no longer say “Urgent”.",
        "pt-BR":
          "Conversas entre bots e salas em que você não está ficam nos bastidores em vez de encher a sua lista. Elas continuam avisando você, e as mensagens entre bots não dizem mais “Urgente”.",
      },
      where: {
        en: "Behind the scenes, at the end of your list.",
        "pt-BR": "Nos bastidores, no fim da sua lista.",
      },
    },
    {
      title: {
        en: "Updates that don’t stop you",
        "pt-BR": "Atualizações que não atrapalham",
      },
      body: {
        en: "The desktop app downloads a new version in the background and installs it when you restart or quit, never on its own. One release channel now covers your server and all its apps.",
        "pt-BR":
          "O app para computador baixa a versão nova em segundo plano e instala quando você reinicia ou fecha, nunca sozinho. Um só canal de versões vale agora para o seu servidor e todos os apps dele.",
      },
      where: {
        en: "Settings → About and updates.",
        "pt-BR": "Configurações → Sobre e atualizações.",
      },
    },
    {
      title: {
        en: "Set up your AI accounts fully",
        "pt-BR": "Configure suas contas de IA por completo",
      },
      body: {
        en: "Each AI account can have its own settings and extra models, and J3 Bots checks your accounts by itself, so a sign-in or a reset limit shows on its own.",
        "pt-BR":
          "Cada conta de IA pode ter suas próprias configurações e modelos extras, e o J3 Bots confere suas contas sozinho, então um login ou um limite renovado aparece por conta própria.",
      },
      where: {
        en: "Settings → Providers, under Advanced.",
        "pt-BR": "Configurações → Provedores, em Avançado.",
      },
    },
  ],
};
