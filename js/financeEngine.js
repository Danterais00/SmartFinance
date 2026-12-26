import { state, CUENTAS_OPERATIVAS, CUENTAS_COMITENTES, CUENTAS_TARJETAS, resolveCategoryNature, formatUSD, getLocalDateString } from './state.js?v=9.24';
import { TIPO_CAMBIO_PRESUPUESTO } from './supabaseClient.js?v=9.24';

/**
 * Generador estándar de UUID v4 compatible al 100% con el tipo de datos UUID de PostgreSQL.
 * Cumple estrictamente con la especificación RFC 4122 (formato 8-4-4-4-12 hex).
 */
/**
 * Regla unificada de conversión a pesos (ARS) a partir de un movimiento.
 */
export function convertTransactionToARS(tx) {
    if (!tx) return 0;
    const monto = parseFloat(tx.monto) || 0;
    if (tx.moneda === 'USD') {
        const fx = (parseFloat(tx.tipo_cambio) > 0) ? parseFloat(tx.tipo_cambio) : TIPO_CAMBIO_PRESUPUESTO;
        return monto * fx;
    }
    return monto;
}

/**
 * Regla unificada para determinar si un movimiento es un gasto computable
 * dentro del presupuesto mensual (opcionalmente filtrado por categoría).
 */
export function isRealExpenseTransaction(tx) {
    if (!tx || tx.tipo !== 'gasto') return false;
    if (!tx.fecha) return false;
    if (
        tx.categoria === 'Transferencia Interna' ||
        tx.categoria === 'Compra/Venta Divisas' ||
        tx.categoria === 'Pago Tarjeta de Crédito' ||
        tx.categoria === 'Ajuste Técnico Saldos' ||
        tx.categoria === 'Rendimiento Inversiones'
    ) {
        return false;
    }
    return true;
}

export function isComputableBudgetExpense(tx, categoryName = null) {
    if (!isRealExpenseTransaction(tx)) return false;
    if (tx.presupuestado === 'NO_COMPUTA') return false;
    if (categoryName && tx.categoria !== categoryName) return false;
    return true;
}

/**
 * Construye la serie diaria del mes activo (Día 0 al último día del mes):
 * - Gasto diario real (todos los gastos del día)
 * - Presupuesto remanente real (presupuesto total menos gasto acumulado)
 * - Ritmo ideal teórico (descenso lineal de presupuesto total a $0)
 */
export function buildDailyBudgetFlowData(activePeriod, transactions = [], budgets = []) {
    const periodStr = (activePeriod && activePeriod.length >= 7)
        ? activePeriod.substring(0, 7)
        : getLocalDateString().substring(0, 7);
    const [year, month] = periodStr.split('-').map(Number);
    const daysInMonth = new Date(year, month, 0).getDate();

    const totalMetaMes = (budgets || []).reduce((acc, b) => {
        if (!b || b.nombre === 'Ajuste Técnico Saldos') return acc;
        return acc + (parseFloat(b.presupuesto_mensual) || 0);
    }, 0);

    const dailyExpenseMap = new Array(daysInMonth + 1).fill(0);
    (transactions || []).forEach(t => {
        if (!t || !t.fecha || t.fecha.substring(0, 7) !== periodStr) return;
        if (!isRealExpenseTransaction(t)) return;
        const dayNum = parseInt(t.fecha.substring(8, 10), 10);
        if (dayNum >= 1 && dayNum <= daysInMonth) {
            dailyExpenseMap[dayNum] += convertTransactionToARS(t);
        }
    });

    const labels = [];
    const dailySpend = [];
    const cumulativeSpend = [];
    const remainingBudget = [];
    const idealPace = [];

    let runningCumulative = 0;
    for (let d = 0; d <= daysInMonth; d++) {
        labels.push(d === 0 ? 'Día 0' : String(d));
        const dayVal = d === 0 ? 0 : Number(dailyExpenseMap[d].toFixed(2));
        runningCumulative = Number((runningCumulative + dayVal).toFixed(2));
        const remVal = Number((totalMetaMes - runningCumulative).toFixed(2));
        const idealVal = Number((totalMetaMes * (1 - d / daysInMonth)).toFixed(2));

        dailySpend.push(dayVal);
        cumulativeSpend.push(runningCumulative);
        remainingBudget.push(remVal);
        idealPace.push(idealVal);
    }

    return {
        periodStr,
        daysInMonth,
        totalMetaMes: Number(totalMetaMes.toFixed(2)),
        totalGastoMes: runningCumulative,
        labels,
        dailySpend,
        cumulativeSpend,
        remainingBudget,
        idealPace
    };
}

/**
 * Construye la serie mensual de rendimientos en ARS (barras apiladas por plataforma)
 * únicamente para las 4 plataformas configuradas en investmentAccounts (con mapeo heredado 'Balanz Capital' -> 'Balanz').
 * Convierte USD a ARS respetando el tipo_cambio histórico guardado en cada registro.
 */
