// SPDX-License-Identifier: AGPL-3.0-or-later
import type { WhatsNewRelease } from "./types.ts";

// What 0.17.0 lets people do. docs/operations/releasing.md says how an entry
// is written.

export const v0_17_0: WhatsNewRelease = {
  version: "0.17.0",
  entries: [
    {
      title: {
        en: "See at a glance what your bots did",
        "pt-BR": "Veja de relance o que seus bots fizeram",
      },
      body: {
        en: "When a bot uses the same tool several times in a row, it shows as one line, such as “Used the browser 7 times”, and opening the line lists every step. While a bot is on a tab, a bar above where you write says so, with See to open that tab.",
        "pt-BR":
          "Quando um bot usa a mesma ferramenta várias vezes seguidas, isso vira uma linha só, como “Usou o navegador 7 vezes”, e abrir a linha mostra cada passo. Enquanto um bot está numa aba, uma barra acima de onde você escreve avisa, com Ver para abrir essa aba.",
      },
      where: {
        en: "The bar’s × hides it for good. Settings → Browser brings it back.",
        "pt-BR": "O × da barra a esconde de vez. Configurações → Navegador a traz de volta.",
      },
    },
    {
      title: {
        en: "Quote right where you’re writing",
        "pt-BR": "Cite bem onde você está escrevendo",
      },
      body: {
        en: "A passage you quote goes into your message at the spot you’re typing, so you can answer each part in turn. On the phone, quotes still sit above your text.",
        "pt-BR":
          "Um trecho que você cita entra na sua mensagem no ponto em que você está digitando, para responder cada parte por vez. No celular, as citações continuam acima do texto.",
      },
    },
    {
      title: {
        en: "A bot’s card opens at its face",
        "pt-BR": "O cartão do bot abre no rosto dele",
      },
      body: {
        en: "Rest the pointer on a bot’s face or name, in the list, at the top of a conversation or beside a message, and its card opens right there. It also says which site the bot is on.",
        "pt-BR":
          "Pare o ponteiro no rosto ou no nome de um bot, na lista, no alto de uma conversa ou ao lado de uma mensagem, e o cartão dele abre ali mesmo. Ele também mostra em que site o bot está.",
      },
    },
    {
      title: {
        en: "Fold the list down to faces",
        "pt-BR": "Recolha a lista só nos rostos",
      },
      body: {
        en: "The list of bots and rooms can fold to a narrow column of faces, giving the conversation and the browser more room. It folds by itself when the browser opens beside a conversation.",
        "pt-BR":
          "A lista de bots e salas pode se recolher numa coluna estreita de rostos, dando mais espaço à conversa e ao navegador. Ela se recolhe sozinha quando o navegador abre ao lado de uma conversa.",
      },
      where: {
        en: "The button at the top of the list, or Ctrl+B. Settings → Appearance stops it folding by itself.",
        "pt-BR":
          "O botão no alto da lista, ou Ctrl+B. Configurações → Aparência faz ela parar de se recolher sozinha.",
      },
    },
    {
      title: {
        en: "A browser that does what yours does",
        "pt-BR": "Um navegador que faz o que o seu faz",
      },
      body: {
        en: "Bookmarks every computer shares, a history page, logins saved and filled for you, and tabs you can drag, pin and mute that come back after a restart. You can bring in another browser’s history, bookmarks and sign-ins, or make J3 Bots your computer’s browser.",
        "pt-BR":
          "Favoritos iguais em todos os computadores, uma página de histórico, logins salvos e preenchidos para você, e abas que você arrasta, fixa e silencia e que voltam depois de reiniciar. Dá para trazer histórico, favoritos e logins de outro navegador, ou fazer do J3 Bots o navegador do seu computador.",
      },
      where: {
        en: "Settings → Browser.",
        "pt-BR": "Configurações → Navegador.",
      },
    },
    {
      title: {
        en: "More room at the top of the window",
        "pt-BR": "Mais espaço no alto da janela",
      },
      body: {
        en: "The desktop app’s windows no longer have a title bar: minimize, maximize and close sit in the same row as the tabs, as in Chrome.",
        "pt-BR":
          "As janelas do app para computador não têm mais barra de título: minimizar, maximizar e fechar ficam na mesma linha das abas, como no Chrome.",
      },
    },
    {
      title: {
        en: "Meet a new bot as it writes to you",
        "pt-BR": "Conheça um bot novo enquanto ele escreve",
      },
      body: {
        en: "A new bot’s conversation shows it writing its first message, and you can answer as soon as it arrives.",
        "pt-BR":
          "A conversa de um bot novo mostra ele escrevendo a primeira mensagem, e você responde assim que ela chega.",
      },
    },
    {
      title: {
        en: "Reach your bots from anywhere",
        "pt-BR": "Fale com seus bots de qualquer lugar",
      },
      body: {
        en: "Your phone can reach your bots wherever it is, through your own Tailscale, without opening anything to the internet.",
        "pt-BR":
          "Seu celular alcança seus bots de onde estiver, pelo seu próprio Tailscale, sem abrir nada para a internet.",
      },
      where: {
        en: "Settings → Devices → Use your bots from anywhere.",
        "pt-BR": "Configurações → Dispositivos → Use seus bots de qualquer lugar.",
      },
    },
    {
      title: {
        en: "Let your bots use your T3 Code",
        "pt-BR": "Deixe seus bots usarem o seu T3 Code",
      },
      body: {
        en: "Connect the T3 Code you code with, and your bots can start its threads and follow them.",
        "pt-BR":
          "Conecte o T3 Code com que você programa, e seus bots podem abrir e acompanhar as threads dele.",
      },
      where: {
        en: "Settings → T3 Code.",
        "pt-BR": "Configurações → T3 Code.",
      },
    },
  ],
};
