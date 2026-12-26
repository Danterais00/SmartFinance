// Categorías por defecto ordenadas estrictamente de la A a la Z
export const CATEGORIAS_DEFAULT = [
    'Aguas',
    'Ajuste Técnico Saldos',
    'Apple',
    'Arreglos del Hogar',
    'Asesoría Financiera',
    'CAFAR',
    'Carnicería',
    'Cerámica',
    'Compra/Venta Divisas',
    'Contadora',
    'Corte Cesped',
    'Danza Desi',
    'Edenor Pilar',
    'Ekisian',
    'Entretenimiento',
    'Farmacia',
    'Gastos Automotor',
    'Gimnasia',
    'Google Drive',
    'Impuesto municipal Pilar',
    'Impuestos cuentas bancarias',
    'Ingresos Laborales / Honorarios',
    'Insumos Piscina',
    'Intereses Financieros',
    'La Caja Seguros',
    'Limpieza Hogar',
    'Movistar',
    'Nafta',
    'Naturgy',
    'Netflix',
    'Ofrenda',
    'Otros',
    'Paddle',
    'Pago Tarjeta de Crédito',
    'Panadería',
    'Peajes',
    'Peluquería',
    'Personal Flow',
    'Personal TV',
    'Prosegur',
    'Regalos',
    'Rendimiento Inversiones',
    'Restaurantes',
    'Servicios Bancarios',
    'Supermercado',
    'Tarjeta de Crédito Galicia',
    'Tarjeta de Crédito Mercado Pago',
    'Tarjeta de Crédito Santander',
    'Tenis',
    'Tintorería',
    'Transferencia Interna',
    'Verdulería',
    'Wellspring'
];

export const NATURALEZA_META = {
    FIJO: { label: 'Compromisos Fijos', shortLabel: 'Fijo', icon: 'fa-calendar-check', color: '#3b82f6' },
    ESENCIAL: { label: 'Variables Esenciales', shortLabel: 'Esencial', icon: 'fa-basket-shopping', color: '#10b981' },
    DISCRECIONAL: { label: 'Variables Discrecionales', shortLabel: 'Discrecional', icon: 'fa-sparkles', color: '#a855f7' }
};

export const CATEGORIAS_NATURALEZA_DEFAULT = {
    'Aguas': 'FIJO',
    'Ajuste Técnico Saldos': 'DISCRECIONAL',
    'Apple': 'FIJO',
    'Arreglos del Hogar': 'ESENCIAL',
    'Asesoría Financiera': 'FIJO',
    'CAFAR': 'FIJO',
    'Carnicería': 'ESENCIAL',
    'Cerámica': 'DISCRECIONAL',
    'Compra/Venta Divisas': 'DISCRECIONAL',
    'Contadora': 'FIJO',
    'Corte Cesped': 'FIJO',
    'Danza Desi': 'FIJO',
    'Edenor Pilar': 'FIJO',
    'Ekisian': 'FIJO',
    'Entretenimiento': 'DISCRECIONAL',
    'Farmacia': 'ESENCIAL',
    'Gastos Automotor': 'ESENCIAL',
    'Gimnasia': 'FIJO',
    'Google Drive': 'FIJO',
    'Impuesto municipal Pilar': 'FIJO',
    'Impuestos cuentas bancarias': 'FIJO',
    'Ingresos Laborales / Honorarios': 'DISCRECIONAL',
    'Insumos Piscina': 'ESENCIAL',
    'Intereses Financieros': 'FIJO',
    'La Caja Seguros': 'FIJO',
    'Limpieza Hogar': 'FIJO',
    'Movistar': 'FIJO',
    'Nafta': 'ESENCIAL',
    'Naturgy': 'FIJO',
    'Netflix': 'FIJO',
    'Ofrenda': 'DISCRECIONAL',
    'Otros': 'DISCRECIONAL',
    'Paddle': 'FIJO',
    'Pago Tarjeta de Crédito': 'FIJO',
    'Panadería': 'ESENCIAL',
    'Peajes': 'ESENCIAL',
    'Peluquería': 'DISCRECIONAL',
    'Personal Flow': 'FIJO',
    'Personal TV': 'FIJO',
    'Prosegur': 'FIJO',
    'Regalos': 'DISCRECIONAL',
    'Rendimiento Inversiones': 'DISCRECIONAL',
    'Restaurantes': 'DISCRECIONAL',
    'Servicios Bancarios': 'FIJO',
    'Supermercado': 'ESENCIAL',
    'Tarjeta de Crédito Galicia': 'FIJO',
    'Tarjeta de Crédito Mercado Pago': 'FIJO',
    'Tarjeta de Crédito Santander': 'FIJO',
    'Tenis': 'FIJO',
    'Tintorería': 'ESENCIAL',
    'Transferencia Interna': 'DISCRECIONAL',
    'Verdulería': 'ESENCIAL',
    'Wellspring': 'FIJO'
};

