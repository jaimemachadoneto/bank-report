import type { Messages } from './en.js';

export const pt: Messages = {
  locale: 'pt-PT',
  languageName: 'Português',

  app: {
    name: 'Bank Report',
    back: 'Extratos',
    addStatement: 'Adicionar extrato',
    processing: 'A processar',
    uploadFailed: 'Não foi possível carregar o ficheiro.',
    language: 'Idioma',
  },

  inbox: {
    pending: 'Pendentes',
    history: 'Histórico',
    emptyTitle: 'Ainda não há extratos',
    emptyBody:
      'Arrasta um ficheiro .xls do teu banco para qualquer parte da página. Nada chega ao Actual até tu aprovares.',
    chooseFile: 'Escolher ficheiro',
    dropHint: 'Arrasta aqui os teus extratos',
    dropHintAction: 'ou escolhe um ficheiro',
    dropOverlayTitle: 'Larga o extrato',
    dropOverlayBody: 'Ficheiros .xls exportados do teu banco',
    openFile: (filename: string) => `Abrir ${filename}`,
  },

  statement: {
    noAccount: 'Sem conta',
    noAccountAssigned: 'Sem conta atribuída',
    movements: (n: number) => `${n} movimentos`,
    alreadyInActual: (n: number) => `${n} já no Actual`,
    toReview: (n: number) => `${n} a rever`,
    newCount: 'novos',
  },

  file: {
    metricMovements: 'Movimentos',
    metricInActual: 'Já no Actual',
    metricNew: 'Novos',
    metricReview: 'A rever',
    send: (n: number) => `Enviar ${n} para o Actual`,
    recheck: 'Verificar de novo',
    blockedByWarning: 'Há um aviso que impede o envio',
    nothingNew: 'Não há movimentos novos',
    parseFailedTitle: 'Não foi possível ler este ficheiro',
    parseFailedBody:
      'Não se encontrou nenhuma linha de cabeçalho que nomeie as colunas de data e valor. Verifica que é um extrato de movimentos e não um resumo.',
    readingNotes: 'Notas de leitura',
    discarded: (n: number) => `Linhas descartadas (${n})`,
    discardedBody:
      'Nada desaparece em silêncio: cada linha que não foi importada aparece com o seu motivo.',
    row: (n: number) => `linha ${n}`,
    show: 'Ver',
    hide: 'Ocultar',
  },

  row: {
    skip: 'Ignorar',
    include: 'Incluir',
    excluded: 'Não será enviado',
    skipTitle: (payee: string) => `Deixar "${payee}" fora do envio`,
    includeTitle: (payee: string) => `Enviar "${payee}" afinal`,
  },

  transfers: {
    title: 'Possíveis transferências',
    intro:
      'Parecem movimentos entre duas das suas próprias contas. O Actual regista-os como dois movimentos separados a não ser que os torne numa transferência.',
    toAccount: (account: string) => `para ${account}`,
    pairedWith: (amount: string, filename: string, date: string) =>
      `Emparelhado com ${amount} em ${filename} de ${date}.`,
    waiting: (account: string) =>
      `O extrato de ${account} ainda não foi carregado. Este movimento é enviado na mesma: nada fica retido.`,
    beyondWindow: (days: number) =>
      `Há ${days} dias entre os dois, mais do que os 7 que o Actual verifica, por isso enviar ambos criaria dois movimentos em vez de um.`,
    ruleTitle: 'Para o tornar numa transferência, adicione esta regra no Actual',
    ruleCondition: (token: string) => `Se o beneficiário importado contiver "${token}"`,
    ruleAction: (account: string) => `então definir beneficiário ${account}`,
    ruleWhy:
      'A regra corre em cada importação a partir daí, por isso isto passa a ser uma transferência real e continua a sê-lo.',
  },

  table: {
    caption: 'Movimentos do extrato',
    date: 'Data',
    concept: 'Descrição',
    amount: 'Valor',
    balance: 'Saldo',
    status: 'Estado',
    empty: 'Este ficheiro não tem movimentos.',
    comparedWith: 'Comparado com o que existe no Actual',
    noConcept: 'sem descrição',
  },

  fileStatus: {
    uploaded: 'Carregado',
    parsed: 'Lido',
    parse_failed: 'Não foi possível ler',
    duplicate: 'Duplicado',
    needs_account: 'Falta a conta',
    account_resolved: 'Conta atribuída',
    matched: 'Pronto para enviar',
    pushing: 'A enviar',
    consolidated: 'Consolidado',
    partially_pushed: 'Enviado parcialmente',
    push_failed: 'Falha ao enviar',
  },

  matchState: {
    pending: 'Por verificar',
    already_pushed: 'Já enviado',
    matched: 'No Actual',
    ambiguous: 'Rever',
    unmatched: 'Novo',
  },

  discardReason: {
    BLANK: 'Linha vazia',
    REPEATED_HEADER: 'Cabeçalho repetido',
    FOOTER_TOTAL: 'Linha de totais',
    NO_DATE: 'Sem data legível',
    NO_AMOUNT: 'Sem valor legível',
  },

  needsAccount: {
    title: 'Escolhe a conta deste extrato',
    reason: {
      no_evidence:
        'O ficheiro não traz nenhum identificador e nenhum dos seus movimentos coincide com o que já existe no orçamento.',
      below_threshold:
        'Há indícios, mas nenhum suficientemente forte para atribuir a conta sem risco de erro.',
      ambiguous: 'Duas contas encaixam quase igualmente bem.',
      currency_mismatch: 'A moeda do extrato não coincide com a do orçamento.',
    },
    candidates: 'Contas candidatas',
    assignTo: 'Atribuir a',
    choosePlaceholder: 'Escolhe uma conta…',
    assign: 'Atribuir conta',
    assigning: 'A atribuir',
    remember: 'Memorizar para futuros ficheiros deste banco',
    rememberHint:
      'Serão guardados o formato do ficheiro e qualquer IBAN ou cartão que contenha. Podes apagar isto mais tarde.',
    cardWarning: (accountName: string) =>
      `Vais atribuir um extrato de cartão a ${accountName}, que não parece uma conta de cartão. Se essa conta já recebe os débitos do cartão, os valores seriam contados duas vezes.`,
  },

  login: {
    subtitle: 'Inicie sessão para continuar.',
    password: 'Palavra-passe',
    signIn: 'Entrar',
    signingIn: 'A entrar',
    signOut: 'Sair',
    failed: 'Essa palavra-passe não está correta.',
    expired: 'A sua sessão terminou. Entre novamente.',
  },

  push: {
    title: 'Enviar para o Actual',
    preparing: 'A perguntar ao Actual o que vai fazer',
    willAdd: 'serão adicionados como movimentos novos',
    willMerge: 'serão fundidos com movimentos que o Actual já tem',
    mergeHint:
      'O Actual procura sete dias para cada lado, mais do que esta aplicação, por isso reconhece algumas linhas como já suas. Fundir atualiza o movimento existente em vez de criar um segundo.',
    nothing: 'Não resta nada para enviar.',
    confirm: (n: number) => `Enviar ${n}`,
    sending: 'A enviar',
    cancel: 'Cancelar',
    done: (added: number, merged: number) =>
      `Enviado: ${added} adicionados e ${merged} fundidos com movimentos existentes.`,
    partial: (failed: number) =>
      `${failed} ${failed === 1 ? 'movimento não chegou' : 'movimentos não chegaram'}. Nada foi duplicado: verifique contra o Actual e envie de novo.`,
    verify: 'Verificar contra o Actual',
    verifying: 'A verificar',
    verified: (confirmed: number, reopened: number) =>
      reopened === 0
        ? `O Actual tem os ${confirmed}. Não resta nada para enviar.`
        : `O Actual tem ${confirmed}; faltam ${reopened} por enviar.`,
    refused: {
      no_account: 'Atribua uma conta antes de enviar.',
      blocked_by_diagnostic: 'Um aviso acima está a bloquear o envio.',
      push_in_progress: 'Já existe um envio a decorrer para este ficheiro.',
      not_found: 'Este ficheiro já não existe.',
      run_not_found: 'Não há nenhum envio para verificar.',
    },
  },

  diagnostics: {
    PHANTOM_ROWS_TRIMMED: (declared: number, actual: number) =>
      `A folha declarava ${declared} linhas mas apenas ${actual} têm dados. Foram ignoradas ${declared - actual} linhas fantasma.`,
    DUPLICATE_ROW_GROUP: (count: number, date: string, amount: string) =>
      `${count} movimentos idênticos a ${date} por ${amount}. Cada um conta como uma transação distinta.`,
    BALANCE_CHAIN_BROKEN: (mismatches: number, links: number) =>
      `O saldo não bate certo: ${mismatches} de ${links} ligações não encaixam. Não é possível enviar até rever isto.`,
    NO_BALANCE_COLUMN:
      'Este extrato não traz coluna de saldo, por isso não foi possível verificar a continuidade.',
    GENERIC_PROFILE_USED:
      'Não há um formato conhecido para este banco. As colunas foram deduzidas do cabeçalho: confirma-as uma vez e ficarão memorizadas.',
    CARD_INTO_ACCOUNT_WARNING:
      'Este extrato de cartão vai ser atribuído a uma conta que já recebe os débitos do cartão. Os valores seriam contados duas vezes.',
    AMBIGUOUS_ACCOUNT: 'Várias contas encaixam igualmente bem com este extrato.',
  },

  explain: {
    alreadyPushedTitle: 'Já enviado a partir daqui',
    alreadyPushedBody:
      'Esta app já enviou esta linha para o Actual numa ocasião anterior, por isso não será enviada de novo.',
    certainTitle: 'Identificado com certeza',
    certainBody:
      'Esta linha tem o identificador que esta app lhe atribuiu, e esse mesmo identificador já existe no Actual. Não há qualquer dúvida.',
    acceptedTitle: (pct: string) => `Correspondência aceite (${pct})`,
    acceptedDetail: (dayPhrase: string, conceptPct: string) =>
      `Mesmo valor exato e ${dayPhrase}, com uma descrição ${conceptPct} semelhante.`,
    acceptedFallback: 'Coincide com um movimento que já está no orçamento.',
    acceptedClear: (threshold: string, marginPct: string) =>
      `Ultrapassa os ${threshold} necessários e leva ${marginPct} de vantagem sobre o candidato seguinte.`,
    acceptedAlone: (threshold: string) =>
      `Ultrapassa os ${threshold} necessários e não há mais nenhum candidato com que se confundir.`,
    ambiguousTitle: 'Porque é duvidoso',
    ambiguousTie: (count: number, best: string, runnerUp: string) =>
      `Há ${count} movimentos no Actual que encaixam quase igualmente bem (${best} e ${runnerUp}).`,
    ambiguousTieDetail: (margin: string) =>
      `Separam-nos menos de ${margin}, por isso escolher um seria adivinhar. Preferimos perguntar-te a ligar o errado.`,
    ambiguousLow: (best: string, threshold: string) =>
      `O melhor candidato chega a ${best}, abaixo dos ${threshold} que exigimos para o dar como bom.`,
    ambiguousWeakConcept: (dayPhrase: string) =>
      `O valor e a data batem certo (${dayPhrase}), mas a descrição quase não se parece: poderia ser outro movimento diferente pelo mesmo valor.`,
    ambiguousModerate:
      'Os indícios apontam na direção certa, mas não o suficiente para decidir sozinho.',
    ambiguousNotSent: 'Não será enviado até que o confirmes.',
    newTitle: 'Porque é novo',
    newNoCandidates: (days: number) =>
      `Não há no Actual nenhum movimento por este valor exato dentro de ${days} dias desta data.`,
    newWeak: (count: number, best: string, floor: string) =>
      `${count === 1 ? 'Foi analisado 1 candidato' : `Foram analisados ${count} candidatos`}, mas o melhor fica-se por ${best}, abaixo do mínimo de ${floor}.`,
    newAmountOnly: 'O valor coincide, mas a descrição não tem nada a ver.',
    newNoResemblance: 'Não há semelhança suficiente para o considerar o mesmo movimento.',
    newWillSend: 'Será enviado como movimento novo.',
    pendingTitle: 'Ainda por verificar',
    pendingBody:
      'Enquanto este ficheiro não tiver uma conta atribuída não é possível compará-lo com o Actual.',
    sameDay: 'no mesmo dia',
    daysAfter: (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'} depois no Actual`,
    daysBefore: (n: number) => `${n} ${n === 1 ? 'dia' : 'dias'} antes no Actual`,
    fileNoEvidenceTitle: 'Porque falta a conta',
    fileNoEvidence: [
      'O ficheiro não traz IBAN nem número de cartão, e o seu saldo inicial não bate certo com nenhuma conta.',
      'Além disso, nenhum dos seus movimentos aparece já no orçamento, por isso não há por onde deduzi-la.',
      'Escolhe a conta uma vez e ficará memorizada para os próximos ficheiros deste banco.',
    ],
    fileBelowThreshold: (accountName: string, pct: string) =>
      `A melhor candidata é "${accountName}" com ${pct} de confiança, abaixo dos 65% necessários para a atribuir sozinha.`,
    fileBelowThresholdFallback: 'Há indícios, mas nenhum suficientemente forte.',
    fileBelowThresholdWhy:
      'Em vez de arriscar pôr os movimentos na conta errada, para e pergunta-te.',
    fileAmbiguous: (a: string, pctA: string, b: string, pctB: string) =>
      `"${a}" (${pctA}) e "${b}" (${pctB}) encaixam quase igualmente bem.`,
    fileAmbiguousFallback: 'Duas contas encaixam igualmente bem.',
    fileAmbiguousWhy: 'A diferença entre ambas é demasiado pequena para decidir sem adivinhar.',
    fileCurrencyMismatch: 'A moeda do extrato não coincide com a do orçamento.',
    fileParseFailedTitle: 'Porque não foi possível ler',
    fileParseFailed: [
      'Não se encontrou nenhuma linha de cabeçalho que nomeie as colunas de data e valor.',
      'Verifica que é um extrato de movimentos e não um resumo ou um relatório.',
    ],
    fileReadyTitle: 'Pronto para enviar',
    fileReadyCompared: (accountName: string) => `Cada linha foi comparada com "${accountName}".`,
    fileReadyCounts: (matched: number, newCount: number) =>
      `${matched} já estavam no orçamento e ${newCount} são novas.`,
    fileReadyAmbiguous: (n: number) =>
      `${n === 1 ? 'Resta 1 linha duvidosa' : `Restam ${n} linhas duvidosas`} que não serão enviadas até as reveres.`,
    fileReadyNoAmbiguous: 'Não há nenhuma linha duvidosa.',
  },
};
