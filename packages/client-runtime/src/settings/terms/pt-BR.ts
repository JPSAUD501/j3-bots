// SPDX-License-Identifier: AGPL-3.0-or-later
import type { SettingsTerms } from "../search.ts";

/** With the English words people use as they are, as "dark mode" and "api key". */
export const ptBR: SettingsTerms = {
  joining:
    "o a os as um uma de do da dos das e ou em no na nos nas para pra por pelo pela com meu minha meus minhas seu sua seus suas próprio própria você vocês tudo todo toda outro outra sempre nunca só muito muita mais tem ta estou vai porque recebo não funciona funcionar fazer ao aos à como quanto quantos já eu me que o qual quais quero queria preciso faço posso onde fica ficam é está este esta esse essa quando j3 bot bots configuração configurações ajuste ajustes opção opções são",
  asking:
    "mudar mudo trocar troco alterar altero definir escolher ativar ativo desativar desativo ligar ligo desligar desligo tirar tiro botar colocar pôr deixar adicionar novo nova apagar excluir remover limpar usar usando ver mostrar editar achar abrir parar começar salvar permitir conectar conecto instalar atualizar configurar procurar verificar criar entrar sair saio desconectar vendo vejo acessar falar contato errado errada app aplicativo",
  pages: {
    general: "você perfil básico pessoal eu general profile",
    appearance: "visual estilo cores design tela appearance",
    notifications: "notificação avisos alertas push sons notifications sounds",
    voice: "ditado fala microfone falar transcrever áudio voice dictation microphone",
    computer: "pc desktop aplicativo mac windows linux sistema computer",
    phone: "telefone android smartphone bateria segundo plano phone",
    accounts:
      "provedores motor claude chatgpt codex openai anthropic assinatura login modelos accounts account providers",
    usage: "limites cota consumo gasto custo tokens usage limits",
    connectors:
      "conector integração integrações mcp serviços ferramentas plugins notion github connectors skills",
    secrets: "cofre chaves credenciais logins password secrets passwords",
    browser: "web internet chrome sites cookies browser",
    devices:
      "dispositivo aparelhos celular computador tablet parear qr code sessões devices device",
    telegram: "chat mensageiro token",
    where: "servidor local endereço lugar server servers",
    about: "versão atualização ajuda about updates atualizações versões",
  },
  subPages: {
    words: "dicionário vocabulário ortografia nomes",
    advanced: "técnico mais opções",
    t3code: "programação código programar",
    checkup: "senha vazada fraca repetida vazamento password checkup",
    defaultBrowser: "principal abrir links default browser",
    import: "importar migrar transferir chrome edge firefox brave favoritos histórico",
    privacy: "proteção permissão permissões cookies rastreamento privacy security",
    searchEngine: "google bing duckduckgo buscador busca barra de endereço search engine",
    startup: "inicialização abrir começar home startup",
    languages: "ortografia corretor dicionário língua languages spelling",
    downloads: "arquivos salvar pasta baixar baixados",
    extensions:
      "extensão complementos add-ons plugins bloqueador de anúncios propaganda propagandas ublock extensions addons adblock",
    channel: "beta nightly teste estável versões",
    licenses: "legal direitos autorais créditos avisos",
  },
  settings: {
    name: "me chamar apelido usuário quem sou eu nome name username",
    timeZone: "relógio hora horário fuso região cidade time zone timezone",
    language: "língua inglês português traduzir language",
    suggestReplies: "sugestão sugestões respostas rápidas prontas autocompletar",
    mode: "modo tema escuro claro noturno noite preto branco brilho dark mode light mode theme",
    theme:
      "cores cor visual aparência css personalizar papel de parede fundo theme colors background",
    notifications:
      "avisos alertas ligar desligar ativar desativar silenciar mudo não perturbe push notifications notificação celular telefone",
    notificationText: "prévia esconder texto privado tela de bloqueio conteúdo",
    voiceService: "openai xai grok openrouter transcrição provedor whisper dictation",
    voiceLanguage: "ditado língua falada falar",
    voiceOnPhone: "celular telefone ditado teclado",
    phoneDictation: "serviço língua idioma teclado",
    voiceWords: "dicionário vocabulário nomes correção errada",
    voiceFillers: "é hum né hesitação vícios de linguagem limpar",
    accounts:
      "claude chatgpt codex openai anthropic entrar conectar login assinatura plano provedores adicionar conta account accounts sign in remover modelo",
    harnessUpdates: "claude code codex versão atualização automática",
    screenAccount: "mãozinha ver tela controlar computador conta helping hand",
    accountChecks: "intervalo frequência verificar limites",
    idleCompaction: "contexto memória cache tokens economizar compactar resumo",
    backgroundCompaction: "contexto memória cache tokens economizar compactar resumo",
    usage: "usei usado restante sobra falta limite renovar",
    connectors:
      "integração integrações servidor mcp apps notion github google drive slack adicionar conectar connectors",
    skills: "habilidades instruções ensinar",
    secrets:
      "chave api key token site credenciais logins salvos cartões endereços preencher secrets password passwords",
    siteData: "cookies contas conectadas logado sites armazenamento",
    clearSiteData: "limpar excluir remover cookies cache sair de todos",
    pairedDevices:
      "aparelhos adicionar trocar celular conectar usar novo qr code remover desconectar revogar perdi perdido roubado devices",
    telegram: "chat mensageiro token",
    serverVersion: "atualizar atualização nova versão update atualizações updates",
    automaticUpdates: "atualização automática auto update updates",
    usageData:
      "telemetria estatísticas análise rastreamento privacidade enviar coletar coletam telemetry",
    diagnostics: "logs suporte travou travando quebrou problema erro bug relatório enviar ajuda",
    whatsNew: "notas da versão última atualização mudanças mudou changelog o que há de novo",
    whatsNewAfterUpdate: "notas da versão mudanças changelog",
    startWithSystem:
      "iniciar com o pc ligar computador boot inicialização autostart windows abrir sozinho startup",
    quickAccessShortcut: "tecla teclado combinação hotkey abrir rápido shortcut keyboard",
    windowTitle: "o que estou vendo contexto aplicativo",
    windowPicture: "print ver captura de tela foto screenshot contexto",
    screenShortcut: "tecla teclado combinação hotkey shortcut keyboard helping hand",
    computerForBots: "permitir controlar arquivos comandos terminal acesso",
    endpoint: "proxy api url gateway",
    phoneAccess: "acessar wifi wi-fi rede local telefone",
    botsHere: "local servidor",
    moveBots: "migrar transferir mudar trocar conectar servidor",
    stopUsingComputer:
      "app aplicativo desinstalar remover apagar local sair saio da conta desconectar deslogar logout",
    botsOnServer: "endereço url remoto server",
    changeServer: "endereço url mudar outro conectar server onde os bots ficam servidor lugar",
    appVersion: "atualizar atualização nova versão update aplicativo atualizações updates",
    appAutomaticUpdates: "atualização automática auto update updates",
    defaultBrowser: "principal sistema default browser",
    conversationLinks: "clicar url abrir",
    importBrowser: "importar migrar senhas cookies",
    chromeLink: "j3 link extensão sincronizar compartilhar logins",
    siteSettings:
      "permissão permissões câmera microfone localização pop-ups permitir bloquear popup popups camera microphone",
    secureDns: "doh cloudflare criptografado privado",
    searchEngine: "google bing duckduckgo buscador busca",
    searchSuggestions: "autocompletar sugestões digitar",
    startupPages:
      "inicialização continuar abas guias anteriores últimas última vez restaurar reabrir sessão",
    homeButton: "home início página homepage",
    spelling: "corretor ortográfico erros de digitação spelling",
    downloadFolder: "pasta diretório onde ficam arquivos salvos",
    askWhereToSave: "escolher pasta",
    extensions: "complementos add-ons bloqueador de anúncios ublock extensions addons adblock",
    t3code: "programação código programar",
    passwordCheckup: "senha vazada fraca repetida vazamento",
    leakDetection: "senha vazada vazamento roubada hackeada avisar",
    passwordsFile: "importar exportar csv 1password bitwarden lastpass",
    tailscale: "vpn remoto qualquer lugar fora de casa tailscale",
    apps: "baixar instalar android windows mac linux aplicativos apk celular telefone",
    signOut:
      "app aplicativo saio logout desconectar deslogar encerrar sessão conta aparelho sign out log out",
    updateChannel: "beta nightly teste estável versões",
    licenses: "código aberto livre terceiros open source agpl",
    stayConnected:
      "segundo plano bateria conexão sempre permissão permissões câmera localização agenda contatos fotos",
    phoneAbilities: "permissão permissões câmera localização agenda contatos sms permitir fotos",
  },
};