export function buildMonthlyInvestmentReturnsData({
    activePeriod = '',
    monthsCount = 6,
    transactions = [],
    investmentAccounts = CUENTAS_COMITENTES
} = {}) {
    const periodStr = (activePeriod && activePeriod.length >= 7)
        ? activePeriod.substring(0, 7)
        : getLocalDateString().substring(0, 7);
    const n = Math.max(1, parseInt(monthsCount, 10) || 6);
    const [actY, actM] = periodStr.split('-').map(Number);

    // No incluir meses futuros vacíos (consistente con Gráfico Histórico por Categoría)
    const today = new Date();
    const currY = today.getFullYear();
    const currM = today.getMonth() + 1;
    let limitM = actM;
    let limitY = actY;
    if (actY > currY || (actY === currY && actM > currM)) {
        limitM = currM;
        limitY = currY;
    }

    const mesesAbrev = ["Ene", "Feb", "Mar", "Abr", "May", "Jun", "Jul", "Ago", "Sep", "Oct", "Nov", "Dic"];
    const timeline = [];
    const periodIndexMap = {};
    for (let i = n - 1; i >= 0; i--) {
        let curM = limitM - i;
        let curY = limitY;
        while (curM <= 0) {
            curM += 12;
            curY -= 1;
        }
        const pStr = `${curY}-${String(curM).padStart(2, '0')}`;
        const lbl = `${mesesAbrev[curM - 1]} ${String(curY).substring(2)}`;
        periodIndexMap[pStr] = timeline.length;
        timeline.push({ periodo: pStr, label: lbl });
    }

    const currentRealPeriod = `${currY}-${String(currM).padStart(2, '0')}`;
    const isFutureSelectedMonth = periodStr > currentRealPeriod;
    const currentMonthLabel = `${mesesAbrev[actM - 1]} ${String(actY).substring(2)}`;

    // Ventana fija de 12 meses terminando en el mes seleccionado (o mes actual si se eligió un mes futuro)
    const periods12Set = new Set();
    let first12Label = '';
    let last12Label = '';
    for (let i = 11; i >= 0; i--) {
        let curM = limitM - i;
        let curY = limitY;
        while (curM <= 0) {
            curM += 12;
            curY -= 1;
        }
        const p12 = `${curY}-${String(curM).padStart(2, '0')}`;
        const lbl12 = `${mesesAbrev[curM - 1]} ${String(curY).substring(2)}`;
        periods12Set.add(p12);
        if (i === 11) first12Label = lbl12;
        if (i === 0) last12Label = lbl12;
    }
    const range12Label = `${first12Label} – ${last12Label}`;

    const accounts = [...new Set(investmentAccounts || [])];
    const hasBalanz = accounts.includes('Balanz');
    const seriesByAccount = {};
    accounts.forEach(acc => {
        seriesByAccount[acc] = new Array(n).fill(0);
    });

    let currentMonthReturn = 0;
    let accumulated12M = 0;

    (transactions || []).forEach(t => {
        if (!t || !t.fecha || t.categoria !== 'Rendimiento Inversiones') return;
        if (t.tipo !== 'ingreso' && t.tipo !== 'gasto') return;
        const p = t.fecha.substring(0, 7);

        let accName = t.cuenta;
        if (hasBalanz && accName === 'Balanz Capital') {
            accName = 'Balanz';
        }
        if (seriesByAccount[accName] === undefined) return;

        const arsVal = convertTransactionToARS(t);
        const signed = (t.tipo === 'gasto') ? -arsVal : arsVal;

        const idx = periodIndexMap[p];
        if (idx !== undefined) {
            seriesByAccount[accName][idx] += signed;
        }
        if (!isFutureSelectedMonth && p === periodStr) {
            currentMonthReturn += signed;
        }
        if (periods12Set.has(p)) {
            accumulated12M += signed;
        }
    });

    accounts.forEach(acc => {
        seriesByAccount[acc] = seriesByAccount[acc].map(v => Number(v.toFixed(2)));
    });

    const monthlyTotals = timeline.map((_, idx) => {
        const s = accounts.reduce((accSum, acc) => accSum + (seriesByAccount[acc][idx] || 0), 0);
        return Number(s.toFixed(2));
    });

    let hasNegative = false;
    let hasZeroOrNegativeSegment = false;
    let hasAnyNonZero = false;
    accounts.forEach(acc => {
        seriesByAccount[acc].forEach(v => {
            if (v < -0.005) hasNegative = true;
            if (v <= 0.005) hasZeroOrNegativeSegment = true;
            if (Math.abs(v) >= 0.01) hasAnyNonZero = true;
        });
    });

    const totalAccumulated = Number(monthlyTotals.reduce((a, b) => a + b, 0).toFixed(2));
    const monthlyAverage = Number((totalAccumulated / n).toFixed(2));

    let bestMonth = { label: '', value: 0 };
    if (hasAnyNonZero || monthlyTotals.some(v => Math.abs(v) >= 0.01)) {
        let bestIdx = 0;
        for (let i = 1; i < monthlyTotals.length; i++) {
            if (monthlyTotals[i] > monthlyTotals[bestIdx]) {
                bestIdx = i;
            }
        }
        bestMonth = {
            label: timeline[bestIdx].label,
            value: monthlyTotals[bestIdx]
        };
    }

    return {
        monthsCount: n,
        labels: timeline.map(t => t.label),
        periodos: timeline.map(t => t.periodo),
        accounts,
        seriesByAccount,
        monthlyTotals,
        totalAccumulated,
        monthlyAverage,
        bestMonth,
        currentMonthReturn: Number(currentMonthReturn.toFixed(2)),
        currentMonthLabel,
        isFutureSelectedMonth,
        accumulated12M: Number(accumulated12M.toFixed(2)),
        range12Label,
        hasNegative,
        hasZeroOrNegativeSegment,
        hasAnyNonZero
    };
}

/**
 * Regla unificada de ordenamiento de categorías según su naturaleza (FIJO, ESENCIAL, DISCRECIONAL).
 */
export function sortCategoriesByNature(categories, natKey) {
    const items = (categories || []).filter(c => resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc) === natKey);
    const severityRank = { 'Fuera': 0, 'Riesgo': 1, 'Target': 2 };
    const execRatio = (c) => (c.meta > 0 ? (c.gasto / c.meta) : (c.gasto > 0 ? 999 : -1));

    if (natKey === 'FIJO') {
        return [...items].sort((a, b) => {
            const aU = (a.fechaVenc && !a.isPaid) ? 0 : (!a.fechaVenc ? 1 : 2);
            const bU = (b.fechaVenc && !b.isPaid) ? 0 : (!b.fechaVenc ? 1 : 2);
            if (aU !== bU) return aU - bU;
            if (aU === 0 && a.fechaVenc !== b.fechaVenc) return a.fechaVenc.localeCompare(b.fechaVenc);
            return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
        });
    }

    if (natKey === 'ESENCIAL') {
        return [...items].sort((a, b) => {
            const rDiff = execRatio(b) - execRatio(a);
            if (Math.abs(rDiff) > 0.001) return rDiff;
            return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
        });
    }

    return [...items].sort((a, b) => {
        const sD = (severityRank[a.estado] ?? 2) - (severityRank[b.estado] ?? 2);
        if (sD !== 0) return sD;
        const rDiff = execRatio(b) - execRatio(a);
        if (Math.abs(rDiff) > 0.001) return rDiff;
        return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
    });
}

/**
 * Regla unificada de ordenamiento de categorías en exceso ("Fuera") de mayor a menor valor excedido.
 */
export function sortExcessCategoriesByAmount(categories) {
    return [...(categories || [])].sort((a, b) => {
        const excDiff = ((parseFloat(b.gasto) || 0) - (parseFloat(b.meta) || 0)) - ((parseFloat(a.gasto) || 0) - (parseFloat(a.meta) || 0));
        if (Math.abs(excDiff) > 0.01) return excDiff;
        return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
    });
}

/**
 * Regla unificada para evaluar el estado de pago y vencimiento de compromisos
 * presupuestarios en el mes activo, manteniendo sincronizadas campanita, RAG y auditoría.
 */
