import { num, str, type InsightFormat, type InsightParams } from './insight-params.js';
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
    dismiss: 'Dispensar',
  },

  backups: {
    title: 'C\u00f3pias de seguran\u00e7a',
    open: 'C\u00f3pias',
    intro:
      'Todos os dias \u00e9 escrita uma c\u00f3pia coerente da base de dados desta aplica\u00e7\u00e3o, para que o instant\u00e2neo do volume capture algo \u00edntegro em vez de uma base de dados a meio de uma escrita.',
    empty: 'Ainda n\u00e3o foi feita nenhuma c\u00f3pia.',
    runNow: 'Copiar agora',
    backedUp: 'Cópia feita',
    running: 'A copiar',
    download: 'Descarregar',
    restore: 'Restaurar',
    kind: {
      database: 'Base de dados',
      'actual-cache': 'Cache do Actual',
      replaced: 'Substitu\u00edda por um restauro',
    },
    cacheHint:
      'Isto desempacota-se \u00e0 m\u00e3o. Apagar /data/actual volta a descarregar o or\u00e7amento.',
    now: 'Agora',
    counts: (files: number, transactions: number) =>
      `${files} ${files === 1 ? 'extrato' : 'extratos'}, ${transactions} ${transactions === 1 ? 'movimento' : 'movimentos'}`,
    pushed: (n: number) => `${n} j\u00e1 enviados para o Actual`,
    uploadTitle: 'Restaurar a partir de um ficheiro',
    uploadHint: 'Uma base de dados descarregada daqui, ou guardada noutro lado.',
    uploadChoose: 'Escolher um ficheiro',
    pendingTitle: 'H\u00e1 um restauro \u00e0 espera da tua confirma\u00e7\u00e3o',
    pendingFrom: (source: string) => `De ${source}`,
    pendingNothingChanged: 'Ainda n\u00e3o mudou nada.',
    pendingAfter: 'Depois de restaurar',
    pendingKept:
      'A aplica\u00e7\u00e3o reinicia para aplicar isto. A base de dados atual fica guardada como c\u00f3pia, por isso d\u00e1 para desfazer.',
    confirm: 'Restaurar e reiniciar',
    cancel: 'Cancelar',
    confirmed: 'A reiniciar para aplicar o restauro. Recarrega a p\u00e1gina daqui a pouco.',
    refused: {
      not_a_database: 'Esse ficheiro n\u00e3o \u00e9 uma base de dados SQLite.',
      corrupt: 'O SQLite indica que este ficheiro est\u00e1 danificado.',
      wrong_schema:
        'Essa base de dados n\u00e3o veio desta aplica\u00e7\u00e3o, ou veio de uma vers\u00e3o mais recente.',
      none_staged: 'N\u00e3o h\u00e1 nada \u00e0 espera de ser restaurado.',
      not_found: 'Essa c\u00f3pia j\u00e1 n\u00e3o existe.',
    },
    failed: 'N\u00e3o resultou.',
  },

  layout: {
    title: 'Confirma as colunas',
    body: 'Nenhum formato de banco conhecido encaixou neste ficheiro, por isso as colunas foram adivinhadas. Confirma-as uma vez e todos os ficheiros deste banco ser\u00e3o lidos da mesma forma, incluindo este.',
    open: 'Confirmar as colunas',
    sheet: (name: string) => `Folha "${name}"`,
    truncated: 'A mostrar apenas as primeiras linhas.',
    column: (n: number) => `Coluna ${n + 1}`,
    roles: {
      booked: 'Data',
      value: 'Data-valor',
      concept: 'Descri\u00e7\u00e3o',
      amount: 'Montante',
      debit: 'D\u00e9bito',
      credit: 'Cr\u00e9dito',
      balance: 'Saldo',
    },
    unused: 'Sem uso',
    labelLabel: 'D\u00e1 um nome a este formato',
    labelHint: 'Opcional. Aparece onde esta confirma\u00e7\u00e3o for listada.',
    needsDateAndAmount:
      '\u00c9 precisa uma coluna de data e ou um montante, ou d\u00e9bito e cr\u00e9dito.',
    apply: 'Confirmar e ler de novo',
    applying: 'A ler de novo',
    downloadOriginal: 'Descarregar o original',
    refused: {
      not_found: 'Esse ficheiro j\u00e1 n\u00e3o existe.',
      not_parsed: 'Este ficheiro n\u00e3o foi lido o suficiente para lhe atribuir colunas.',
      no_original:
        'O ficheiro original j\u00e1 n\u00e3o est\u00e1 guardado, por isso n\u00e3o pode ser lido de novo. O pr\u00f3ximo carregamento deste formato usar\u00e1 as colunas que confirmares.',
      already_pushed:
        'Parte deste ficheiro j\u00e1 est\u00e1 no Actual, por isso n\u00e3o pode ser lido de raiz.',
    },
    applied: 'Lido de novo com as tuas colunas',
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

  upload: {
    imported: (filename: string, rows: number) =>
      `${filename}: ${rows} ${rows === 1 ? 'movimento lido' : 'movimentos lidos'}.`,
    needsAccount: (filename: string) => `${filename}: lido, falta dizer de quem é.`,
    duplicate: (filename: string, previous: string) =>
      filename === previous
        ? `${filename} já tinha sido importado. Nada mudou.`
        : `${filename} é o mesmo ficheiro que ${previous}, já importado. Nada mudou.`,
    parseFailed: (filename: string) => `${filename} não pôde ser lido. Abra-o para ver porquê.`,
    failed: (filename: string, reason: string) => `${filename} não foi importado: ${reason}`,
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
    title: 'Transferências entre as suas contas',
    intro:
      'São os dois lados do mesmo movimento entre duas das suas próprias contas. Ao enviá-los, cada par passa a ser uma única transferência no Actual em vez de dois movimentos sem relação.',
    toAccount: (account: string) => `para ${account}`,
    pairedWith: (amount: string, filename: string, date: string) =>
      `Emparelhado com ${amount} em ${filename} de ${date}.`,
    waiting: (account: string) =>
      `O extrato de ${account} ainda não foi carregado. Este movimento é enviado na mesma: nada fica retido.`,
    beyondWindow: (days: number) =>
      `Há ${days} dias entre os dois, mais do que os 7 que o Actual verifica, por isso enviar ambos criaria dois movimentos em vez de um.`,
    linked: 'Isto é uma transferência no Actual.',
    linkedOn: (date: string) => `Ligado a ${date}.`,
    willLink: 'Passa a ser uma transferência assim que os dois lados forem enviados.',
    link: 'Tornar numa transferência',
    linking: 'A ligar',
    linkHint:
      'Os dois lados estão no Actual. Ligá-los altera esses dois movimentos e não cria nenhum: cada um toma o outro como beneficiário e o Actual limpa a categoria, como em qualquer transferência. A nota deste extrato fica nos dois.',
    linkFailed: 'O Actual não tornou este par numa transferência.',
    refused: {
      missing_transaction: 'Um dos dois movimentos já não está no Actual.',
      already_transfer: 'O Actual já tem este par como uma transferência.',
      reconciled: 'Um dos dois movimentos está reconciliado, por isso o Actual não o altera.',
      account_mismatch: 'Um dos dois movimentos foi movido para outra conta.',
      amounts_not_opposite: 'Os dois valores já não são exatamente opostos.',
      no_transfer_payee: 'O Actual não tem beneficiário de transferência para uma das contas.',
    },
    ruleTitle: 'Entretanto, esta regra no Actual faz o mesmo',
    ruleCondition: (token: string) => `Se o beneficiário importado contiver "${token}"`,
    ruleAction: (account: string) => `então definir beneficiário ${account}`,
    ruleWhy:
      'A regra corre em cada importação a partir daí, por isso uma transferência cujo outro extrato nunca chegue aqui também passa a sê-lo.',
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
    willLink: 'serão unidos como transferências entre as suas próprias contas',
    linkHint:
      'Os dois lados estão no Actual, por isso cada par passa a ser uma transferência em vez de dois movimentos. Nada de novo é criado: os dois movimentos ficam ligados, cada um toma o outro como beneficiário e o Actual limpa a categoria, como em qualquer transferência.',
    mergeHint:
      'O Actual procura sete dias para cada lado, mais do que esta aplicação, por isso reconhece algumas linhas como já suas. Fundir atualiza o movimento existente em vez de criar um segundo.',
    nothing: 'Não resta nada para enviar.',
    confirm: (n: number) => `Enviar ${n}`,
    sending: 'A enviar',
    cancel: 'Cancelar',
    done: (added: number, merged: number) =>
      `Enviado: ${added} adicionados e ${merged} fundidos com movimentos existentes.`,
    linked: (n: number) =>
      `${n} ${n === 1 ? 'par foi unido' : 'pares foram unidos'} numa transferência entre as suas contas.`,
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

  report: {
    open: 'Balanço',
    title: 'Balanço',
    dayOf: (day: number, total: number) => `Dia ${day} de ${total}`,
    closed: 'Mês fechado',
    previous: 'Mês anterior',
    next: 'Mês seguinte',
    refresh: 'Atualizar',
    refreshed: 'Em dia com o Actual',
    loadFailed: 'Não foi possível gerar o relatório.',
    dataReady: {
      title: 'Os dados estão em dia?',
      allCurrent: 'Todas as contas estão em dia',
      upTo: (date: string) => `até ${date}`,
      noData: 'sem movimentos',
      behind: (days: number) => `${days} dias de atraso`,
      uncategorised: (count: number) => `${count} sem categoria`,
      addStatements: 'Adicionar extratos',
    },
    hero: {
      saved: 'Poupado até hoje',
      savedClosed: 'Poupado este mês',
      income: 'Rendimentos',
      spent: 'Gasto',
      ofReference: (amount: string) => `de ${amount} orçamentados`,
      ofAverage: (amount: string, months: number) =>
        `de ${amount}, a vossa média ${months === 1 ? 'do último mês' : `de ${months} meses`}`,
      expected: (amount: string) => `Um mês típico já gastou ${amount} até hoje`,
      vsLastMonth: 'vs o mesmo dia do mês passado',
      vsAverage: 'vs a média',
      savingsRate: 'Taxa de poupança',
      projected: (amount: string) => `A caminho de ${amount} este mês`,
      averageReference: (months: number) =>
        months === 0
          ? 'O Actual não tem valores orçamentados para este mês e ainda não há um mês completo para comparar.'
          : `O Actual não tem valores orçamentados para este mês, por isso cada categoria é comparada com a sua média ${months === 1 ? 'do último mês completo' : `dos últimos ${months} meses completos`}.`,
    },
    sections: {
      totals: 'Receitas e despesas',
      insights: 'O que se destaca',
      budget: 'Orçamento vs real',
      moves: 'Movimentos entre envelopes',
      whereItWent: 'Para onde foi',
      pace: 'Ritmo de gasto',
      trend: 'Últimos 12 meses',
      saved: 'Poupança de cada mês',
      merchants: 'Principais comerciantes',
      recurring: 'Cobranças recorrentes',
      largest: 'Maiores despesas',
      accounts: 'Contas e património',
    },
    pace: {
      actual: 'Este mês',
      typical: 'Mês típico',
      budget: 'Orçamento',
      projection: 'Projeção',
      day: (day: number) => `Dia ${day}`,
    },
    trend: { income: 'Rendimentos', spending: 'Despesas', saved: 'Poupado' },
    status: {
      over: 'Acima',
      near: 'Quase esgotado',
      ahead: 'Gasto rápido',
      ok: 'Dentro do previsto',
      unbudgeted: 'Sem orçamento',
      idle: 'Sem gastos',
    },
    recurring: {
      charged: 'Cobrado',
      price_changed: 'Preço alterado',
      upcoming: 'Por cobrar',
      missing: 'Ainda não cobrado',
      new: 'Novo',
      usualDay: (day: number) => `normalmente no dia ${day}`,
    },
    table: {
      show: 'Tabela',
      hide: 'Gráfico',
      day: 'Dia',
      category: 'Categoria',
      month: 'Mês',
      spent: 'Gasto',
      reference: 'Orçamento',
      remaining: 'Resta',
      share: 'Parte',
    },
    left: (amount: string) => `restam ${amount}`,
    over: (amount: string) => `${amount} acima`,
    lastMonth: (amount: string) => `mês passado ${amount}`,
    count: (n: number) => (n === 1 ? '1 pagamento' : `${n} pagamentos`),
    uncategorised: 'Sem categoria',
    groupFigures: (spent: string, reference: string) => `${spent} de ${reference} orçamentados`,
    groupFiguresAverage: (spent: string, reference: string) => `${spent} de ${reference} de média`,
    discrepancy: (names: string) =>
      `Estas categorias somam de forma diferente aqui e no Actual, por isso os valores seguem o Actual: ${names}. É um erro, avisem-nos.`,
    envelope: {
      toBudget: 'Por orçamentar',
      assigned: 'Atribuído este mês',
      carriedIn: 'Transitado do mês anterior',
      available: 'Resta nos envelopes',
      overspent: (n: number) =>
        n === 1 ? '1 envelope está negativo' : `${n} envelopes estão negativos`,
      carried: (amount: string) => `${amount} transitados`,
      moved: (amount: string) => `${amount} movidos`,
    },
    moves: {
      toBudget: 'Por orçamentar',
      overbudgeted: 'Orçamento a mais',
      unknown: (name: string) => `${name} (já não é uma categoria)`,
      none: 'Este mês não se moveu dinheiro entre envelopes.',
      source:
        'Lido das linhas que o Actual acrescenta à nota do orçamento do mês quando se usa Transferir ou Cobrir excesso. Escrever outro valor numa categoria não deixa essa linha.',
      net: 'Saldo por categoria',
    },
    uncategorisedNote: 'Não conta como rendimento nem despesa até ter categoria',
    other: 'Outros',
    total: 'Total',
    noInsights: 'Nada fora do normal este mês.',
    noSpending: 'Ainda não há gastos este mês.',
    netWorth: 'Património',
    offBudget: 'fora do orçamento',
    showMore: 'Ver vistas de 12 meses',
    showLess: 'Esconder vistas de 12 meses',
    print: 'Imprimir',
    printTitle: (month: string) => `Relatório mensal · ${month}`,
    asOf: (date: string) => `Em ${date}`,
    printed: (date: string) => `Impresso em ${date}`,
    mode: {
      running: (day: number, total: number) => `Mês em curso · dia ${day} de ${total}`,
      closed: 'Mês fechado',
    },
    budgetStatus: {
      title: 'Estado do orçamento',
      spentOf: (amount: string) => `gasto de ${amount} orçamentados`,
      spentOfAverage: (amount: string) => `gasto de ${amount}, o seu mês médio`,
      planByToday: 'Plano até hoje',
      verdict: {
        on_plan: 'Dentro do plano',
        ahead: 'Acima do plano',
        under: 'Abaixo do plano',
        over: 'Orçamento ultrapassado',
        no_budget: 'Sem orçamento',
      },
      vsPlanMore: (amount: string) => `${amount} a mais do que o plano até hoje`,
      vsPlanLess: (amount: string) => `${amount} a menos do que o plano até hoje`,
      left: 'Falta gastar',
      perDay: (amount: string, days: number) =>
        days === 1 ? `${amount} para o último dia` : `${amount} por dia durante ${days} dias`,
      overBy: 'Acima do orçamento em',
      projected: 'Previsão de fecho',
      projectedOver: (amount: string) => `${amount} acima do orçamento`,
      projectedUnder: (amount: string) => `${amount} abaixo do orçamento`,
      finishedUnder: 'Fechou abaixo do orçamento em',
      savingsRate: 'Taxa de poupança',
      noRate: 'ainda sem receitas',
    },
    kpi: {
      income: 'Receitas',
      spending: 'Despesas',
      net: 'Poupado',
      vsLastMonth: 'vs mês anterior',
      vsSameDay: 'vs mesmo dia do mês anterior',
      vsAverage: 'vs média',
    },
    staleAccounts: (n: number) =>
      n === 1 ? 'Pode faltar extratos a 1 conta' : `Pode faltar extratos a ${n} contas`,
    col: {
      category: 'Categoria',
      budgeted: 'Orçamentado',
      carriedIn: 'Transitado',
      assigned: 'Atribuído',
      average: 'Média',
      spent: 'Gasto',
      left: 'Falta',
      progress: 'Progresso',
      status: 'Estado',
      trend: '12 meses',
      payee: 'Beneficiário',
      total: 'Total',
      lastMonth: 'Mês anterior',
      date: 'Data',
      amount: 'Valor',
      usual: 'Habitual',
      thisMonth: 'Este mês',
      account: 'Conta',
      start: 'Início do mês',
      end: 'Agora',
      change: 'Variação',
      month: 'Mês',
    },
    byGroup: 'Por grupo',
    checkin: {
      title: 'As nossas notas',
      start: 'Começar revisão',
      startHint:
        'Ao começar, fica guardado o que veem hoje, para a próxima revisão marcar o que é novo.',
      pending: 'Em aberto da última vez',
      carried: 'transitada',
      decisions: 'Decisões',
      noDecisions: 'Ainda sem decisões.',
      decisionPlaceholder: 'O que combinaram fazer?',
      add: 'Adicionar',
      remove: (text: string) => `Remover “${text}”`,
      notes: 'Notas',
      notesPlaceholder: 'O que se destacou e o que conversaram',
      saving: 'A guardar…',
      saved: 'Guardado',
      saveFailed: 'Não foi possível guardar. Tente de novo.',
      markReviewed: 'Marcar como revista',
      reviewedOn: (date: string) => `Revista em conjunto a ${date}`,
      reopen: 'Reabrir',
      held: (date: string) => `Revisão de ${date}`,
      earlier: 'Antes este mês',
      none: 'Ainda sem revisões este mês.',
      open: 'por rever',
    },
    fresh: {
      badge: 'Novo',
      since: (date: string, count: number) =>
        count === 0
          ? `Nada de novo desde a revisão de ${date}`
          : count === 1
            ? `1 movimento novo desde a revisão de ${date}`
            : `${count} movimentos novos desde a revisão de ${date}`,
      title: (date: string) => `Novo desde ${date}`,
      onlyNew: 'Só o que é novo',
      noneNew: 'Nada de novo aqui desde a última revisão.',
    },
    insight: {
      category_over: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} está ${f.money(num(p.over))} acima do orçamento (${f.money(num(p.spent))} de ${f.money(num(p.reference))}).`,
      category_near: (p: InsightParams) =>
        `${str(p.category)} já usou ${num(p.share)}% do orçamento e faltam ${num(p.daysLeft)} dias.`,
      category_above_average: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} está ${num(p.share)}% acima do habitual a esta altura (${f.money(num(p.spent))} vs ${f.money(num(p.average))}).`,
      spending_above_average: (p: InsightParams, f: InsightFormat) =>
        num(p.closed) === 1
          ? `As despesas deste mês, ${f.money(num(p.projected))}, ficaram acima da média de ${f.money(num(p.average))}.`
          : `A este ritmo o mês fecha perto de ${f.money(num(p.projected))}, acima da média de ${f.money(num(p.average))}.`,
      recurring_new: (p: InsightParams, f: InsightFormat) =>
        `Nova cobrança recorrente: ${str(p.payee)}, ${f.money(num(p.amount))} por mês.`,
      recurring_price_changed: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} passou de ${f.money(num(p.from))} para ${f.money(num(p.to))}.`,
      recurring_missing: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} (${f.money(num(p.amount))}) costuma cobrar por volta do dia ${num(p.usualDay)} e ainda não cobrou.`,
      large_transaction: (p: InsightParams, f: InsightFormat) =>
        `${f.money(num(p.amount))} em ${str(p.payee)} a ${f.date(str(p.date))}: cerca de ${num(p.multiple)}× uma despesa típica de ${str(p.category) || 'essa categoria'}.`,
      income_down: (p: InsightParams, f: InsightFormat) =>
        `Os rendimentos ficaram ${num(p.share)}% abaixo da média (${f.money(num(p.income))} vs ${f.money(num(p.average))}).`,
      uncategorised: (p: InsightParams, f: InsightFormat) =>
        num(p.count) === 1
          ? `1 movimento (${f.money(num(p.amount))}) ainda não tem categoria. Classifiquem-no no Actual para os totais ficarem completos.`
          : `${num(p.count)} movimentos (${f.money(num(p.amount))}) ainda não têm categoria. Classifiquem-nos no Actual para os totais ficarem completos.`,
      best_savings_rate: (p: InsightParams) =>
        `A melhor taxa de poupança em ${num(p.months)} meses: ${num(p.share)}%.`,
      under_budget: (p: InsightParams, f: InsightFormat) =>
        `Fecharam o mês ${f.money(num(p.saved))} abaixo do orçamento.`,
    },
  },
};
