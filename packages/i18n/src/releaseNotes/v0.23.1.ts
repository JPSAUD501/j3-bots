// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.23.1, while it is prepared. docs/operations/releasing.md
// says how notes are written.

const firstRunGetsReady: Feature = {
  title: {
    en: "A new computer gets Claude Code and Codex ready",
    "pt-BR": "Um computador novo deixa o Claude Code e o Codex prontos",
  },
  body: [
    {
      en: "On a computer that had neither Claude Code nor Codex yet, as most do, J3 Bots downloaded them at first run but never started using them. The cards said the download worked but it could not start, “Preparing your computer…” never ended, and signing in said the harness was not there. Now each one is ready about a minute after its download, and signing in waits for it.",
      "pt-BR":
        "Num computador que ainda não tinha nem o Claude Code nem o Codex, como a maioria, o J3 Bots os baixava no primeiro uso mas nunca começava a usá-los. Os cartões diziam que o download deu certo mas não começou, “Preparando seu computador…” não terminava, e entrar dizia que ele não estava ali. Agora cada um fica pronto cerca de um minuto depois do download, e o login espera por ele.",
    },
    {
      en: "A download that stops arriving now fails after a minute instead of waiting forever, keeps what it got, and Try again picks up from there.",
      "pt-BR":
        "Um download que para de chegar agora falha depois de um minuto em vez de esperar para sempre, guarda o que já recebeu, e Tentar de novo continua dali.",
    },
  ],
  pulls: [574],
};

const preparationInUsageData: Feature = {
  title: {
    en: "Usage data says how getting a harness ended",
    "pt-BR": "Os dados de uso dizem como terminou a preparação de um harness",
  },
  body: [
    {
      en: "When usage data is on, the server says whether installing or updating Claude Code or Codex worked, failed for which listed reason, or was cancelled, and how long it took. Nothing else: no version, path or text. Settings turns it off, as before.",
      "pt-BR":
        "Com os dados de uso ligados, o servidor diz se instalar ou atualizar o Claude Code ou o Codex deu certo, falhou por qual motivo da lista, ou foi cancelado, e quanto tempo levou. Nada além disso: nenhuma versão, caminho ou texto. As Configurações desligam, como antes.",
    },
  ],
  pulls: [574],
};

export const v0_23_1: ReleaseNotes = {
  version: "0.23.1",
  summary: {
    en: "A computer without Claude Code or Codex gets past the first run again: 0.23.0 downloaded them but never started using them. It pins T3 Code 0.1.13.",
    "pt-BR":
      "Um computador sem o Claude Code ou o Codex passa do primeiro uso de novo: a 0.23.0 os baixava mas nunca começava a usá-los. Ela fixa o T3 Code 0.1.13.",
  },
  highlights: [
    {
      text: {
        en: "A new computer gets Claude Code and Codex ready at first run, and signing in waits for them.",
        "pt-BR":
          "Um computador novo deixa o Claude Code e o Codex prontos no primeiro uso, e o login espera por eles.",
      },
      feature: firstRunGetsReady,
    },
  ],
  areas: [
    {
      title: { en: "First run", "pt-BR": "Primeiro uso" },
      features: [firstRunGetsReady],
    },
    {
      title: { en: "Usage data", "pt-BR": "Dados de uso" },
      features: [preparationInUsageData],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.23.0 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.23.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps.",
      },
    },
    {
      list: [
        {
          text: {
            en: "The server: from the update prompt on any device, or `j3-bots update` on its machine. Either copies the databases into a snapshot first.",
            "pt-BR":
              "O servidor: pelo aviso de atualização em qualquer aparelho, ou `j3-bots update` na máquina dele. Os dois copiam os bancos de dados num snapshot antes.",
          },
        },
        {
          text: {
            en: "The desktop app updates itself and the server it runs; one stuck at first run takes it from the prompt, or by installing 0.23.1 over it, which keeps what it has.",
            "pt-BR":
              "O app para computador se atualiza junto com o servidor que ele roda; um parado no primeiro uso a recebe pelo aviso, ou instalando a 0.23.1 por cima, o que mantém o que ele tem.",
          },
        },
      ],
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.23.0 puts back the databases from the snapshot.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.23.0 devolve os bancos de dados do snapshot.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "Getting Claude Code and Codex ready was tried on Linux with a fresh home and neither on the computer, and by tests; not yet on Windows or a Mac.",
            "pt-BR":
              "Deixar o Claude Code e o Codex prontos foi testado no Linux, numa pasta de usuário nova e sem nenhum dos dois no computador, e por testes; ainda não no Windows nem num Mac.",
          },
        },
      ],
    },
  ],
};