export function evaluateCommitmentsAndAlerts({
    budgets = [],
    transactions = [],
    activeMonth = '',
    todayIso = '',
    creditCards = [],
    catGastosMap = {}
}) {
    const upcomingOrDueAlerts = [];
    const paidCommitments = [];
    const statusMap = {};

    (budgets || []).forEach(b => {
        if (!b || !b.fecha_vencimiento) return;

        const montoPresupuestado = parseFloat(b.presupuesto_mensual) || 0;
        const bNombreLower = String(b.nombre || '').toLowerCase().trim();
        const esTarjeta = (creditCards || []).some(card => card.toLowerCase() === bNombreLower);

        let totalPagadoDetectado = 0;
        let fechaPagoDetectada = null;

        (transactions || []).forEach(t => {
            const isMesActivo = (t.fecha && t.fecha.substring(0, 7) === activeMonth);
            if (!isMesActivo) return;

            const tMontoARS = convertTransactionToARS(t);
            const tDesc = (t.descripcion || '').toLowerCase();
            const tCat = (t.categoria || '').toLowerCase();
            const tCuenta = (t.cuenta || '').toLowerCase();

            if (esTarjeta) {
                const matchPagoTarjeta = (
                    (tCuenta === bNombreLower && (t.tipo === 'ingreso' || t.categoria === 'Transferencia Interna')) ||
                    (tCat === 'pago tarjeta de crédito' && (tCuenta === bNombreLower || tDesc.includes(bNombreLower))) ||
                    (tCat === bNombreLower && t.tipo === 'gasto')
                );

                if (matchPagoTarjeta) {
                    totalPagadoDetectado += Math.abs(tMontoARS);
                    if (!fechaPagoDetectada || t.fecha > fechaPagoDetectada) fechaPagoDetectada = t.fecha;
                }
            } else {
                const matchCat = (tCat === bNombreLower);
                if (t.tipo === 'gasto' && matchCat) {
                    totalPagadoDetectado += tMontoARS;
                    if (!fechaPagoDetectada || t.fecha > fechaPagoDetectada) fechaPagoDetectada = t.fecha;
                }
            }
        });

        const gastoDirectoMes = catGastosMap[b.nombre] || 0;
        if (gastoDirectoMes > 0 && totalPagadoDetectado === 0 && !esTarjeta) {
            totalPagadoDetectado = gastoDirectoMes;
        }

        const isPaid = (montoPresupuestado <= 0) || (totalPagadoDetectado > 0 && totalPagadoDetectado >= montoPresupuestado * 0.95);

        statusMap[b.nombre] = {
            isPaid,
            totalPagado: totalPagadoDetectado,
            fechaPago: fechaPagoDetectada,
            fechaVenc: b.fecha_vencimiento
        };

        if (isPaid) {
            paidCommitments.push({
                categoria: b.nombre,
                monto: montoPresupuestado > 0 ? montoPresupuestado : totalPagadoDetectado,
                fechaVto: b.fecha_vencimiento,
                fechaPago: fechaPagoDetectada,
                totalPagado: totalPagadoDetectado
            });
        } else {
            let status = 'upcoming';
            if (b.fecha_vencimiento < todayIso) status = 'overdue';
            else if (b.fecha_vencimiento === todayIso) status = 'today';

            upcomingOrDueAlerts.push({
                categoria: b.nombre,
                monto: montoPresupuestado,
                fechaRaw: b.fecha_vencimiento,
                fechaFormateada: b.fecha_vencimiento,
                status
            });
        }
    });

    return {
        upcomingOrDueAlerts,
        paidCommitments,
        statusMap
    };
}

/**
 * Normaliza la configuración de reglas de origen de fondos (prioridad de cuentas y reglas por categoría)
 * adaptándose dinámicamente a las cuentas y categorías existentes o recién creadas.
 */
export function normalizeFundingRulesConfig(rawConfig, accountsList = [], categoriesList = [], cardAccounts = []) {
    const defaultOrder = ['Efectivo', 'Mercado Pago Dante', 'Mercado Pago Lore', 'Santander', 'Galicia'];
    const allAccounts = [...new Set([...(accountsList || []), ...defaultOrder])];
    const cfg = (rawConfig && typeof rawConfig === 'object') ? rawConfig : {};

    let order = Array.isArray(cfg.priorityOrder) ? [...new Set(cfg.priorityOrder)] : [];
    order = order.filter(acc => allAccounts.includes(acc));
    allAccounts.forEach(acc => {
        if (!order.includes(acc)) order.push(acc);
    });

    const defaultCardMap = {
        'Tarjeta de Crédito Santander': 'Santander',
        'Tarjeta de Crédito Galicia': 'Galicia',
        'Tarjeta de Crédito Mercado Pago': 'Mercado Pago Dante'
    };
    const mergedCardMap = { ...defaultCardMap, ...(cfg.cardAccountMap || {}) };

    const rawCatRules = (cfg.categoryRules && typeof cfg.categoryRules === 'object') ? cfg.categoryRules : {};
    const categoryRules = {};

    const ensureCatRule = (catName) => {
        if (!catName) return;
        const existing = rawCatRules[catName] || {};
        const isCardCat = (cardAccounts || []).includes(catName) || Boolean(mergedCardMap[catName]);
        const mappedCardAcc = mergedCardMap[catName] || '';

        let assignedAccount = existing.assignedAccount || (isCardCat ? mappedCardAcc : 'AUTO');
        const isValidAssigned = allAccounts.includes(assignedAccount) || (cardAccounts || []).includes(assignedAccount);
        if (assignedAccount !== 'AUTO' && !isValidAssigned) {
            assignedAccount = 'AUTO';
        }

        let allowGalicia = Boolean(existing.allowGalicia);
        if (assignedAccount === 'Galicia' || catName.toLowerCase().includes('galicia')) {
            allowGalicia = true;
        }
        if (existing.allowGalicia === undefined && !isCardCat) {
            allowGalicia = false;
        }

        categoryRules[catName] = {
            assignedAccount,
            allowGalicia
        };
    };

    (categoriesList || []).forEach(ensureCatRule);
    Object.keys(rawCatRules).forEach(ensureCatRule);

    return {
        priorityOrder: order,
        categoryRules,
        cardAccountMap: mergedCardMap
    };
}

/**
 * Convierte un importe de una moneda dada ('ARS' o 'USD') a la moneda objetivo ('ARS' o 'USD')
 * usando la cotización de referencia vigente.
 */
export function convertAmountBetweenCurrencies(amount, fromCurrency, toCurrency, fxRate = TIPO_CAMBIO_PRESUPUESTO) {
    const val = parseFloat(amount) || 0;
    const fx = (parseFloat(fxRate) > 0) ? parseFloat(fxRate) : TIPO_CAMBIO_PRESUPUESTO;
    const src = (fromCurrency === 'USD') ? 'USD' : 'ARS';
    const dst = (toCurrency === 'USD') ? 'USD' : 'ARS';
    if (src === dst) return val;
    if (src === 'USD' && dst === 'ARS') return val * fx;
    return val / fx;
}

/**
 * Calcula el saldo actual y el saldo libre estimado de cada cuenta operativa
 * descontando lo planificado/pendiente del mes activo según prioridad y reglas de categoría.
 */
