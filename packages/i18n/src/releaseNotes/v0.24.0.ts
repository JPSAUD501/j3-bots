// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.24.0, while it is prepared. docs/operations/releasing.md
// says how notes are written, and docs/operations/release-media.md how their
// media is made.

const sizedToRead: Feature = {
  title: {
    en: "Every screen sized to read at a glance",
    "pt-BR": "Todas as telas com tamanhos para ler de relance",
  },
  body: [
    {
      en: "The list of bots and rooms, the bubbles, the faces beside them and the buttons now take the proportions of a good messenger, the same on the computer, the phone and the web: larger avatars and rows, wider bubbles, and messages from one speaker kept close together, with space between speakers.",
      "pt-BR":
        "A lista de bots e salas, os balões, os rostos ao lado deles e os botões agora têm as proporções de um bom mensageiro, iguais no computador, no celular e na web: avatares e linhas maiores, balões mais largos, e as mensagens de quem fala ficam juntas, com espaço entre uma pessoa e outra.",
    },
    {
      en: "Every screen got a pass: one margin everywhere, one bar over each pane, Settings’ fields and rows drawn one way, and icons of one size and weight for each action, on every platform.",
      "pt-BR":
        "Todas as telas passaram por um ajuste: uma margem só em todo lugar, uma barra igual em cima de cada painel, os campos e as linhas das Configurações desenhados de um jeito só, e ícones de um tamanho e um traço para cada ação, em todas as plataformas.",
    },
  ],
  pulls: [572],
};

const compactDialogs: Feature = {
  title: {
    en: "Dialogs fit what they show, and come up from the bottom on a phone",
    "pt-BR": "As janelas cabem no que mostram, e sobem de baixo no celular",
  },
  body: [
    {
      en: "Dialogs, panels and confirmations share one shape: a short header with the title and the close button, and the buttons at the end. On a wide screen they are as large as what they show; on a phone they are a sheet from the bottom, with the list still in view above it.",
      "pt-BR":
        "Janelas, painéis e confirmações têm um formato só: um cabeçalho curto com o título e o botão de fechar, e os botões no fim. Numa tela larga elas têm o tamanho do que mostram; no celular são uma folha que sobe de baixo, com a lista ainda à vista acima.",
    },
  ],
  media: {
    kind: "image",
    file: "phone-sheet.webp",
    width: 1308,
    height: 1292,
    alt: {
      en: "Share Scout as a template on a phone. In 0.23 it covers the whole screen; in 0.24 it is a sheet from the bottom, with the list of bots and rooms still visible above it.",
      "pt-BR":
        "Compartilhar Scout como modelo num celular. Na 0.23 ele cobre a tela inteira; na 0.24 é uma folha que sobe de baixo, com a lista de bots e salas ainda visível acima.",
    },
  },
  pulls: [572],
};

const otherAnswer: Feature = {
  title: {
    en: "Answer a bot’s question in your own words",
    "pt-BR": "Responda à pergunta de um bot com as suas palavras",
  },
  body: [
    {
      en: "When a bot asks you to pick, its options come as one list that ends with Other answer…: tap it, write what you mean instead, and send it.",
      "pt-BR":
        "Quando um bot pede para você escolher, as opções vêm numa lista só que termina com Outra resposta…: toque nela, escreva o que você quer dizer, e envie.",
    },
  ],
  media: {
    kind: "video",
    file: "other-answer.webm",
    poster: "other-answer.webp",
    width: 920,
    height: 660,
    alt: {
      en: "A bot asks which day the weekly summary should go out. Other answer… opens a field, “Tuesday, after the team call” is typed and sent, and the card shows it as the answer.",
      "pt-BR":
        "Um bot pergunta em que dia o resumo semanal deve sair. Outra resposta… abre um campo, “Tuesday, after the team call” é digitado e enviado, e o cartão mostra isso como a resposta.",
    },
  },
  where: {
    en: "A question card in a conversation.",
    "pt-BR": "Um cartão de pergunta numa conversa.",
  },
  pulls: [572],
};

const startsAtOnce: Feature = {
  title: {
    en: "The app opens on what you saw last",
    "pt-BR": "O app abre no que você viu por último",
  },
  body: [
    {
      en: "Each device keeps a copy of your list and of the conversations you opened last, and shows them the moment the app starts, before the server answers. It then gets only what changed, and while it can, it brings up to date the conversations you are likely to open next.",
      "pt-BR":
        "Cada dispositivo guarda uma cópia da sua lista e das conversas que você abriu por último, e as mostra assim que o app abre, antes de o servidor responder. Depois ele recebe só o que mudou e, quando pode, atualiza as conversas que você provavelmente vai abrir em seguida.",
    },
    {
      en: "Reaching the server takes fewer round trips, and what it sends is compressed to about a fifth. Coming back after the connection drops downloads a tenth of the list it did before.",
      "pt-BR":
        "Chegar ao servidor leva menos idas e voltas, e o que ele manda vai comprimido para cerca de um quinto. Voltar depois de a conexão cair baixa um décimo da lista que baixava antes.",
    },
  ],
  pulls: [567, 568, 573, 577],
};