export function resolveCategoryNature(categoryName, dbNaturaleza = null, fechaVenc = null) {
    const norm = String(dbNaturaleza || '').trim().toUpperCase();
    if (norm === 'FIJO' || norm === 'ESENCIAL' || norm === 'DISCRECIONAL') {
        return norm;
    }
    if (fechaVenc) {
        return 'FIJO';
    }
    return CATEGORIAS_NATURALEZA_DEFAULT[categoryName] || 'DISCRECIONAL';
}

export const CUENTAS_OPERATIVAS = ["Santander", "Efectivo", "Mercado Pago Dante", "Mercado Pago Lore", "Galicia"];
export const CUENTAS_COMITENTES = ["Inviu", "Balanz", "Bull Market Brokers", "Mercado Pago Dante"];
export const CUENTAS_COMITENTES_META = {
    'Mercado Pago Dante': { subtitle: 'Cuenta remunerada' }
};
export const CUENTAS_TARJETAS = ["Tarjeta de Crédito Galicia", "Tarjeta de Crédito Santander", "Tarjeta de Crédito Mercado Pago"];
export const CUENTAS_SISTEMA_TOTAL = [...new Set([...CUENTAS_OPERATIVAS, ...CUENTAS_COMITENTES, ...CUENTAS_TARJETAS])];
export const MESES_ES = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];

export const state = {
    currentUser: null,
    globalTransData: [],
    globalBudgetData: [],
    allBudgetDataHistorico: [],
    misCategoriasUnificadas: [...CATEGORIAS_DEFAULT],
    cachedCategoriesDataForChart: [],
    cachedHistoricalDataForChart: [],
    cachedAuditResult: null,
    currentMonthAlertsCache: [],
    currentAccountBalancesARS: {},
    currentAccountBalancesUSD: {},
    brokerEarningsARS: {},
    brokerEarningsUSD: {},
    creditCardDebtARS: {},
    creditCardDebtUSD: {},
    editingTransactionId: null,
    selectedCategoryHistoryName: null,
    selectedCategoryHistoryRange: 6,
    selectedInvestmentHistoryRange: 6,
    ragViewMode: localStorage.getItem('sf_rag_view_mode') || 'NATURALEZA',
    ragExpandedGroups: new Set(),
    fundingRulesConfig: {
        priorityOrder: ['Efectivo', 'Mercado Pago Dante', 'Mercado Pago Lore', 'Santander', 'Galicia'],
        categoryRules: {},
        cardAccountMap: {
            'Tarjeta de Crédito Santander': 'Santander',
            'Tarjeta de Crédito Galicia': 'Galicia',
            'Tarjeta de Crédito Mercado Pago': 'Mercado Pago Dante'
        }
    },
    cachedPaymentSuggestions: [],
    cachedPaymentCoverageMap: {},
    cachedCatGastosMap: {},
    monthlyReconciliation: {},
    historyVisibleLimit: 150,
    lastFilteredHistoryList: []
};

/**
 * Sanitiza cadenas de texto antes de inyectarlas en el DOM (Protección XSS)
 */
export const APP_VERSION = '9.23';

export function withAssetVersion(assetPath) {
    if (!assetPath || typeof assetPath !== 'string') return assetPath;
    if (assetPath.startsWith('http://') || assetPath.startsWith('https://') || assetPath.startsWith('./') === false && assetPath.startsWith('js/') === false && assetPath.startsWith('css/') === false) {
        return assetPath;
    }
    const cleanPath = assetPath.split('?')[0];
    return `${cleanPath}?v=${APP_VERSION}`;
}