export function computeProjectedAccountLiquidity({
    accounts = [],
    balancesARS = {},
    balancesUSD = {},
    budgets = [],
    catGastosMap = {},
    fundingConfig = null,
    cardAccounts = [],
    fxRate = TIPO_CAMBIO_PRESUPUESTO
}) {
    const fx = (parseFloat(fxRate) > 0) ? parseFloat(fxRate) : TIPO_CAMBIO_PRESUPUESTO;
    const normCfg = normalizeFundingRulesConfig(fundingConfig, accounts, (budgets || []).map(b => b.nombre), cardAccounts);
    const priorityOrder = normCfg.priorityOrder;

    const currentARS = {};
    const currentUSD = {};
    const currentTotalARS = {};
    const freeTotalARS = {};
    const reservedByCatARS = {};

    (accounts || []).forEach(acc => {
        const aARS = parseFloat(balancesARS[acc]) || 0;
        const aUSD = parseFloat(balancesUSD[acc]) || 0;
        currentARS[acc] = aARS;
        currentUSD[acc] = aUSD;
        // Exclusivamente en pesos (ARS), sin considerar USD
        currentTotalARS[acc] = aARS;
        freeTotalARS[acc] = aARS;
    });

    const pendingItems = [];
    (budgets || []).forEach(b => {
        if (!b || !b.nombre || b.nombre === 'Ajuste Técnico Saldos') return;
        const meta = parseFloat(b.presupuesto_mensual) || 0;
        const gasto = parseFloat(catGastosMap[b.nombre]) || 0;
        const remaining = Math.max(0, meta - gasto);
        if (remaining > 0.01) {
            const rule = normCfg.categoryRules[b.nombre] || { assignedAccount: 'AUTO', allowGalicia: false };
            pendingItems.push({
                category: b.nombre,
                remainingARS: remaining,
                rule
            });
        }
    });

    // Primero reservar categorías con cuenta asignada explícita (solo saldo ARS; tarjetas no consumen liquidez operativa)
    pendingItems.forEach(item => {
        const targetAcc = item.rule.assignedAccount;
        const isAssignedCard = targetAcc && (cardAccounts || []).includes(targetAcc);
        if (isAssignedCard) {
            item.unreservedARS = 0;
        } else if (targetAcc && targetAcc !== 'AUTO' && freeTotalARS[targetAcc] !== undefined) {
            const take = Math.min(Math.max(0, freeTotalARS[targetAcc]), item.remainingARS);
            freeTotalARS[targetAcc] -= take;
            reservedByCatARS[item.category] = (reservedByCatARS[item.category] || 0) + take;
            item.unreservedARS = Math.max(0, item.remainingARS - take);
        } else {
            item.unreservedARS = item.remainingARS;
        }
    });

    // Luego reservar lo pendiente de categorías automáticas siguiendo priorityOrder (respetando allowGalicia)
    pendingItems.forEach(item => {
        let needed = item.unreservedARS;
        if (needed <= 0.01) return;

        const eligibleOrder = priorityOrder.filter(acc => {
            if (freeTotalARS[acc] === undefined) return false;
            if (acc === 'Galicia' && !item.rule.allowGalicia) return false;
            return true;
        });

        eligibleOrder.forEach(acc => {
            if (needed <= 0.01) return;
            const avail = Math.max(0, freeTotalARS[acc]);
            if (avail > 0) {
                const take = Math.min(avail, needed);
                freeTotalARS[acc] -= take;
                needed -= take;
                reservedByCatARS[item.category] = (reservedByCatARS[item.category] || 0) + take;
            }
        });
    });

    return {
        currentARS,
        currentUSD,
        currentTotalARS,
        freeTotalARS,
        reservedByCatARS,
        priorityOrder,
        categoryRules: normCfg.categoryRules,
        cardAccountMap: normCfg.cardAccountMap,
        fxRate: fx
    };
}

/**
 * Evalúa y recomienda desde qué cuenta conviene pagar un gasto dado en pesos (ARS),
 * considerando reglas de categoría, orden de prioridad y saldo libre en ARS tras lo planificado/pendiente.
 */
export function recommendPaymentSource({
    categoryName = '',
    amount = 0,
    currency = 'ARS',
    selectedAccount = '',
    accounts = [],
    balancesARS = {},
    balancesUSD = {},
    budgets = [],
    catGastosMap = {},
    fundingConfig = null,
    cardAccounts = [],
    fxRate = TIPO_CAMBIO_PRESUPUESTO
}) {
    const fx = (parseFloat(fxRate) > 0) ? parseFloat(fxRate) : TIPO_CAMBIO_PRESUPUESTO;
    const amtNum = Math.max(0, parseFloat(amount) || 0);
    const reqARS = (currency === 'ARS') ? amtNum : 0;

    const proj = computeProjectedAccountLiquidity({
        accounts,
        balancesARS,
        balancesUSD,
        budgets,
        catGastosMap,
        fundingConfig,
        cardAccounts,
        fxRate: fx
    });

    const rule = proj.categoryRules[categoryName] || { assignedAccount: 'AUTO', allowGalicia: false };
    const isCardTarget = (cardAccounts || []).includes(rule.assignedAccount);
    const isConfiguredInSettings = Boolean(rule.assignedAccount && rule.assignedAccount !== 'AUTO');

    const candidateAccounts = proj.priorityOrder.filter(acc => {
        if (proj.freeTotalARS[acc] === undefined) return false;
        if (rule.assignedAccount !== 'AUTO') {
            if (acc === rule.assignedAccount) return true;
            if (isCardTarget) return false;
            if (acc === 'Galicia' && !rule.allowGalicia) return false;
            return true;
        }
        if (acc === 'Galicia' && !rule.allowGalicia) return false;
        return true;
    });

    let recommendedAccount = '';

    if (isCardTarget) {
        recommendedAccount = rule.assignedAccount;
    } else if (rule.assignedAccount !== 'AUTO' && proj.freeTotalARS[rule.assignedAccount] !== undefined) {
        recommendedAccount = rule.assignedAccount;
    } else if (currency === 'ARS') {
        const reservedForThisCat = proj.reservedByCatARS[categoryName] || 0;
        const effectiveReqARS = Math.max(0, reqARS - reservedForThisCat);
        const covering = candidateAccounts.find(acc =>
            (proj.currentARS[acc] || 0) >= reqARS &&
            (proj.freeTotalARS[acc] || 0) >= effectiveReqARS &&
            reqARS > 0
        );
        if (covering) {
            recommendedAccount = covering;
        } else {
            const positiveFree = candidateAccounts.find(acc => (proj.freeTotalARS[acc] || 0) > 0);
            recommendedAccount = positiveFree || candidateAccounts[0] || proj.priorityOrder[0] || 'Efectivo';
        }
    } else {
        recommendedAccount = candidateAccounts[0] || proj.priorityOrder[0] || 'Efectivo';
    }

    // Alternativas: cuentas con saldo actual positivo en pesos (ARS), sin descontar el plan del mes, en orden de prioridad
    const alternatives = proj.priorityOrder
        .filter(acc => {
            if (proj.currentARS[acc] === undefined) return false;
            if (acc === recommendedAccount) return false;
            if (acc === 'Galicia' && !rule.allowGalicia && rule.assignedAccount !== 'Galicia') return false;
            return (proj.currentARS[acc] || 0) > 0;
        })
        .slice(0, 3)
        .map(acc => ({
            account: acc,
            freeARS: proj.freeTotalARS[acc] || 0,
            currentARS: proj.currentARS[acc] || 0
        }));

    return {
        recommendedAccount,
        isConfiguredInSettings,
        isCreditCard: isCardTarget,
        alternatives,
        reqARS,
        proj
    };
}

