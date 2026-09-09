import type { Messages } from './en.js';

export const es: Messages = {
  locale: 'es-ES',
  languageName: 'Español',

  app: {
    name: 'Bank Report',
    back: 'Extractos',
    addStatement: 'Añadir extracto',
    processing: 'Procesando',
    uploadFailed: 'No se pudo subir el archivo.',
    language: 'Idioma',
  },

  inbox: {
    pending: 'Pendientes',
    history: 'Historial',
    emptyTitle: 'Aún no hay extractos',
    emptyBody:
      'Arrastra un archivo .xls de tu banco a cualquier parte de la página. Nada llega a Actual hasta que tú lo apruebes.',
    chooseFile: 'Elegir archivo',
    dropHint: 'Arrastra aquí tus extractos',
    dropHintAction: 'o elige un archivo',
    dropOverlayTitle: 'Suelta el extracto',
    dropOverlayBody: 'Archivos .xls exportados de tu banco',
    openFile: (filename: string) => `Abrir ${filename}`,
  },

  statement: {
    noAccount: 'Sin cuenta',
    noAccountAssigned: 'Sin cuenta asignada',
    movements: (n: number) => `${n} movimientos`,
    alreadyInActual: (n: number) => `${n} ya en Actual`,
    toReview: (n: number) => `${n} a revisar`,
    newCount: 'nuevos',
  },

  file: {
    metricMovements: 'Movimientos',
    metricInActual: 'Ya en Actual',
    metricNew: 'Nuevos',
    metricReview: 'A revisar',
    send: (n: number) => `Enviar ${n} a Actual`,
    recheck: 'Volver a comprobar',
    blockedByWarning: 'Hay un aviso que impide enviar',
    nothingNew: 'No hay movimientos nuevos',
    parseFailedTitle: 'No se pudo leer este archivo',
    parseFailedBody:
      'No se ha encontrado una fila de cabecera que nombre las columnas de fecha e importe. Comprueba que sea un extracto de movimientos y no un resumen.',
    readingNotes: 'Notas de lectura',
    discarded: (n: number) => `Filas descartadas (${n})`,
    discardedBody:
      'Nada desaparece en silencio: cada fila que no se importa aparece con su motivo.',
    row: (n: number) => `fila ${n}`,
    show: 'Ver',
    hide: 'Ocultar',
  },

  row: {
    skip: 'Omitir',
    include: 'Incluir',
    excluded: 'No se enviará',
    skipTitle: (payee: string) => `Dejar "${payee}" fuera del envío`,
    includeTitle: (payee: string) => `Enviar "${payee}" después de todo`,
  },

  transfers: {
    title: 'Posibles traspasos',
    intro:
      'Parecen movimientos entre dos de tus propias cuentas. Actual los registra como dos movimientos separados salvo que los conviertas en un traspaso.',
    toAccount: (account: string) => `a ${account}`,
    pairedWith: (amount: string, filename: string, date: string) =>
      `Emparejado con ${amount} en ${filename} del ${date}.`,
    waiting: (account: string) =>
      `El extracto de ${account} aún no se ha subido. Este movimiento se envía igualmente: no se retiene nada.`,
    beyondWindow: (days: number) =>
      `Hay ${days} días entre ambos, más de los 7 que Actual comprueba, así que enviar los dos crearía dos movimientos en lugar de uno.`,
    ruleTitle: 'Para convertirlo en traspaso, añade esta regla en Actual',
    ruleCondition: (token: string) => `Si el beneficiario importado contiene "${token}"`,
    ruleAction: (account: string) => `entonces asignar beneficiario ${account}`,
    ruleWhy:
      'La regla se aplica en cada importación a partir de entonces, así que esto pasa a ser un traspaso real y lo sigue siendo.',
  },

  table: {
    caption: 'Movimientos del extracto',
    date: 'Fecha',
    concept: 'Concepto',
    amount: 'Importe',
    balance: 'Saldo',
    status: 'Estado',
    empty: 'Este archivo no tiene movimientos.',
    comparedWith: 'Comparado con lo que hay en Actual',
    noConcept: 'sin concepto',
  },

  fileStatus: {
    uploaded: 'Subido',
    parsed: 'Leído',
    parse_failed: 'No se pudo leer',
    duplicate: 'Duplicado',
    needs_account: 'Falta la cuenta',
    account_resolved: 'Cuenta asignada',
    matched: 'Listo para enviar',
    pushing: 'Enviando',
    consolidated: 'Consolidado',
    partially_pushed: 'Enviado a medias',
    push_failed: 'Fallo al enviar',
  },

  matchState: {
    pending: 'Sin comprobar',
    already_pushed: 'Ya enviado',
    matched: 'En Actual',
    ambiguous: 'Revisar',
    unmatched: 'Nuevo',
  },

  discardReason: {
    BLANK: 'Fila vacía',
    REPEATED_HEADER: 'Cabecera repetida',
    FOOTER_TOTAL: 'Fila de totales',
    NO_DATE: 'Sin fecha legible',
    NO_AMOUNT: 'Sin importe legible',
  },

  needsAccount: {
    title: 'Elige la cuenta de este extracto',
    reason: {
      no_evidence:
        'El archivo no trae ningún identificador y ninguno de sus movimientos coincide con lo que ya hay en el presupuesto.',
      below_threshold:
        'Hay indicios, pero ninguno lo bastante fuerte para asignar la cuenta sin riesgo de equivocarse.',
      ambiguous: 'Dos cuentas encajan casi igual de bien.',
      currency_mismatch: 'La moneda del extracto no coincide con la del presupuesto.',
    },
    candidates: 'Cuentas candidatas',
    assignTo: 'Asignar a',
    choosePlaceholder: 'Elige una cuenta…',
    assign: 'Asignar cuenta',
    assigning: 'Asignando',
    remember: 'Recordar para futuros archivos de este banco',
    rememberHint:
      'Se guardará el formato del archivo y cualquier IBAN o tarjeta que contenga. Puedes borrarlo después.',
    cardWarning: (accountName: string) =>
      `Vas a asignar un extracto de tarjeta a ${accountName}, que no parece una cuenta de tarjeta. Si esa cuenta ya recibe los recibos de la tarjeta, los importes se contarían dos veces.`,
  },

  login: {
    subtitle: 'Inicia sesión para continuar.',
    password: 'Contraseña',
    signIn: 'Entrar',
    signingIn: 'Entrando',
    signOut: 'Salir',
    failed: 'Esa contraseña no es correcta.',
    expired: 'Tu sesión ha terminado. Vuelve a entrar.',
  },

  push: {
    title: 'Enviar a Actual',
    preparing: 'Consultando a Actual qué hará',
    willAdd: 'se añadirán como movimientos nuevos',
    willMerge: 'se fusionarán con movimientos que Actual ya tiene',
    mergeHint:
      'Actual busca siete días a cada lado, más que esta aplicación, así que reconoce algunas filas como suyas. Fusionar actualiza el movimiento existente en lugar de crear uno segundo.',
    nothing: 'No queda nada por enviar.',
    confirm: (n: number) => `Enviar ${n}`,
    sending: 'Enviando',
    cancel: 'Cancelar',
    done: (added: number, merged: number) =>
      `Enviado: ${added} añadidos y ${merged} fusionados con movimientos existentes.`,
    partial: (failed: number) =>
      `${failed} ${failed === 1 ? 'movimiento no llegó' : 'movimientos no llegaron'}. No se ha duplicado nada: comprueba contra Actual y vuelve a enviar.`,
    verify: 'Comprobar contra Actual',
    verifying: 'Comprobando',
    verified: (confirmed: number, reopened: number) =>
      reopened === 0
        ? `Actual tiene los ${confirmed}. No queda nada por enviar.`
        : `Actual tiene ${confirmed}; faltan ${reopened} por enviar.`,
    refused: {
      no_account: 'Asigna una cuenta antes de enviar.',
      blocked_by_diagnostic: 'Un aviso de arriba bloquea el envío.',
      push_in_progress: 'Ya hay un envío en curso para este archivo.',
      not_found: 'Este archivo ya no existe.',
      run_not_found: 'No hay ningún envío que comprobar.',
    },
  },

  diagnostics: {
    PHANTOM_ROWS_TRIMMED: (declared: number, actual: number) =>
      `La hoja declaraba ${declared} filas pero solo ${actual} tienen datos. Se han ignorado ${declared - actual} filas fantasma.`,
    DUPLICATE_ROW_GROUP: (count: number, date: string, amount: string) =>
      `${count} movimientos idénticos el ${date} por ${amount}. Cada uno cuenta como una transacción distinta.`,
    BALANCE_CHAIN_BROKEN: (mismatches: number, links: number) =>
      `El saldo no cuadra: ${mismatches} de ${links} enlaces no encajan. No se puede enviar hasta revisarlo.`,
    NO_BALANCE_COLUMN:
      'Este extracto no trae columna de saldo, así que no se ha podido verificar la continuidad.',
    GENERIC_PROFILE_USED:
      'No hay un formato conocido para este banco. Las columnas se han deducido de la cabecera: confírmalas una vez y se recordarán.',
    CARD_INTO_ACCOUNT_WARNING:
      'Este extracto de tarjeta se va a asignar a una cuenta que ya recibe los recibos de la tarjeta. Los importes se contarían dos veces.',
    AMBIGUOUS_ACCOUNT: 'Varias cuentas encajan igual de bien con este extracto.',
  },

  explain: {
    alreadyPushedTitle: 'Ya enviado desde aquí',
    alreadyPushedBody:
      'Esta app ya envió esta línea a Actual en una ocasión anterior, así que no se volverá a enviar.',
    certainTitle: 'Identificado con certeza',
    certainBody:
      'Esta línea lleva el identificador que esta app le puso, y ese mismo identificador existe ya en Actual. No hay ninguna duda.',
    acceptedTitle: (pct: string) => `Coincidencia aceptada (${pct})`,
    acceptedDetail: (dayPhrase: string, conceptPct: string) =>
      `Mismo importe exacto y ${dayPhrase}, con un concepto que se parece un ${conceptPct}.`,
    acceptedFallback: 'Coincide con un movimiento que ya está en el presupuesto.',
    acceptedClear: (threshold: string, marginPct: string) =>
      `Supera el ${threshold} necesario y saca ${marginPct} al siguiente candidato.`,
    acceptedAlone: (threshold: string) =>
      `Supera el ${threshold} necesario y no hay ningún otro candidato con el que confundirse.`,
    ambiguousTitle: 'Por qué es dudoso',
    ambiguousTie: (count: number, best: string, runnerUp: string) =>
      `Hay ${count} movimientos en Actual que encajan casi igual de bien (${best} y ${runnerUp}).`,
    ambiguousTieDetail: (margin: string) =>
      `Se llevan menos de ${margin} entre ellos, así que elegir uno sería adivinar. Preferimos preguntarte antes que enlazar mal.`,
    ambiguousLow: (best: string, threshold: string) =>
      `El mejor candidato llega al ${best}, por debajo del ${threshold} que exigimos para darlo por bueno.`,
    ambiguousWeakConcept: (dayPhrase: string) =>
      `El importe y la fecha cuadran (${dayPhrase}), pero el concepto apenas se parece: podría ser otro movimiento distinto por la misma cantidad.`,
    ambiguousModerate:
      'Los indicios apuntan en la buena dirección, pero no lo bastante para decidirlo solo.',
    ambiguousNotSent: 'No se enviará hasta que lo confirmes.',
    newTitle: 'Por qué es nuevo',
    newNoCandidates: (days: number) =>
      `No hay en Actual ningún movimiento por este importe exacto dentro de ${days} días de esta fecha.`,
    newWeak: (count: number, best: string, floor: string) =>
      `Se ha mirado ${count === 1 ? 'un candidato' : `${count} candidatos`}, pero el mejor se queda en ${best}, por debajo del ${floor} mínimo.`,
    newAmountOnly: 'Coincide el importe, pero el concepto no tiene nada que ver.',
    newNoResemblance: 'No hay parecido suficiente para considerarlo el mismo movimiento.',
    newWillSend: 'Se enviará como movimiento nuevo.',
    pendingTitle: 'Sin comprobar todavía',
    pendingBody:
      'Hasta que este archivo no tenga una cuenta asignada no se puede comparar contra Actual.',
    sameDay: 'el mismo día',
    daysAfter: (n: number) => `${n} ${n === 1 ? 'día' : 'días'} después en Actual`,
    daysBefore: (n: number) => `${n} ${n === 1 ? 'día' : 'días'} antes en Actual`,
    fileNoEvidenceTitle: 'Por qué falta la cuenta',
    fileNoEvidence: [
      'El archivo no trae IBAN ni número de tarjeta, y su saldo inicial no cuadra con ninguna cuenta.',
      'Además, ninguno de sus movimientos aparece ya en el presupuesto, así que no hay nada por donde deducirla.',
      'Elige la cuenta una vez y se recordará para los próximos archivos de este banco.',
    ],
    fileBelowThreshold: (accountName: string, pct: string) =>
      `La mejor candidata es "${accountName}" con un ${pct} de confianza, por debajo del 65% necesario para asignarla sola.`,
    fileBelowThresholdFallback: 'Hay indicios, pero ninguno suficientemente fuerte.',
    fileBelowThresholdWhy:
      'Antes que arriesgarse a meter los movimientos en la cuenta equivocada, se para y te pregunta.',
    fileAmbiguous: (a: string, pctA: string, b: string, pctB: string) =>
      `"${a}" (${pctA}) y "${b}" (${pctB}) encajan casi igual de bien.`,
    fileAmbiguousFallback: 'Dos cuentas encajan igual de bien.',
    fileAmbiguousWhy: 'La diferencia entre ambas es demasiado pequeña para decidir sin adivinar.',
    fileCurrencyMismatch: 'La moneda del extracto no coincide con la del presupuesto.',
    fileParseFailedTitle: 'Por qué no se pudo leer',
    fileParseFailed: [
      'No se ha encontrado ninguna fila de cabecera que nombre las columnas de fecha e importe.',
      'Comprueba que sea un extracto de movimientos y no un resumen o un informe.',
    ],
    fileReadyTitle: 'Listo para enviar',
    fileReadyCompared: (accountName: string) =>
      `Se ha comparado cada línea contra "${accountName}".`,
    fileReadyCounts: (matched: number, newCount: number) =>
      `${matched} ya estaban en el presupuesto y ${newCount} son nuevas.`,
    fileReadyAmbiguous: (n: number) =>
      `${n === 1 ? 'Queda 1 línea dudosa' : `Quedan ${n} líneas dudosas`} que no se enviarán hasta que las revises.`,
    fileReadyNoAmbiguous: 'No hay ninguna línea dudosa.',
  },
};