const conversationsAtOnce: Feature = {
  title: {
    en: "Long conversations open fast, and you go back to where you were",
    "pt-BR": "Conversas longas abrem rápido, e você volta para onde estava",
  },
  body: [
    {
      en: "A conversation now draws its newest messages first, and the earlier ones as you scroll up: a long one opens about four times faster. Going back to one of the last eight you left shows it at once, where you were reading, and the server sends only what was said meanwhile.",
      "pt-BR":
        "Uma conversa agora desenha primeiro as mensagens mais novas, e as anteriores conforme você sobe: uma longa abre cerca de quatro vezes mais rápido. Voltar a uma das últimas oito que você deixou a mostra na hora, onde você estava lendo, e o servidor manda só o que foi dito nesse meio-tempo.",
    },
    {
      en: "On Android, a new message or a word typed in the composer no longer redraws every message on the screen.",
      "pt-BR":
        "No Android, uma mensagem nova ou uma palavra digitada no campo de mensagem não redesenha mais todas as mensagens da tela.",
    },
  ],
  pulls: [563, 565, 566],
};

const sendAtOnce: Feature = {
  title: {
    en: "A message shows the moment you press Send",
    "pt-BR": "A mensagem aparece no instante em que você toca em Enviar",
  },
  body: [
    {
      en: "Your message appears in the conversation and the field clears as you press Send, instead of more than a second later on a phone. It is still kept on the device and sent as before, so nothing is lost if the app closes.",
      "pt-BR":
        "A sua mensagem aparece na conversa e o campo se limpa quando você toca em Enviar, em vez de mais de um segundo depois no celular. Ela continua guardada no dispositivo e enviada como antes, então nada se perde se o app fechar.",
    },
  ],
  pulls: [564],
};

const smallPhotos: Feature = {
  title: {
    en: "Photos load from small previews, and stay on the device",
    "pt-BR": "As fotos carregam de prévias pequenas, e ficam no dispositivo",
  },
  body: [
    {
      en: "The server now keeps a small preview of each photo, without its location or camera details, and conversations show that: a phone photo of a few megabytes is drawn from a preview of a few dozen kilobytes. Tapping a photo still opens the original.",
      "pt-BR":
        "O servidor agora guarda uma prévia pequena de cada foto, sem a localização nem os dados da câmera, e as conversas mostram essa prévia: uma foto de celular de alguns megabytes é desenhada de uma prévia de algumas dezenas de kilobytes. Tocar numa foto continua abrindo a original.",
    },
    {
      en: "A file your device downloaded once is kept, so opening the conversation again doesn’t download it again.",
      "pt-BR":
        "Um arquivo que o seu dispositivo baixou uma vez fica guardado, então abrir a conversa de novo não o baixa outra vez.",
    },
  ],
  pulls: [569, 570],
};

const fasterRooms: Feature = {
  title: {
    en: "Rooms take your message faster",
    "pt-BR": "As salas recebem a sua mensagem mais rápido",
  },
  body: [
    {
      en: "Sending in a room with several bots no longer waits on each of them being told about it one after another: the server takes it in about a third of the time.",
      "pt-BR":
        "Mandar uma mensagem numa sala com vários bots não espera mais que cada um seja avisado, um depois do outro: o servidor a recebe em cerca de um terço do tempo.",
    },
  ],
  pulls: [571],
};