/**
 * Genera las recomendaciones para los pagos/presupuestos pendientes del mes activo
 * descontando lo ya ejecutado y lo ya reservado por prioridad.
 */
export function buildMonthlyPendingPaymentSuggestions({
    budgets = [],
    catGastosMap = {},
    accounts = [],
    balancesARS = {},
    balancesUSD = {},
    fundingConfig = null,
    cardAccounts = [],
    fxRate = TIPO_CAMBIO_PRESUPUESTO
}) {
    const fx = (parseFloat(fxRate) > 0) ? parseFloat(fxRate) : TIPO_CAMBIO_PRESUPUESTO;
    const normCfg = normalizeFundingRulesConfig(fundingConfig, accounts, (budgets || []).map(b => b.nombre), cardAccounts);
    const priorityOrder = normCfg.priorityOrder;

    const remainingFree = {};
    (accounts || []).forEach(acc => {
        remainingFree[acc] = parseFloat(balancesARS[acc]) || 0;
    });

    const pendingCats = (budgets || [])
        .filter(b => b && b.nombre && b.nombre !== 'Ajuste Técnico Saldos')
        .map(b => {
            const meta = parseFloat(b.presupuesto_mensual) || 0;
            const gasto = parseFloat(catGastosMap[b.nombre]) || 0;
            const falta = Math.max(0, meta - gasto);
            const rule = normCfg.categoryRules[b.nombre] || { assignedAccount: 'AUTO', allowGalicia: false };
            return {
                category: b.nombre,
                meta,
                gasto,
                falta,
                fechaVenc: b.fecha_vencimiento || null,
                rule
            };
        })
        .filter(item => item.falta > 0.01);

    // Ordenar primero los que tienen cuenta fija y luego por mayor monto pendiente
    pendingCats.sort((a, b) => {
        const aFixed = a.rule.assignedAccount !== 'AUTO' ? 0 : 1;
        const bFixed = b.rule.assignedAccount !== 'AUTO' ? 0 : 1;
        if (aFixed !== bFixed) return aFixed - bFixed;
        return b.falta - a.falta;
    });

    return pendingCats.map(item => {
        let suggestedAccount = '';
        let statusType = 'ok';
        let message = '';
        let shortfallARS = 0;
        let availARS = 0;

        if (item.rule.assignedAccount !== 'AUTO' && (cardAccounts || []).includes(item.rule.assignedAccount)) {
            suggestedAccount = item.rule.assignedAccount;
            statusType = 'card';
            message = `Se imputa a ${suggestedAccount} (no consume liquidez operativa inmediata).`;
        } else if (item.rule.assignedAccount !== 'AUTO' && remainingFree[item.rule.assignedAccount] !== undefined) {
            suggestedAccount = item.rule.assignedAccount;
            const avail = remainingFree[suggestedAccount];
            availARS = Math.max(0, avail);
            if (avail >= item.falta) {
                remainingFree[suggestedAccount] -= item.falta;
                statusType = 'ok';
                message = `Cubierto en ${suggestedAccount} (libre estimado: $${Math.round(avail).toLocaleString('es-AR')}).`;
            } else {
                shortfallARS = item.falta - avail;
                remainingFree[suggestedAccount] = Math.max(0, avail - item.falta);
                statusType = 'shortfall';
                message = `${suggestedAccount} necesitará $${Math.round(shortfallARS).toLocaleString('es-AR')} más (disponible: $${Math.round(Math.max(0, avail)).toLocaleString('es-AR')}). Conviene hacer pase previo.`;
            }
        } else {
            const allowed = priorityOrder.filter(acc => remainingFree[acc] !== undefined && (acc !== 'Galicia' || item.rule.allowGalicia));
            const fullCover = allowed.find(acc => remainingFree[acc] >= item.falta);
            if (fullCover) {
                suggestedAccount = fullCover;
                availARS = Math.max(0, remainingFree[fullCover]);
                remainingFree[fullCover] -= item.falta;
                statusType = 'ok';
                message = `Sugerido ${fullCover} por prioridad (libre estimado: $${Math.round(remainingFree[fullCover] + item.falta).toLocaleString('es-AR')}).`;
            } else {
                const bestAcc = allowed.sort((a, b) => remainingFree[b] - remainingFree[a])[0] || priorityOrder[0] || 'Efectivo';
                suggestedAccount = bestAcc;
                availARS = Math.max(0, remainingFree[bestAcc] || 0);
                shortfallARS = Math.max(0, item.falta - availARS);
                remainingFree[bestAcc] = 0;
                statusType = 'shortfall';
                message = `${bestAcc} necesitará $${Math.round(shortfallARS).toLocaleString('es-AR')} más para este pago (disponible: $${Math.round(availARS).toLocaleString('es-AR')}).`;
            }
        }

        return {
            ...item,
            suggestedAccount,
            statusType,
            shortfall: Number(shortfallARS.toFixed(2)),
            availARS: Number(availARS.toFixed(2)),
            message
        };
    });
}

export function generateUUID() {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function(c) {
        const r = Math.random() * 16 | 0;
        const v = c === 'x' ? r : (r & 0x3 | 0x8);
        return v.toString(16);
    });
}

export function calcularEstadoRAG(meta, gasto) {
    if (gasto <= meta) return 'Target'; 
    let desvioPct = meta > 0 ? ((gasto - meta) / meta) * 100 : 100;
    if (parseFloat(desvioPct.toFixed(1)) <= 0) return 'Target';
    if (desvioPct <= 10) return 'Riesgo'; 
    return 'Fuera'; 
}


/**
 * Evalúa la conciliación mensual de saldos (Real vs. SmartFinance) para cuentas operativas (ARS/USD)
 * y plataformas de inversión (interpretando la diferencia como Rendimiento Mes).
 * Calcula la precisión global y el impacto en el Score Contable.
 */