export function formatUSD(val) {
    const num = Number(val) || 0;
    const clean = Math.abs(num) < 0.005 ? 0 : num;
    const absStr = Math.abs(clean).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${clean < 0 ? '-' : ''}u$d ${absStr}`;
}

export function formatSignedUSD(val) {
    const num = Number(val) || 0;
    if (Math.abs(num) < 0.005) return 'u$d 0,00';
    const absStr = Math.abs(num).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    return `${num > 0 ? '+' : '-'}u$d ${absStr}`;
}

export function formatInvestmentReturnParts(rendARS, rendUSD, fxRate = 1) {
    const rARS = Number(rendARS) || 0;
    const rUSD = Number(rendUSD) || 0;
    const hasARS = Math.abs(rARS) >= 0.5;
    const hasUSD = Math.abs(rUSD) >= 0.005;

    if (!hasARS && !hasUSD) {
        return { text: '$0', tone: 'neutral' };
    }

    const safeFx = (Number(fxRate) > 0) ? Number(fxRate) : 1;
    let text = '$0';
    let netEquiv = 0;

    if (hasARS && !hasUSD) {
        const rounded = Math.round(Math.abs(rARS)).toLocaleString('es-AR');
        text = `${rARS > 0 ? '+' : '-'}$${rounded}`;
        netEquiv = rARS;
    } else if (!hasARS && hasUSD) {
        text = formatSignedUSD(rUSD);
        netEquiv = rUSD * safeFx;
    } else {
        const rounded = Math.round(Math.abs(rARS)).toLocaleString('es-AR');
        text = `${rARS > 0 ? '+' : '-'}$${rounded} (${formatSignedUSD(rUSD)})`;
        netEquiv = rARS + (rUSD * safeFx);
    }

    const tone = netEquiv > 0.01 ? 'positive' : (netEquiv < -0.01 ? 'negative' : 'neutral');
    return { text, tone };
}

export function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

export function getLocalDateString() {
    const d = new Date();
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
}

export function getPreviousMonthStr(currentPeriodo) {
    if (!currentPeriodo) return getLocalDateString().substring(0, 7);
    const parts = currentPeriodo.split('-');
    let year = parseInt(parts[0], 10);
    let month = parseInt(parts[1], 10) - 1;
    if (month === 0) {
        month = 12;
        year -= 1;
    }
    return `${year}-${String(month).padStart(2, '0')}`;
}

export function saveOfflineQueue(batch) {
    try {
        const queue = JSON.parse(localStorage.getItem('sf_offline_queue') || '[]');
        const updated = queue.concat(batch);
        localStorage.setItem('sf_offline_queue', JSON.stringify(updated));
    } catch (e) {
        console.error('Error al guardar cola offline:', e);
    }
}

export async function syncOfflineQueue(onSuccess) {
    if (!navigator.onLine) return;
    try {
        const raw = localStorage.getItem('sf_offline_queue');
        if (!raw) return;
        const queue = JSON.parse(raw);
        if (!Array.isArray(queue) || queue.length === 0) return;

        const { _supabase } = await import(withAssetVersion('./supabaseClient.js'));
        const { error } = await _supabase.from('transacciones').insert(queue);
        if (!error) {
            localStorage.removeItem('sf_offline_queue');
            if (onSuccess) onSuccess();
        }
    } catch (e) {
        console.error('Error al sincronizar cola offline:', e);
    }
}

export async function fetchDynamicCategories() {
    try {
        let combined = [...CATEGORIAS_DEFAULT];
        if (state.currentUser) {
            const { _supabase } = await import(withAssetVersion('./supabaseClient.js'));
            const { data, error } = await _supabase
                .from('user_categories')
                .select('nombre_categoria')
                .eq('user_id', state.currentUser.id);

            if (!error && data) {
                const customNames = data.map(d => d.nombre_categoria);
                combined = [...new Set([...combined, ...customNames])];
            }
        }
        combined.sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));
        state.misCategoriasUnificadas = combined;
        return combined;
    } catch (e) {
        state.misCategoriasUnificadas = [...CATEGORIAS_DEFAULT];
        return state.misCategoriasUnificadas;
    }
}
