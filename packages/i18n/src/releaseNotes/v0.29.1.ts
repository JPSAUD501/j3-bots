// SPDX-License-Identifier: AGPL-3.0-or-later
import type { Feature, ReleaseNotes } from "./types.ts";

// The notes of 0.29.1, while it is prepared. docs/operations/releasing.md
// says how notes are written.

const nodeSecurityFix: Feature = {
  title: {
    en: "The server is safe from a critical flaw in Node",
    "pt-BR": "O servidor fica protegido de uma falha crítica do Node",
  },
  body: [
    {
      en: "J3 Bots’ server runs on Node, which it brings with it. The Node it brought until now had a critical flaw (CVE-2026-143945): a specially crafted message from the internet could stop the server, or run someone else’s code on your computer. This release brings Node 26.15.1, which fixes it.",
      "pt-BR":
        "O servidor do J3 Bots roda no Node, que ele traz junto. O Node que ele trazia até agora tinha uma falha crítica (CVE-2026-143945): uma mensagem montada de propósito, vinda da internet, podia derrubar o servidor ou rodar código de outra pessoa no seu computador. Esta versão traz o Node 26.15.1, que corrige isso.",
    },
    {
      en: "It covers the server you install on a computer and the one the desktop app runs for you. Nothing else changes.",
      "pt-BR":
        "Vale para o servidor que você instala num computador e para o que o app para computador roda para você. Nada mais muda.",
    },
  ],
  pulls: [668],
};

export const v0_29_1: ReleaseNotes = {
  version: "0.29.1",
  summary: {
    en: "A security update: the server moves to Node 26.15.1, which fixes a critical flaw that could let someone on the internet stop it or run code on its computer. It pins T3 Code 0.1.16.",
    "pt-BR":
      "Uma atualização de segurança: o servidor passa para o Node 26.15.1, que corrige uma falha crítica que deixava alguém na internet derrubá-lo ou rodar código no computador dele. Ela fixa o T3 Code 0.1.16.",
  },
  highlights: [
    {
      text: {
        en: "The server moves to Node 26.15.1, which fixes a critical flaw that could let someone stop it or run code on your computer.",
        "pt-BR":
          "O servidor passa para o Node 26.15.1, que corrige uma falha crítica que deixava alguém derrubá-lo ou rodar código no seu computador.",
      },
      feature: nodeSecurityFix,
    },
  ],
  areas: [
    {
      title: { en: "Security", "pt-BR": "Segurança" },
      features: [nodeSecurityFix],
    },
  ],
  updating: [
    {
      text: {
        en: "This release speaks protocol 11, as 0.9.0 to 0.29.0 do, so an app and a server on any of them keep talking in either order. Update the server first, then the apps: Update now in the update prompt does this in that order.",
        "pt-BR":
          "Esta versão fala o protocolo 11, como da 0.9.0 à 0.29.0, então um app e um servidor em qualquer uma delas continuam se falando em qualquer ordem. Atualize o servidor primeiro, depois os apps: Atualizar agora, no aviso de atualização, faz isso nessa ordem.",
      },
    },
    {
      text: {
        en: "The server, from Settings → About and updates or `j3-bots update` on its machine, or by itself if you left that on, makes no change to its data. The fix takes effect once it starts again on the new release, which the update does.",
        "pt-BR":
          "O servidor, por Configurações → Sobre e atualizações ou `j3-bots update` na máquina dele, ou sozinho se você deixou isso ligado, não muda nada nos dados. A correção vale quando ele parte de novo na versão nova, o que a atualização faz.",
      },
    },
    {
      text: {
        en: "The desktop app and the Android app follow the server from the update prompt, and the web client comes with the server.",
        "pt-BR":
          "O app para computador e o app Android seguem o servidor pelo aviso de atualização, e o cliente web vem com o servidor.",
      },
    },
    { heading: { en: "Rolling back", "pt-BR": "Voltando atrás" } },
    {
      text: {
        en: "`j3-bots update --rollback` to 0.29.0 puts back the databases from the snapshot, and with 0.29.0 the Node that has the flaw, so roll back only to get past a problem with this release.",
        "pt-BR":
          "`j3-bots update --rollback` para a 0.29.0 devolve os bancos de dados do snapshot, e com a 0.29.0 volta o Node que tem a falha, então só volte para passar por um problema desta versão.",
      },
    },
  ],
  limits: [
    { heading: { en: "Not tried for real yet", "pt-BR": "Ainda não testado de verdade" } },
    {
      list: [
        {
          text: {
            en: "That the flaw is gone rests on Node’s own fix. J3 Bots’ checks ran on the new Node on Linux, macOS and Windows, but no attack was tried against it.",
            "pt-BR":
              "Que a falha sumiu se apoia na correção do próprio Node. As verificações do J3 Bots rodaram no Node novo no Linux, no macOS e no Windows, mas nenhum ataque foi tentado contra ele.",
          },
        },
      ],
    },
    { heading: { en: "Limits of this version", "pt-BR": "Limites desta versão" } },
    {
      list: [
        {
          text: {
            en: "The desktop app’s browser runs on Electron 44.11.6. Electron 44.13 brings security fixes from Chromium, which the app will take as soon as castlabs builds it with Widevine.",
            "pt-BR":
              "O navegador do app para computador roda no Electron 44.11.6. O Electron 44.13 traz correções de segurança do Chromium, que o app vai receber assim que a castlabs o publicar com o Widevine.",
          },
        },
        {
          text: {
            en: "The Windows and macOS apps still aren’t signed for Widevine’s Verified Media Path, so streaming services that require it refuse their video there, and the browser offers to open the page in Chrome. Linux needs no such signature.",
            "pt-BR":
              "Os apps para Windows e macOS ainda não têm a assinatura do Verified Media Path do Widevine, então os serviços de streaming que a exigem recusam o vídeo deles ali, e o navegador oferece abrir a página no Chrome. O Linux não precisa dessa assinatura.",
          },
        },
      ],
    },
  ],
};