export function evaluateMonthlyReconciliation({
    reconData = {},
    balancesARS = {},
    balancesUSD = {},
    operationalAccounts = CUENTAS_OPERATIVAS,
    investmentAccounts = CUENTAS_COMITENTES,
    totalGastosMes = 0,
    fxRate = TIPO_CAMBIO_PRESUPUESTO,
    transactions = null,
    activeMonth = ''
} = {}) {
    const fx = (parseFloat(fxRate) > 0) ? parseFloat(fxRate) : TIPO_CAMBIO_PRESUPUESTO;
    const data = (reconData && typeof reconData === 'object') ? reconData : {};
    const txList = Array.isArray(transactions) ? transactions : (state.globalTransData || []);
    const monthStr = activeMonth || state.currentMonthMetrics?.activeMonth || getLocalDateString().substring(0, 7);

    // Acumular únicamente ajustes automáticos de cierre (Opción B) y rendimientos de cierre en inversiones
    const opAdjMap = {};
    const invAdjMap = {};
    txList.forEach(t => {
        if (!t || !t.fecha || t.fecha.substring(0, 7) !== monthStr) return;
        const cur = (t.moneda === 'USD') ? 'USD' : 'ARS';
        const key = `${t.cuenta}__${cur}`;
        const rawMonto = parseFloat(t.monto) || 0;
        const signed = (t.tipo === 'ingreso') ? rawMonto : -rawMonto;

        if (
            t.categoria === 'Ajuste Técnico Saldos' &&
            typeof t.descripcion === 'string' &&
            t.descripcion.startsWith('Conciliación cierre')
        ) {
            opAdjMap[key] = (opAdjMap[key] || 0) + signed;
        } else if (
            t.categoria === 'Rendimiento Inversiones' &&
            typeof t.descripcion === 'string' &&
            t.descripcion.startsWith('Rendimiento mensual cierre')
        ) {
            invAdjMap[key] = (invAdjMap[key] || 0) + signed;
        }
    });

    const operationalRows = [];
    const investmentRows = [];

    let opReconciledCount = 0;
    let invReconciledCount = 0;
    let totalAbsDiffOperativeARS = 0;
    let totalNetDiffOperativeARS = 0;
    let totalInvReturnARS = 0;

    const parseOptionalNum = (val) => {
        if (val === null || val === undefined || String(val).trim() === '') return null;
        const n = parseFloat(val);
        return isFinite(n) ? n : null;
    };

    // Las cuentas compartidas con Inversiones / Comitentes se concilian exclusivamente en la tabla de Inversiones
    const invAccounts = [...new Set(investmentAccounts || [])];
    const opAccounts = [...new Set(operationalAccounts || [])].filter(acc => !invAccounts.includes(acc));

    opAccounts.forEach(acc => {
        ['ARS', 'USD'].forEach(cur => {
            const key = `${acc}__${cur}`;
            const sfBalPost = cur === 'USD' ? (parseFloat(balancesUSD[acc]) || 0) : (parseFloat(balancesARS[acc]) || 0);
            const monthAdj = opAdjMap[key] || 0;
            const sfBalPre = Number((sfBalPost - monthAdj).toFixed(2));

            const realVal = parseOptionalNum(data[key]);
            const hasReal = realVal !== null;
            const diff = hasReal ? Number((realVal - sfBalPre).toFixed(2)) : 0;
            const pendingDiff = hasReal ? Number((realVal - sfBalPost).toFixed(2)) : 0;
            const diffEquivARS = cur === 'USD' ? diff * fx : diff;

            let status = 'Sin relevar';
            let cierreStatus = '-';
            if (hasReal) {
                opReconciledCount++;
                totalAbsDiffOperativeARS += Math.abs(diffEquivARS);
                totalNetDiffOperativeARS += diffEquivARS;
                const tol = (acc === 'Efectivo') ? Math.max(500, Math.abs(sfBalPre) * 0.02) : Math.max(100, Math.abs(sfBalPre) * 0.005);
                if (Math.abs(diff) < 0.01) status = 'Cuadrado';
                else if (Math.abs(diffEquivARS) <= tol) status = 'Tolerable';
                else status = 'Desvío';

                if (Math.abs(pendingDiff) < 0.01) {
                    cierreStatus = (Math.abs(diff) < 0.01) ? 'Cuadrado' : 'Ajustado';
                } else {
                    cierreStatus = 'Pendiente';
                }
            }

            operationalRows.push({
                key,
                account: acc,
                currency: cur,
                sfBalance: sfBalPre,
                sfBalancePost: sfBalPost,
                realBalance: realVal,
                hasReal,
                diff,
                pendingDiff,
                diffEquivARS,
                status,
                cierreStatus
            });
        });
    });

    invAccounts.forEach(acc => {
        ['ARS', 'USD'].forEach(cur => {
            const key = `${acc}__${cur}`;
            const sfBalPost = cur === 'USD' ? (parseFloat(balancesUSD[acc]) || 0) : (parseFloat(balancesARS[acc]) || 0);
            const monthAdj = invAdjMap[key] || 0;
            const sfBalPre = Number((sfBalPost - monthAdj).toFixed(2));

            const realVal = parseOptionalNum(data[key]);
            const hasReal = realVal !== null;
            const diff = hasReal ? Number((realVal - sfBalPre).toFixed(2)) : 0;
            const pendingDiff = hasReal ? Number((realVal - sfBalPost).toFixed(2)) : 0;
            const diffEquivARS = cur === 'USD' ? diff * fx : diff;

            let status = 'Sin relevar';
            let cierreStatus = '-';
            if (hasReal) {
                invReconciledCount++;
                totalInvReturnARS += diffEquivARS;
                if (Math.abs(diff) < 0.01) status = 'Sin variación';
                else if (diff > 0) status = 'Rendimiento +';
                else status = 'Rendimiento -';

                if (Math.abs(pendingDiff) < 0.01) {
                    cierreStatus = (Math.abs(diff) < 0.01) ? 'Sin variación' : 'Ajustado';
                } else {
                    cierreStatus = 'Pendiente';
                }
            }

            investmentRows.push({
                key,
                account: acc,
                currency: cur,
                sfBalance: sfBalPre,
                sfBalancePost: sfBalPost,
                realBalance: realVal,
                hasReal,
                diff,
                pendingDiff,
                diffEquivARS,
                status,
                cierreStatus
            });
        });
    });

    const baseDenom = Math.max(1, Math.abs(parseFloat(totalGastosMes) || 0));
    const errorPct = opReconciledCount > 0 ? (totalAbsDiffOperativeARS / baseDenom) * 100 : 0;
    const precisionPct = opReconciledCount > 0 ? Math.max(0, Math.min(100, 100 - errorPct)) : null;

    let scoreDelta = 0;
    let precisionLabel = 'Sin relevar';
    if (opReconciledCount > 0) {
        if (totalAbsDiffOperativeARS <= 500 || errorPct < 1) {
            scoreDelta = 5;
            precisionLabel = 'Excelente (< 1%)';
        } else if (errorPct <= 3) {
            scoreDelta = 0;
            precisionLabel = 'Aceptable (1% - 3%)';
        } else {
            scoreDelta = -10;
            precisionLabel = 'Revisar (> 3%)';
        }
    }

    return {
        hasData: (opReconciledCount + invReconciledCount) > 0,
        opReconciledCount,
        invReconciledCount,
        operationalRows,
        investmentRows,
        totalAbsDiffOperativeARS,
        totalNetDiffOperativeARS,
        totalInvReturnARS,
        errorPct,
        precisionPct,
        precisionLabel,
        scoreDelta
    };
}