export const v0_24_0: ReleaseNotes = {
  version: "0.24.0",
  summary: {
    en: "J3 Bots looks and feels like a good messenger: every screen sized to read at a glance, dialogs that fit, an answer in your own words to any question, and an app that opens on what you saw last, sends at once and loads photos from small previews. It pins T3 Code 0.1.13.",
    "pt-BR":
      "O J3 Bots fica com a cara e a agilidade de um bom mensageiro: todas as telas com tamanhos para ler de relance, janelas que cabem no que mostram, uma resposta com as suas palavras para qualquer pergunta, e um app que abre no que você viu por último, envia na hora e carrega as fotos de prévias pequenas. Ela fixa o T3 Code 0.1.13.",
  },
  hero: {
    kind: "video",
    file: "main-window.webm",
    poster: "main-window.webp",
    width: 1440,
    height: 906,
    alt: {
      en: "The J3 Bots main window in the light theme, wiping from 0.24 to 0.23 and back: the list of bots and rooms, a conversation with Scout, and its details. In 0.24 the list’s avatars and rows are larger, the bubbles are wider, and the details put Edit and Share side by side.",
      "pt-BR":
        "A janela principal do J3 Bots no tema claro, passando da 0.24 para a 0.23 e de volta: a lista de bots e salas, uma conversa com o Scout e os detalhes dele. Na 0.24 os avatares e as linhas da lista são maiores, os balões são mais largos e os detalhes põem Editar e Compartilhar lado a lado.",
    },
  },
  highlights: [
    {
      text: {
        en: "Every screen sized to read at a glance, on the computer, the phone and the web.",
        "pt-BR":
          "Todas as telas com tamanhos para ler de relance, no computador, no celular e na web.",
      },
      feature: sizedToRead,
    },
    {
      text: {
        en: "The app opens on what you saw last, before the server answers.",
        "pt-BR": "O app abre no que você viu por último, antes de o servidor responder.",
      },
      feature: startsAtOnce,
    },
    {
      text: {
        en: "Long conversations open about four times faster, and you go back to where you were.",
        "pt-BR":
          "Conversas longas abrem cerca de quatro vezes mais rápido, e você volta para onde estava.",
      },
      feature: conversationsAtOnce,
    },
    {
      text: {
        en: "Answer any question a bot asks in your own words, with Other answer…",
        "pt-BR": "Responda a qualquer pergunta de um bot com as suas palavras, em Outra resposta…",
      },
      feature: otherAnswer,
    },
    {
      text: {
        en: "Photos load from small previews of a few dozen kilobytes, not from files of a few megabytes.",
        "pt-BR":
          "As fotos carregam de prévias de algumas dezenas de kilobytes, e não de arquivos de alguns megabytes.",
      },
      feature: smallPhotos,
    },
  ],
  areas: [
    {
      title: { en: "Look", "pt-BR": "Visual" },
      features: [sizedToRead, compactDialogs, otherAnswer],
    },
    {
      title: { en: "Speed", "pt-BR": "Velocidade" },
      features: [startsAtOnce, conversationsAtOnce, sendAtOnce, smallPhotos, fasterRooms],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.23.1 do, so an app and a server on any of them keep talking in either order. Update the server first anyway, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.23.1, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Mesmo assim, atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "Until an app and its server are both on 0.24.0, questions have no Other answer…, photos are drawn from the files themselves, and coming back after the connection drops downloads the whole list, as before.",
        "pt-BR":
          "Enquanto um app e o servidor dele não estiverem os dois na 0.24.0, as perguntas não têm Outra resposta…, as fotos são desenhadas dos próprios arquivos, e voltar depois de a conexão cair baixa a lista inteira, como antes.",
      },
    },
    {
      text: {
        en: "Each device now keeps the newest messages of the conversations it showed last, in the same private place it already kept your drafts: the browser’s storage for your server’s address, or the app’s own storage. Unpairing the device or signing out removes them.",
        "pt-BR":
          "Cada dispositivo agora guarda as mensagens mais novas das conversas que mostrou por último, no mesmo lugar privado onde já guardava os seus rascunhos: o armazenamento do navegador para o endereço do seu servidor, ou o armazenamento do próprio app. Desparear o dispositivo ou sair os apaga.",
      },
    },
    {
      text: {
        en: "Photos sent before the update get their preview the first time they are shown, which takes a moment for each.",
        "pt-BR":
          "As fotos mandadas antes da atualização ganham a prévia na primeira vez que aparecem, o que leva um instante para cada uma.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.23.1 puts back the databases from the snapshot. Nothing in them changed shape.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.23.1 devolve os bancos de dados do snapshot. Nada neles mudou de formato.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "The new sizes, sheets and icons on Android, its copy of what it showed last and its rows that no longer redraw were built and compiled, not yet tried on a phone.",
            "pt-BR":
              "Os tamanhos, folhas e ícones novos no Android, a cópia do que ele mostrou por último e as linhas que não se redesenham mais foram feitos e compilados, ainda não testados num celular.",
          },
        },
        {
          text: {
            en: "The speeds above were measured on a laptop, with a phone’s link and processor simulated, not on a real phone or a Raspberry Pi.",
            "pt-BR":
              "As velocidades acima foram medidas num notebook, simulando a conexão e o processador de um celular, não num celular de verdade nem num Raspberry Pi.",
          },
        },
        {
          text: {
            en: "Making a photo’s preview on a Raspberry Pi is estimated at about a second and a half, not measured.",
            "pt-BR":
              "Fazer a prévia de uma foto num Raspberry Pi leva cerca de um segundo e meio, por estimativa, não por medição.",
          },
        },
        {
          text: {
            en: "The new look in the Mac and Windows builds of the desktop app.",
            "pt-BR": "O visual novo nas versões para Mac e Windows do app para computador.",
          },
        },
      ],
    },
  ],
};
