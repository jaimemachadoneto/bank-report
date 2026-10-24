import { num, str, type InsightFormat, type InsightParams } from './insight-params.js';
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
    dismiss: 'Descartar',
  },

  backups: {
    title: 'Copias de seguridad',
    open: 'Copias',
    intro:
      'Cada d\u00eda se escribe una copia coherente de la base de datos de esta aplicaci\u00f3n, para que la instant\u00e1nea del volumen capture algo \u00edntegro y no una base de datos a medio escribir.',
    empty: 'A\u00fan no se ha hecho ninguna copia.',
    runNow: 'Copiar ahora',
    backedUp: 'Copia hecha',
    running: 'Copiando',
    download: 'Descargar',
    restore: 'Restaurar',
    kind: {
      database: 'Base de datos',
      'actual-cache': 'Cach\u00e9 de Actual',
      replaced: 'Sustituida por una restauraci\u00f3n',
    },
    cacheHint:
      'Esto se desempaqueta a mano. Borrar /data/actual vuelve a descargar el presupuesto.',
    now: 'Ahora',
    counts: (files: number, transactions: number) =>
      `${files} ${files === 1 ? 'extracto' : 'extractos'}, ${transactions} ${transactions === 1 ? 'movimiento' : 'movimientos'}`,
    pushed: (n: number) => `${n} ya enviados a Actual`,
    uploadTitle: 'Restaurar desde un archivo',
    uploadHint: 'Una base de datos descargada de aqu\u00ed, o guardada en otro sitio.',
    uploadChoose: 'Elegir un archivo',
    pendingTitle: 'Hay una restauraci\u00f3n esperando tu confirmaci\u00f3n',
    pendingFrom: (source: string) => `Desde ${source}`,
    pendingNothingChanged: 'Todav\u00eda no ha cambiado nada.',
    pendingAfter: 'Despu\u00e9s de restaurar',
    pendingKept:
      'La aplicaci\u00f3n se reinicia para aplicarlo. La base de datos actual se guarda como copia, as\u00ed que se puede deshacer.',
    confirm: 'Restaurar y reiniciar',
    cancel: 'Cancelar',
    confirmed:
      'Reiniciando para aplicar la restauraci\u00f3n. Recarga la p\u00e1gina en un momento.',
    refused: {
      not_a_database: 'Ese archivo no es una base de datos SQLite.',
      corrupt: 'SQLite indica que este archivo est\u00e1 da\u00f1ado.',
      wrong_schema:
        'Esa base de datos no viene de esta aplicaci\u00f3n, o viene de una versi\u00f3n m\u00e1s nueva.',
      none_staged: 'No hay nada esperando a restaurarse.',
      not_found: 'Esa copia ya no est\u00e1.',
    },
    failed: 'No ha funcionado.',
  },

  layout: {
    title: 'Confirma las columnas',
    body: 'Ning\u00fan formato de banco conocido encaj\u00f3 con este archivo, as\u00ed que las columnas se han adivinado. Conf\u00edrmalas una vez y todos los archivos de este banco se leer\u00e1n igual, incluido este.',
    open: 'Confirmar las columnas',
    sheet: (name: string) => `Hoja "${name}"`,
    truncated: 'Se muestran solo las primeras filas.',
    column: (n: number) => `Columna ${n + 1}`,
    roles: {
      booked: 'Fecha',
      value: 'Fecha valor',
      concept: 'Concepto',
      amount: 'Importe',
      debit: 'Cargo',
      credit: 'Abono',
      balance: 'Saldo',
    },
    unused: 'Sin usar',
    labelLabel: 'Nombra este formato',
    labelHint: 'Opcional. Se muestra donde aparezca esta confirmaci\u00f3n.',
    needsDateAndAmount:
      'Hace falta una columna de fecha y o bien un importe, o bien cargo y abono.',
    apply: 'Confirmar y volver a leer',
    applying: 'Leyendo de nuevo',
    downloadOriginal: 'Descargar el original',
    refused: {
      not_found: 'Ese archivo ya no est\u00e1.',
      not_parsed: 'Este archivo no se ha le\u00eddo lo suficiente como para asignarle columnas.',
      no_original:
        'El archivo original ya no se conserva, as\u00ed que no se puede volver a leer. La pr\u00f3xima subida de este formato usar\u00e1 las columnas que confirmes.',
      already_pushed:
        'Parte de este archivo ya est\u00e1 en Actual, as\u00ed que no se puede volver a leer desde cero.',
    },
    applied: 'Le\u00eddo de nuevo con tus columnas',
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

  upload: {
    imported: (filename: string, rows: number) =>
      `${filename}: ${rows} ${rows === 1 ? 'movimiento leído' : 'movimientos leídos'}.`,
    needsAccount: (filename: string) => `${filename}: leído, falta que digas de quién es.`,
    duplicate: (filename: string, previous: string) =>
      filename === previous
        ? `${filename} ya se había importado. No ha cambiado nada.`
        : `${filename} es el mismo archivo que ${previous}, ya importado. No ha cambiado nada.`,
    parseFailed: (filename: string) => `${filename} no se ha podido leer. Ábrelo para ver por qué.`,
    failed: (filename: string, reason: string) => `${filename} no se ha importado: ${reason}`,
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
    title: 'Traspasos entre tus cuentas',
    intro:
      'Son las dos caras de un mismo movimiento entre dos de tus propias cuentas. Al enviarlos, cada pareja pasa a ser un único traspaso en Actual en lugar de dos movimientos sin relación.',
    toAccount: (account: string) => `a ${account}`,
    pairedWith: (amount: string, filename: string, date: string) =>
      `Emparejado con ${amount} en ${filename} del ${date}.`,
    waiting: (account: string) =>
      `El extracto de ${account} aún no se ha subido. Este movimiento se envía igualmente: no se retiene nada.`,
    beyondWindow: (days: number) =>
      `Hay ${days} días entre ambos, más de los 7 que Actual comprueba, así que enviar los dos crearía dos movimientos en lugar de uno.`,
    linked: 'Esto es un traspaso en Actual.',
    linkedOn: (date: string) => `Enlazado el ${date}.`,
    willLink: 'Pasará a ser un traspaso en cuanto se hayan enviado las dos caras.',
    link: 'Convertir en traspaso',
    linking: 'Enlazando',
    linkHint:
      'Las dos caras están en Actual. Enlazarlas modifica esos dos movimientos y no crea ninguno: cada uno toma al otro como beneficiario y Actual borra su categoría, como en cualquier traspaso. La nota de este extracto se conserva en ambos.',
    linkFailed: 'Actual no ha convertido esta pareja en un traspaso.',
    refused: {
      missing_transaction: 'Uno de los dos movimientos ya no está en Actual.',
      already_transfer: 'Actual ya tiene esta pareja como un traspaso.',
      reconciled: 'Uno de los dos movimientos está conciliado, así que Actual no lo modificará.',
      account_mismatch: 'Uno de los dos movimientos se ha movido a otra cuenta.',
      amounts_not_opposite: 'Los dos importes ya no son exactamente opuestos.',
      no_transfer_payee: 'Actual no tiene beneficiario de traspaso para una de las dos cuentas.',
    },
    ruleTitle: 'Mientras tanto, esta regla en Actual hace lo mismo',
    ruleCondition: (token: string) => `Si el beneficiario importado contiene "${token}"`,
    ruleAction: (account: string) => `entonces asignar beneficiario ${account}`,
    ruleWhy:
      'La regla se aplica en cada importación a partir de entonces, así que un traspaso cuyo otro extracto nunca llegue aquí también pasa a serlo.',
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
    willLink: 'se unirán como traspasos entre tus propias cuentas',
    linkHint:
      'Las dos caras están en Actual, así que cada pareja pasa a ser un traspaso en lugar de dos movimientos. No se crea nada nuevo: los dos movimientos se enlazan, cada uno toma al otro como beneficiario y Actual borra su categoría, como en cualquier traspaso.',
    mergeHint:
      'Actual busca siete días a cada lado, más que esta aplicación, así que reconoce algunas filas como suyas. Fusionar actualiza el movimiento existente en lugar de crear uno segundo.',
    nothing: 'No queda nada por enviar.',
    confirm: (n: number) => `Enviar ${n}`,
    sending: 'Enviando',
    cancel: 'Cancelar',
    done: (added: number, merged: number) =>
      `Enviado: ${added} añadidos y ${merged} fusionados con movimientos existentes.`,
    linked: (n: number) =>
      `${n} ${n === 1 ? 'pareja se ha unido' : 'parejas se han unido'} en un traspaso entre tus cuentas.`,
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

  report: {
    open: 'Revisión',
    title: 'Revisión',
    dayOf: (day: number, total: number) => `Día ${day} de ${total}`,
    closed: 'Mes cerrado',
    previous: 'Mes anterior',
    next: 'Mes siguiente',
    refresh: 'Actualizar',
    refreshed: 'Al día con Actual',
    loadFailed: 'No se pudo generar el informe.',
    dataReady: {
      title: '¿Están los datos al día?',
      allCurrent: 'Todas las cuentas están al día',
      upTo: (date: string) => `hasta el ${date}`,
      noData: 'sin movimientos',
      behind: (days: number) => `${days} días de retraso`,
      uncategorised: (count: number) => `${count} sin categoría`,
      addStatements: 'Añadir extractos',
    },
    hero: {
      saved: 'Ahorrado hasta hoy',
      savedClosed: 'Ahorrado este mes',
      income: 'Ingresos',
      spent: 'Gastado',
      ofReference: (amount: string) => `de ${amount} presupuestados`,
      ofAverage: (amount: string, months: number) =>
        `de ${amount}, tu media de ${months === 1 ? 'el último mes' : `${months} meses`}`,
      expected: (amount: string) => `Un mes típico lleva ${amount} gastados a estas alturas`,
      vsLastMonth: 'vs el mismo día del mes pasado',
      vsAverage: 'vs la media',
      savingsRate: 'Tasa de ahorro',
      projected: (amount: string) => `Rumbo a ${amount} este mes`,
      averageReference: (months: number) =>
        months === 0
          ? 'Actual no tiene importes presupuestados para este mes y aún no hay un mes completo con el que comparar.'
          : `Actual no tiene importes presupuestados para este mes, así que cada categoría se compara con su media de ${months === 1 ? 'el último mes completo' : `los últimos ${months} meses completos`}.`,
    },
    sections: {
      totals: 'Ingresos y gastos',
      insights: 'Lo más destacado',
      budget: 'Presupuesto vs real',
      moves: 'Movimientos entre sobres',
      whereItWent: 'En qué se fue',
      pace: 'Ritmo de gasto',
      trend: 'Últimos 12 meses',
      saved: 'Ahorro de cada mes',
      merchants: 'Comercios principales',
      recurring: 'Cargos recurrentes',
      largest: 'Mayores gastos',
      accounts: 'Cuentas y patrimonio',
    },
    pace: {
      actual: 'Este mes',
      typical: 'Mes típico',
      budget: 'Presupuesto',
      projection: 'Proyección',
      day: (day: number) => `Día ${day}`,
    },
    trend: { income: 'Ingresos', spending: 'Gastos', saved: 'Ahorrado' },
    status: {
      over: 'Por encima',
      near: 'Casi agotado',
      ahead: 'Gasto rápido',
      ok: 'En línea',
      unbudgeted: 'Sin presupuesto',
      idle: 'Sin gasto',
    },
    recurring: {
      charged: 'Cobrado',
      price_changed: 'Precio cambiado',
      upcoming: 'Pendiente',
      missing: 'Aún no cobrado',
      new: 'Nuevo',
      usualDay: (day: number) => `suele ser el día ${day}`,
    },
    table: {
      show: 'Tabla',
      hide: 'Gráfico',
      day: 'Día',
      category: 'Categoría',
      month: 'Mes',
      spent: 'Gastado',
      reference: 'Presupuesto',
      remaining: 'Queda',
      share: 'Parte',
    },
    left: (amount: string) => `quedan ${amount}`,
    over: (amount: string) => `${amount} por encima`,
    lastMonth: (amount: string) => `mes pasado ${amount}`,
    count: (n: number) => (n === 1 ? '1 pago' : `${n} pagos`),
    uncategorised: 'Sin categoría',
    groupFigures: (spent: string, reference: string) => `${spent} de ${reference} presupuestados`,
    groupFiguresAverage: (spent: string, reference: string) => `${spent} de ${reference} de media`,
    discrepancy: (names: string) =>
      `Estas categorías suman distinto aquí que en Actual, así que sus cifras siguen a Actual: ${names}. Es un error, avísanos.`,
    envelope: {
      toBudget: 'Por presupuestar',
      assigned: 'Asignado este mes',
      carriedIn: 'Arrastrado del mes anterior',
      available: 'Queda en los sobres',
      overspent: (n: number) =>
        n === 1 ? '1 sobre está en negativo' : `${n} sobres están en negativo`,
      carried: (amount: string) => `${amount} arrastrados`,
      moved: (amount: string) => `${amount} movidos`,
    },
    moves: {
      toBudget: 'Por presupuestar',
      overbudgeted: 'Sobrepresupuestado',
      unknown: (name: string) => `${name} (ya no es una categoría)`,
      none: 'Este mes no se ha movido dinero entre sobres.',
      source:
        'Sacado de las líneas que Actual añade a la nota del presupuesto del mes al usar Transferir o Cubrir gasto excesivo. Escribir otro importe en una categoría no deja esa línea.',
      net: 'Neto por categoría',
    },
    uncategorisedNote: 'No cuenta como ingreso ni gasto hasta que tenga categoría',
    other: 'Otros',
    total: 'Total',
    noInsights: 'Nada fuera de lo normal este mes.',
    noSpending: 'Todavía no hay gastos este mes.',
    netWorth: 'Patrimonio',
    offBudget: 'fuera de presupuesto',
    showMore: 'Ver vistas de 12 meses',
    showLess: 'Ocultar vistas de 12 meses',
    print: 'Imprimir',
    printTitle: (month: string) => `Informe mensual · ${month}`,
    asOf: (date: string) => `A ${date}`,
    printed: (date: string) => `Impreso el ${date}`,
    mode: {
      running: (day: number, total: number) => `Mes en curso · día ${day} de ${total}`,
      closed: 'Mes cerrado',
    },
    budgetStatus: {
      title: 'Estado del presupuesto',
      spentOf: (amount: string) => `gastado de ${amount} presupuestados`,
      spentOfAverage: (amount: string) => `gastado de ${amount}, tu mes medio`,
      planByToday: 'Plan a hoy',
      verdict: {
        on_plan: 'Según el plan',
        ahead: 'Por encima del plan',
        under: 'Por debajo del plan',
        over: 'Presupuesto superado',
        no_budget: 'Sin presupuesto',
      },
      vsPlanMore: (amount: string) => `${amount} más que el plan a hoy`,
      vsPlanLess: (amount: string) => `${amount} menos que el plan a hoy`,
      left: 'Queda por gastar',
      perDay: (amount: string, days: number) =>
        days === 1 ? `${amount} para el último día` : `${amount} al día durante ${days} días`,
      overBy: 'Por encima del presupuesto en',
      projected: 'Previsión de cierre',
      projectedOver: (amount: string) => `${amount} por encima del presupuesto`,
      projectedUnder: (amount: string) => `${amount} por debajo del presupuesto`,
      finishedUnder: 'Cerró por debajo del presupuesto en',
      savingsRate: 'Tasa de ahorro',
      noRate: 'aún sin ingresos',
    },
    kpi: {
      income: 'Ingresos',
      spending: 'Gastos',
      net: 'Ahorrado',
      vsLastMonth: 'vs mes anterior',
      vsSameDay: 'vs mismo día del mes anterior',
      vsAverage: 'vs media',
    },
    staleAccounts: (n: number) =>
      n === 1
        ? 'A 1 cuenta le pueden faltar extractos'
        : `A ${n} cuentas les pueden faltar extractos`,
    col: {
      category: 'Categoría',
      budgeted: 'Presupuestado',
      carriedIn: 'Arrastrado',
      assigned: 'Asignado',
      average: 'Media',
      spent: 'Gastado',
      left: 'Queda',
      progress: 'Progreso',
      status: 'Estado',
      trend: '12 meses',
      payee: 'Beneficiario',
      total: 'Total',
      lastMonth: 'Mes anterior',
      date: 'Fecha',
      amount: 'Importe',
      usual: 'Habitual',
      thisMonth: 'Este mes',
      account: 'Cuenta',
      start: 'Inicio de mes',
      end: 'Ahora',
      change: 'Cambio',
      month: 'Mes',
    },
    byGroup: 'Por grupo',
    checkin: {
      title: 'Nuestras notas',
      start: 'Empezar revisión',
      startHint:
        'Al empezarla se guarda lo que veis hoy, para que la próxima revisión marque lo nuevo.',
      pending: 'Pendiente de la última vez',
      carried: 'arrastrada',
      decisions: 'Decisiones',
      noDecisions: 'Aún no hay decisiones.',
      decisionPlaceholder: '¿Qué habéis acordado hacer?',
      add: 'Añadir',
      remove: (text: string) => `Quitar «${text}»`,
      notes: 'Notas',
      notesPlaceholder: 'Lo que destacó y de qué habéis hablado',
      saving: 'Guardando…',
      saved: 'Guardado',
      saveFailed: 'No se pudo guardar. Inténtalo de nuevo.',
      markReviewed: 'Marcar como revisada',
      reviewedOn: (date: string) => `Revisada juntos el ${date}`,
      reopen: 'Reabrir',
      held: (date: string) => `Revisión del ${date}`,
      earlier: 'Antes este mes',
      none: 'Aún no hay revisiones este mes.',
      open: 'sin revisar',
    },
    fresh: {
      badge: 'Nuevo',
      since: (date: string, count: number) =>
        count === 0
          ? `Nada nuevo desde la revisión del ${date}`
          : count === 1
            ? `1 movimiento nuevo desde la revisión del ${date}`
            : `${count} movimientos nuevos desde la revisión del ${date}`,
      title: (date: string) => `Nuevo desde el ${date}`,
      onlyNew: 'Solo lo nuevo',
      noneNew: 'Nada nuevo aquí desde la última revisión.',
    },
    insight: {
      category_over: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} supera el presupuesto en ${f.money(num(p.over))} (${f.money(num(p.spent))} de ${f.money(num(p.reference))}).`,
      category_near: (p: InsightParams) =>
        `${str(p.category)} ha usado el ${num(p.share)}% de su presupuesto y quedan ${num(p.daysLeft)} días.`,
      category_above_average: (p: InsightParams, f: InsightFormat) =>
        `${str(p.category)} va un ${num(p.share)}% por encima de lo habitual a estas alturas (${f.money(num(p.spent))} vs ${f.money(num(p.average))}).`,
      spending_above_average: (p: InsightParams, f: InsightFormat) =>
        num(p.closed) === 1
          ? `El gasto de este mes, ${f.money(num(p.projected))}, superó la media de ${f.money(num(p.average))}.`
          : `A este ritmo el mes acabará en torno a ${f.money(num(p.projected))}, por encima de la media de ${f.money(num(p.average))}.`,
      recurring_new: (p: InsightParams, f: InsightFormat) =>
        `Nuevo cargo recurrente: ${str(p.payee)}, ${f.money(num(p.amount))} al mes.`,
      recurring_price_changed: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} ha pasado de ${f.money(num(p.from))} a ${f.money(num(p.to))}.`,
      recurring_missing: (p: InsightParams, f: InsightFormat) =>
        `${str(p.payee)} (${f.money(num(p.amount))}) suele cobrar hacia el día ${num(p.usualDay)} y aún no lo ha hecho.`,
      large_transaction: (p: InsightParams, f: InsightFormat) =>
        `${f.money(num(p.amount))} en ${str(p.payee)} el ${f.date(str(p.date))}: unas ${num(p.multiple)} veces un gasto típico de ${str(p.category) || 'esa categoría'}.`,
      income_down: (p: InsightParams, f: InsightFormat) =>
        `Los ingresos fueron un ${num(p.share)}% inferiores a la media (${f.money(num(p.income))} vs ${f.money(num(p.average))}).`,
      uncategorised: (p: InsightParams, f: InsightFormat) =>
        num(p.count) === 1
          ? `1 movimiento (${f.money(num(p.amount))}) aún no tiene categoría. Clasifícalo en Actual para que los totales estén completos.`
          : `${num(p.count)} movimientos (${f.money(num(p.amount))}) aún no tienen categoría. Clasifícalos en Actual para que los totales estén completos.`,
      best_savings_rate: (p: InsightParams) =>
        `La mejor tasa de ahorro en ${num(p.months)} meses: ${num(p.share)}%.`,
      under_budget: (p: InsightParams, f: InsightFormat) =>
        `Cerrasteis el mes ${f.money(num(p.saved))} por debajo del presupuesto.`,
    },
  },
};