export function executeFinancialAuditEngine() {
    const selector = document.getElementById('global-month-selector');
    const activeMonthFilter = selector ? selector.value : getLocalDateString().substring(0, 7);
    
    let currentMonthTxs = state.globalTransData.filter(t => t.fecha && t.fecha.substring(0, 7) === activeMonthFilter);
    
    let auditFindings = {
        score: 100,
        ratingText: "Excelente (Auditado)",
        ratingColor: "var(--primary)",
        transferenciasHuerfanas: [],
        cuentasEnRojo: [],
        posiblesDuplicados: [],
        tarjetasConDeuda: [],
        vencimientosImpagos: []
    };

    // 1. Auditoría de Partida Doble en Transferencias y Divisas
    let transferGroups = {};
    currentMonthTxs.forEach(t => {
        if (t.categoria === 'Transferencia Interna' || t.categoria === 'Compra/Venta Divisas') {
            let grp = t.transfer_group_id || `${t.fecha}_${t.monto}_${t.descripcion}`;
            if (!transferGroups[grp]) transferGroups[grp] = [];
            transferGroups[grp].push(t);
        }
    });

    for (let gId in transferGroups) {
        let txs = transferGroups[gId];
        let hasGasto = txs.some(t => t.tipo === 'gasto');
        let hasIngreso = txs.some(t => t.tipo === 'ingreso');
        if (!hasGasto || !hasIngreso) {
            auditFindings.transferenciasHuerfanas.push(txs[0]);
            auditFindings.score -= 15;
        }
    }

    // 2. Auditoría de Saldos Negativos en Cajas Operativas
    CUENTAS_OPERATIVAS.forEach(acc => {
        let sARS = state.currentAccountBalancesARS[acc] || 0;
        let sUSD = state.currentAccountBalancesUSD[acc] || 0;
        if (sARS < 0) {
            auditFindings.cuentasEnRojo.push(`${acc} ($${sARS.toLocaleString('es-AR')})`);
            auditFindings.score -= 10;
        }
        if (sUSD < 0) {
            auditFindings.cuentasEnRojo.push(`${acc} (${formatUSD(sUSD)})`);
            auditFindings.score -= 10;
        }
    });

    // 3. Auditoría de Pasivos Exigibles en Tarjetas de Crédito (Evaluación neta bimonetaria AUD-12)
    CUENTAS_TARJETAS.forEach(tarjeta => {
        const dARS = state.creditCardDebtARS[tarjeta] || 0;
        const dUSD = state.creditCardDebtUSD[tarjeta] || 0;
        const netEquivARS = dARS + (dUSD * TIPO_CAMBIO_PRESUPUESTO);
        if (netEquivARS > 100) {
            let detalle = [];
            if (dARS > 0 && dUSD > 0) {
                detalle.push(`$${Math.round(dARS).toLocaleString('es-AR')}`);
                detalle.push(formatUSD(dUSD));
            } else {
                detalle.push(`$${Math.round(netEquivARS).toLocaleString('es-AR')} equiv.`);
            }
            auditFindings.tarjetasConDeuda.push(`${tarjeta} (${detalle.join(' + ')})`);
            auditFindings.score -= 5;
        }
    });

    // 4. Auditoría de Posibles Gastos Duplicados (Mismo día, cuenta, categoría, moneda, monto y glosa) (AUD-07)
    let gastosMes = currentMonthTxs.filter(t => isComputableBudgetExpense(t));
    for (let i = 0; i < gastosMes.length; i++) {
        for (let j = i + 1; j < gastosMes.length; j++) {
            let t1 = gastosMes[i];
            let t2 = gastosMes[j];
            const mon1 = t1.moneda || 'ARS';
            const mon2 = t2.moneda || 'ARS';
            const m1 = parseFloat(t1.monto) || 0;
            const m2 = parseFloat(t2.monto) || 0;

            if (m1 === m2 && mon1 === mon2 && t1.categoria === t2.categoria && t1.cuenta === t2.cuenta && t1.fecha === t2.fecha) {
                const desc1 = (t1.descripcion || '').trim().toLowerCase();
                const desc2 = (t2.descripcion || '').trim().toLowerCase();
                // Si ambas glosas existen y son distintas (ej. dos peajes o consumos diferentes en resumen mensual), no es duplicado
                if (desc1 && desc2 && desc1 !== desc2) {
                    continue;
                }
                const sym = mon1 === 'USD' ? 'u$d' : '$';
                auditFindings.posiblesDuplicados.push(`${sym} ${m1.toLocaleString('es-AR')} en ${t1.categoria} (${t1.fecha})`);
                auditFindings.score -= 5;
            }
        }
    }

    // 5. Auditoría de Compromisos Fijos con Vencimiento no Pagados
    const todayIso = getLocalDateString();
    state.currentMonthAlertsCache.forEach(al => {
        if (al.status === 'overdue' || (al.status === 'today' && al.fechaRaw < todayIso)) {
            auditFindings.vencimientosImpagos.push(`${al.categoria} (Venció ${al.fechaFormateada})`);
            auditFindings.score -= 5;
        }
    });

    // 6. Conciliación de Saldos de Cierre (Real vs. SmartFinance)
    const reconSummary = evaluateMonthlyReconciliation({
        reconData: state.monthlyReconciliation || {},
        balancesARS: state.currentAccountBalancesARS,
        balancesUSD: state.currentAccountBalancesUSD,
        operationalAccounts: CUENTAS_OPERATIVAS,
        investmentAccounts: CUENTAS_COMITENTES,
        totalGastosMes: state.currentMonthMetrics?.totalEgresosRealesMes || 0,
        fxRate: TIPO_CAMBIO_PRESUPUESTO,
        transactions: state.globalTransData || [],
        activeMonth: activeMonthFilter
    });
    auditFindings.reconciliationSummary = reconSummary;
    if (reconSummary.opReconciledCount > 0) {
        auditFindings.score += reconSummary.scoreDelta;
    }

    auditFindings.score = Math.max(0, Math.min(100, auditFindings.score));
    if (auditFindings.score >= 90) {
        auditFindings.ratingText = "Excelente (Sólida)";
        auditFindings.ratingColor = "var(--primary)";
    } else if (auditFindings.score >= 70) {
        auditFindings.ratingText = "Aceptable con Observaciones";
        auditFindings.ratingColor = "var(--warning)";
    } else {
        auditFindings.ratingText = "Atención: Inconsistencias Detectadas";
        auditFindings.ratingColor = "var(--danger)";
    }

    state.cachedAuditResult = auditFindings;
    return auditFindings;
}

export function buildUnifiedTransactionBatch(params) {
    const {
        type,
        fecha,
        monto,
        concepto,
        origen,
        destino,
        categoria,
        moneda,
        pureza,
        excluirGasto,
        montoDestino,
        periodoImputacion,
        rendimientoSigno = 'GANANCIA'
    } = params;

    // Guardarraíles duros de dominio contable (AUD-03)
    if (!isFinite(monto) || monto <= 0) {
        throw new Error("El importe de la operación debe ser mayor a cero.");
    }

    if (type === 'TRANSFERENCIA') {
        if (!destino) {
            throw new Error("Debés seleccionar una cuenta destino para realizar el pase.");
        }
        if (origen === destino) {
            throw new Error("La cuenta de origen y la cuenta destino no pueden ser la misma.");
        }
    }

    if (type === 'CAMBIO_DIVISAS') {
        if (!destino) {
            throw new Error("Debés seleccionar una cuenta destino para la operación de divisas.");
        }
        if (!isFinite(montoDestino) || montoDestino <= 0) {
            throw new Error("El importe equivalente recibido debe ser mayor a cero.");
        }
    }

    if (type === 'RENDIMIENTO') {
        if (CUENTAS_TARJETAS.includes(origen)) {
            throw new Error("No podés registrar un rendimiento de inversión en una tarjeta de crédito.");
        }
        if (pureza === 'EXTRACCION') {
            if (rendimientoSigno === 'PERDIDA') {
                throw new Error("No se puede extraer una pérdida a otra cuenta. Elegí 'Mantener / Reinvertir en la misma cuenta'.");
            }
            if (!destino) {
                throw new Error("Debés seleccionar una cuenta destino para transferir el rendimiento.");
            }
            if (origen === destino) {
                throw new Error("La cuenta origen y destino del rendimiento no pueden ser la misma.");
            }
        }
    }

    const transferGroupId = (type === 'TRANSFERENCIA' || type === 'CAMBIO_DIVISAS' || (type === 'RENDIMIENTO' && pureza === 'EXTRACCION'))
        ? generateUUID()
        : null;

    let batch = [];
    if (type === 'GASTO') {
        const etiquetaPresupuesto = excluirGasto 
            ? 'NO_COMPUTA' 
            : (state.globalBudgetData.some(b => b.nombre === categoria && parseFloat(b.presupuesto_mensual) > 0) ? 'SI' : 'NO');
        
        batch.push({
            tipo: 'gasto',
            monto: Math.abs(monto),
            fecha,
            categoria,
            cuenta: origen,
            descripcion: concepto,
            presupuestado: etiquetaPresupuesto,
            moneda,
            tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1
        });
    } else if (type === 'INGRESO') {
        // Soporta devengamiento opcional al mes presupuestario elegido (AUD-08)
        const hasValidAccrual = periodoImputacion && /^\d{4}-\d{2}$/.test(periodoImputacion);
        const presupTag = hasValidAccrual ? `DEV:${periodoImputacion}` : 'NO';

        batch.push({
            tipo: 'ingreso',
            monto: Math.abs(monto),
            fecha,
            categoria: 'Ingresos Laborales / Honorarios',
            cuenta: origen,
            descripcion: concepto,
            presupuestado: presupTag,
            moneda,
            tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1
        });
    } else if (type === 'TRANSFERENCIA') {
        batch.push(
            {
                tipo: 'gasto',
                monto: Math.abs(monto),
                fecha,
                categoria: 'Transferencia Interna',
                cuenta: origen,
                descripcion: `Pase hacia ${destino}`,
                presupuestado: 'NO',
                moneda,
                tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1,
                transfer_group_id: transferGroupId
            },
            {
                tipo: 'ingreso',
                monto: Math.abs(monto),
                fecha,
                categoria: 'Transferencia Interna',
                cuenta: destino,
                descripcion: `Pase desde ${origen}`,
                presupuestado: 'NO',
                moneda,
                tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1,
                transfer_group_id: transferGroupId
            }
        );
    } else if (type === 'RENDIMIENTO') {
        if (pureza === 'EXTRACCION') {
            batch.push(
                {
                    tipo: 'ingreso',
                    monto: Math.abs(monto),
                    fecha,
                    categoria: 'Rendimiento Inversiones',
                    cuenta: origen,
                    descripcion: concepto || 'Interés neto líquido',
                    presupuestado: 'NO',
                    moneda,
                    tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1
                },
                {
                    tipo: 'gasto',
                    monto: Math.abs(monto),
                    fecha,
                    categoria: 'Transferencia Interna',
                    cuenta: origen,
                    descripcion: `Pase hacia ${destino}`,
                    presupuestado: 'NO',
                    moneda,
                    tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1,
                    transfer_group_id: transferGroupId
                },
                {
                    tipo: 'ingreso',
                    monto: Math.abs(monto),
                    fecha,
                    categoria: 'Transferencia Interna',
                    cuenta: destino,
                    descripcion: `Pase desde ${origen}`,
                    presupuestado: 'NO',
                    moneda,
                    tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1,
                    transfer_group_id: transferGroupId
                }
            );
        } else {
            batch.push({
                tipo: (rendimientoSigno === 'PERDIDA') ? 'gasto' : 'ingreso',
                monto: Math.abs(monto),
                fecha,
                categoria: 'Rendimiento Inversiones',
                cuenta: origen,
                descripcion: concepto,
                presupuestado: 'NO',
                moneda,
                tipo_cambio: (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1
            });
        }
    } else if (type === 'CAMBIO_DIVISAS') {
        const monedaDestino = (moneda === 'ARS') ? 'USD' : 'ARS';
        // Cotización implícita real pactada en la operación (AUD-05)
        const implicitFx = (moneda === 'ARS')
            ? Number((Math.abs(monto) / Math.abs(montoDestino)).toFixed(4))
            : Number((Math.abs(montoDestino) / Math.abs(monto)).toFixed(4));

        batch.push(
            {
                tipo: 'gasto',
                monto: Math.abs(monto),
                fecha,
                categoria: 'Compra/Venta Divisas',
                cuenta: origen,
                descripcion: concepto,
                presupuestado: 'NO_COMPUTA',
                moneda,
                tipo_cambio: (moneda === 'USD') ? implicitFx : 1,
                transfer_group_id: transferGroupId
            },
            {
                tipo: 'ingreso',
                monto: Math.abs(montoDestino),
                fecha,
                categoria: 'Compra/Venta Divisas',
                cuenta: destino,
                descripcion: concepto,
                presupuestado: 'NO',
                moneda: monedaDestino,
                tipo_cambio: (monedaDestino === 'USD') ? implicitFx : 1,
                transfer_group_id: transferGroupId
            }
        );
    }

    return batch;
}

export function buildCreditCardClosingBatch(params) {
    const { tarjeta, fecha, impuestosSellos, intereses, otrosCargos, moneda } = params;
    const batch = [];
    const fx = (moneda === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1;

    if (impuestosSellos > 0) {
        batch.push({
            tipo: 'gasto',
            monto: impuestosSellos,
            fecha,
            categoria: 'Impuestos cuentas bancarias',
            cuenta: tarjeta,
            descripcion: `Resumen ${tarjeta} - Impuestos y Sellos`,
            presupuestado: 'SI',
            moneda,
            tipo_cambio: fx
        });
    }

    if (intereses > 0) {
        batch.push({
            tipo: 'gasto',
            monto: intereses,
            fecha,
            categoria: 'Intereses Financieros',
            cuenta: tarjeta,
            descripcion: `Resumen ${tarjeta} - Intereses Financieros`,
            presupuestado: 'SI',
            moneda,
            tipo_cambio: fx
        });
    }

    if (otrosCargos > 0) {
        batch.push({
            tipo: 'gasto',
            monto: otrosCargos,
            fecha,
            categoria: 'Servicios Bancarios',
            cuenta: tarjeta,
            descripcion: `Resumen ${tarjeta} - Cargos de Emisión / Renovación`,
            presupuestado: 'SI',
            moneda,
            tipo_cambio: fx
        });
    }

    return batch;
}
