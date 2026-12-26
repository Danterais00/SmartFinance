import { state, CUENTAS_COMITENTES, CUENTAS_COMITENTES_META, resolveCategoryNature, escapeHTML, formatUSD, formatInvestmentReturnParts, getLocalDateString } from './state.js?v=9.23';
import { TIPO_CAMBIO_PRESUPUESTO } from './supabaseClient.js?v=9.23';
import { convertTransactionToARS, isComputableBudgetExpense, buildDailyBudgetFlowData, buildMonthlyInvestmentReturnsData } from './financeEngine.js?v=9.23';

const performanceCharts = {
    FIJO: null,
    ESENCIAL: null,
    DISCRECIONAL: null
};
const performanceScaleModes = {
    FIJO: 'linear',
    ESENCIAL: 'linear',
    DISCRECIONAL: 'linear'
};
let historyChart = null;
let categoryHistoryChartInstance = null;
let dailyBudgetFlowChart = null;
let dailyBudgetFlowScaleMode = 'linear';
let investmentReturnsChart = null;
let investmentReturnsScaleMode = 'linear';
let investmentReturnsHasNeg = false;

export const INVESTMENT_PLATFORM_COLORS = {
    'Inviu': { bg: 'rgba(59, 130, 246, 0.85)', border: '#3b82f6' },
    'Balanz': { bg: 'rgba(16, 185, 129, 0.85)', border: '#10b981' },
    'Bull Market Brokers': { bg: 'rgba(245, 158, 11, 0.85)', border: '#f59e0b' },
    'Mercado Pago Dante': { bg: 'rgba(168, 85, 247, 0.85)', border: '#a855f7' }
};

/**
 * Control de Zoom Desacoplado por Zonas de Eje (Rueda del ratón activa en Eje Y y Eje X)
 */
function setupDecoupledZoom(canvasId, getChartInstance, getIsLogScale = () => false, getAllowNegativeY = null) {
    const canvas = document.getElementById(canvasId);
    if (!canvas || canvas.dataset.zoomBound === 'true') return;

    let isDragging = false;
    let dragAxis = null;
    let lastY = 0; 
    let lastX = 0;

    const getAxisZone = (clientX, clientY) => {
        const chart = getChartInstance();
        if (!chart || !chart.chartArea) return null;
        const rect = canvas.getBoundingClientRect();
        const x = clientX - rect.left;
        const y = clientY - rect.top;
        const ca = chart.chartArea;
        if (x <= ca.left) return 'y';
        if (y >= ca.bottom) return 'x';
        return 'chart';
    };

    const updateZoomDirection = (clientX, clientY) => {
        const chart = getChartInstance();
        if (!chart) return;
        const zone = getAxisZone(clientX, clientY);
        if (zone === 'y') {
            canvas.style.cursor = 'ns-resize';
        } else if (zone === 'x') {
            canvas.style.cursor = 'ew-resize';
        } else {
            canvas.style.cursor = 'default';
        }
    };

    canvas.addEventListener('wheel', (e) => {
        const chart = getChartInstance();
        if (!chart || !chart.chartArea) return;
        const zone = getAxisZone(e.clientX, e.clientY);

        if (zone === 'y') {
            e.preventDefault();
            const factor = e.deltaY > 0 ? 1.15 : 0.85;
            const isLog = getIsLogScale();
            const allowNeg = (typeof getAllowNegativeY === 'function') && !isLog && getAllowNegativeY();
            if (allowNeg) {
                let curMax = chart.options.scales.y.max ?? chart.scales.y.max;
                let curMin = chart.options.scales.y.min ?? chart.scales.y.min;
                let newMax = curMax > 0 ? Math.max(10000, curMax * factor) : curMax;
                let newMin = curMin < 0 ? Math.min(-10000, curMin * factor) : 0;
                chart.options.scales.y.min = newMin;
                chart.options.scales.y.max = newMax;
            } else {
                const pMin = isLog ? (typeof getAllowNegativeY === 'function' ? 100 : 500) : 0;
                let curMax = chart.options.scales.y.max ?? chart.scales.y.max;
                let newMax = curMax * factor;
                if (newMax <= pMin + 10000) newMax = pMin + 10000;

                chart.options.scales.y.min = pMin;
                chart.options.scales.y.max = newMax;
            }
            chart.update('none');
        } else if (zone === 'x') {
            e.preventDefault();
            const factor = e.deltaY > 0 ? 1.2 : 0.8;
            chart.zoom({ x: factor });
        }
    }, { capture: true, passive: false });

    canvas.addEventListener('mousedown', (e) => {
        const chart = getChartInstance();
        if (!chart) return;
        const zone = getAxisZone(e.clientX, e.clientY);
        const isRightClick = (e.button === 2);
        
        if (zone === 'y' || isRightClick) {
            isDragging = true; 
            dragAxis = 'y';
        } else if (zone === 'x') {
            isDragging = true; 
            dragAxis = 'x';
        }

        if (isDragging) {
            const rect = canvas.getBoundingClientRect();
            lastY = e.clientY - rect.top;
            lastX = e.clientX - rect.left;
            if (e.cancelable && zone !== 'chart') e.preventDefault();
        }
    });

    window.addEventListener('mousemove', (e) => {
        const chart = getChartInstance();
        if (!chart) return;
        const rect = canvas.getBoundingClientRect();
        const currentY = e.clientY - rect.top;
        const currentX = e.clientX - rect.left;

        if (isDragging) {
            if (dragAxis === 'y') {
                const delta = currentY - lastY;
                const factor = delta > 0 ? 1.05 : 0.95;
                const isLog = getIsLogScale();
                const allowNeg = (typeof getAllowNegativeY === 'function') && !isLog && getAllowNegativeY();
                if (allowNeg) {
                    let curMax = (chart.options.scales.y.max ?? chart.scales.y.max);
                    let curMin = (chart.options.scales.y.min ?? chart.scales.y.min);
                    let newMax = curMax > 0 ? Math.max(1000, curMax * factor) : curMax;
                    let newMin = curMin < 0 ? Math.min(-1000, curMin * factor) : 0;
                    chart.options.scales.y.min = newMin;
                    chart.options.scales.y.max = newMax;
                } else {
                    const pMin = isLog ? (typeof getAllowNegativeY === 'function' ? 100 : 500) : 0;
                    let curMax = (chart.options.scales.y.max || chart.scales.y.max);
                    let newMax = curMax * factor;
                    if (newMax <= pMin + 100) newMax = pMin + 100;
                    
                    chart.options.scales.y.min = pMin;
                    chart.options.scales.y.max = newMax;
                }
                chart.update('none');
                lastY = currentY;
            } else if (dragAxis === 'x') {
                const delta = currentX - lastX;
                const shift = Math.round(-delta / 15);
                if (shift !== 0) {
                    let xScale = chart.scales.x;
                    let min = chart.options.scales.x.min ?? xScale.min;
                    let max = chart.options.scales.x.max ?? xScale.max;
                    let newMin = min + shift;
                    let newMax = max - shift;
                    if (newMax <= newMin) newMax = newMin + 1;
                    const maxLimit = chart.data.labels.length - 1;
                    chart.options.scales.x.min = Math.max(0, newMin);
                    chart.options.scales.x.max = Math.min(maxLimit, newMax);
                    chart.update('none');
                    lastX = currentX;
                }
            }
            if (e.cancelable) e.preventDefault();
        } else {
            updateZoomDirection(e.clientX, e.clientY);
        }
    });

    window.addEventListener('mouseup', () => {
        if (isDragging) {
            isDragging = false;
            dragAxis = null;
            canvas.style.cursor = 'default';
        }
    });

    canvas.dataset.zoomBound = 'true';
}

/**
 * Gráfico Donut de Liquidez Operativa (ARS puro en cifra principal)
 * Leyenda con importes en pesos alineados a la derecha y dólares debajo
 */
export function renderPortfolioPieChart(balancesARS, balancesUSD = {}) {
    const container = document.getElementById('pie-chart-container');
    const legend = document.getElementById('pie-chart-legend');
    if (!container || !legend) return;

    const accounts = [
        { name: 'Santander', color: '#ef4444' },
        { name: 'Efectivo', color: '#ec4899' },
        { name: 'Mercado Pago Dante', color: '#3b82f6' },
        { name: 'Mercado Pago Lore', color: '#a855f7' },
        { name: 'Galicia', color: '#f59e0b' }
    ];

    let totalPositiveARS = 0;
    let totalNetARS = 0;
    let totalNetUSD = 0;
    const items = accounts.map(acc => {
        const valARS = parseFloat(balancesARS[acc.name]) || 0;
        const valUSD = parseFloat(balancesUSD[acc.name]) || 0;
        const sliceVal = Math.max(0, valARS);
        totalPositiveARS += sliceVal;
        totalNetARS += valARS;
        totalNetUSD += valUSD;

        return { 
            ...acc, 
            value: valARS,
            sliceVal,
            valUSD
        };
    });

    const size = 230;
    const strokeWidth = 38;
    const radius = (size - strokeWidth) / 2;
    const circumference = 2 * Math.PI * radius;
    let accumulatedOffset = 0;

    let circlesHTML = '';
    if (totalPositiveARS <= 0) {
        circlesHTML = `<circle cx="${size/2}" cy="${size/2}" r="${radius}" fill="none" stroke="#252538" stroke-width="${strokeWidth}" />`;
    } else {
        items.forEach(item => {
            if (item.sliceVal <= 0) return;
            const ratio = item.sliceVal / totalPositiveARS;
            const strokeDasharray = `${ratio * circumference} ${circumference}`;
            const strokeDashoffset = -accumulatedOffset;
            accumulatedOffset += ratio * circumference;

            circlesHTML += `
                <circle 
                    cx="${size/2}" 
                    cy="${size/2}" 
                    r="${radius}" 
                    fill="none" 
                    stroke="${item.color}" 
                    stroke-width="${strokeWidth}" 
                    stroke-dasharray="${strokeDasharray}" 
                    stroke-dashoffset="${strokeDashoffset}" 
                    style="transition: stroke-dasharray 0.4s ease, stroke-dashoffset 0.4s ease;"
                />
            `;
        });
    }

    const formattedTotalARS = `${totalNetARS < 0 ? '-' : ''}$${Math.round(Math.abs(totalNetARS)).toLocaleString('es-AR')}`;
    const formattedTotalUSD = formatUSD(totalNetUSD);

    container.innerHTML = `
        <svg class="liquidity-pie-svg" viewBox="0 0 ${size} ${size}" style="width: 100%; height: 100%; transform: rotate(-90deg); overflow: visible;">
            ${circlesHTML}
            <g style="transform: rotate(90deg); transform-origin: ${size/2}px ${size/2}px;">
                <text 
                    x="${size/2}" 
                    y="${size/2 - 8}" 
                    text-anchor="middle" 
                    dominant-baseline="central" 
                    fill="#ffffff" 
                    font-family="Urbanist, sans-serif" 
                    font-weight="800" 
                    font-size="18.5"
                >${formattedTotalARS}</text>
                <text 
                    x="${size/2}" 
                    y="${size/2 + 12}" 
                    text-anchor="middle" 
                    dominant-baseline="central" 
                    fill="#60a5fa" 
                    font-family="Urbanist, sans-serif" 
                    font-weight="700" 
                    font-size="11.5"
                >${formattedTotalUSD}</text>
            </g>
        </svg>
    `;

    legend.innerHTML = items.map(item => {
        let fontColor = item.value < 0 ? 'var(--danger)' : '#ffffff';
        const usdBadge = Math.abs(item.valUSD) >= 0.005
            ? `<span class="sub-usd-val">(${formatUSD(item.valUSD)})</span>`
            : '';

        return `
            <div class="legend-flat-item">
                <span class="label-bank">
                    <span class="account-dot" style="background:${item.color};"></span>
                    <span>${escapeHTML(item.name)}</span>
                </span>
                <div class="value-bank">
                    <span style="color:${fontColor};">$${item.value.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    ${usdBadge}
                </div>
            </div>
        `;
    }).join('');
}

/**
 * Fichas de Inversiones Patrimoniales
 */
export function renderSavingsPatrimonialTab(balancesARS, balancesUSD, brokerARS, brokerUSD) {
    const area = document.getElementById('brokers-cards-area');
    if (!area) return;
    area.innerHTML = '';

    CUENTAS_COMITENTES.forEach(b => {
        let saldoARS = balancesARS[b] || 0;
        let saldoUSD = balancesUSD[b] || 0;
        let rendARS = brokerARS[b] || 0;
        let rendUSD = brokerUSD[b] || 0;

        if (b === 'Balanz' && !saldoARS && !saldoUSD) {
            saldoARS = (balancesARS['Balanz Capital'] || 0) || saldoARS;
            saldoUSD = (balancesUSD['Balanz Capital'] || 0) || saldoUSD;
            rendARS = (brokerARS['Balanz Capital'] || 0) || rendARS;
            rendUSD = (brokerUSD['Balanz Capital'] || 0) || rendUSD;
        }

        const totalEquivARS = saldoARS + (saldoUSD * TIPO_CAMBIO_PRESUPUESTO);
        const subtitle = CUENTAS_COMITENTES_META[b]?.subtitle || '';
        const subtitleHTML = subtitle
            ? `<div class="broker-subtitle">${escapeHTML(subtitle)}</div>`
            : '';
        const rendInfo = formatInvestmentReturnParts(rendARS, rendUSD, TIPO_CAMBIO_PRESUPUESTO);
        const rendColor = rendInfo.tone === 'positive'
            ? 'var(--primary)'
            : (rendInfo.tone === 'negative' ? 'var(--danger)' : 'var(--text-muted)');

        area.innerHTML += `
            <div class="broker-card">
                <div class="broker-header">
                    <div class="broker-title"><i class="fa-solid fa-vault"></i> ${escapeHTML(b)}</div>
                    ${subtitleHTML}
                </div>
                <div style="font-size: 19px; font-weight: 700; font-family: 'Urbanist'; color: #fff;">
                    $${Math.round(totalEquivARS).toLocaleString('es-AR')}
                </div>
                <div style="display: flex; justify-content: space-between; font-size: 11px; color: var(--text-muted); border-top: 1px solid var(--border-color); padding-top: 8px;">
                    <span>ARS: $${Math.round(saldoARS).toLocaleString('es-AR')}</span>
                    <span>USD: ${formatUSD(saldoUSD)}</span>
                </div>
                <div style="font-size: 11px; color: ${rendColor}; font-weight: 600;">
                    Rendimiento Mes: ${rendInfo.text}
                </div>
            </div>
        `;
    });
}

/**
 * Renderiza un gráfico individual de barras agrupadas por naturaleza del gasto
 * ordenado de mayor a menor Gasto Real.
 */
function renderSingleNaturePerformanceChart(natKey, categoriesMes) {
    const keyLower = natKey.toLowerCase();
    const canvasId = `perf-canvas-${keyLower}`;
    const emptyId = `perf-empty-${keyLower}`;
    const canvas = document.getElementById(canvasId);
    const emptyEl = document.getElementById(emptyId);
    if (!canvas) return;

    if (performanceCharts[natKey]) {
        performanceCharts[natKey].destroy();
        performanceCharts[natKey] = null;
    }

    const groupItems = (categoriesMes || [])
        .filter(c => resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc) === natKey)
        .sort((a, b) => {
            const gDiff = (parseFloat(b.gasto) || 0) - (parseFloat(a.gasto) || 0);
            if (Math.abs(gDiff) > 0.001) return gDiff;
            const mDiff = (parseFloat(b.meta) || 0) - (parseFloat(a.meta) || 0);
            if (Math.abs(mDiff) > 0.001) return mDiff;
            return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
        });

    if (groupItems.length === 0) {
        canvas.style.display = 'none';
        if (emptyEl) emptyEl.style.display = 'flex';
        return;
    }

    canvas.style.display = 'block';
    if (emptyEl) emptyEl.style.display = 'none';

    const scaleMode = performanceScaleModes[natKey] || 'linear';
    const isLog = (scaleMode === 'logarithmic');
    const labels = groupItems.map(c => c.nombre);

    const metaRealVals = groupItems.map(c => parseFloat(c.meta) || 0);
    const gastoRealVals = groupItems.map(c => parseFloat(c.gasto) || 0);
    const estadosList = groupItems.map(c => c.estado || 'N/D');

    const metaPlotVals = metaRealVals.map(v => (isLog && v <= 0) ? 500 : Math.max(0, v));
    const gastoPlotVals = gastoRealVals.map(v => (isLog && v <= 0) ? 500 : Math.max(0, v));

    const ctx = canvas.getContext('2d');
    performanceCharts[natKey] = new window.Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Presupuesto Meta ($)',
                    data: metaPlotVals,
                    realVals: metaRealVals,
                    estadosList: estadosList,
                    backgroundColor: 'rgba(59, 130, 246, 0.85)',
                    borderColor: '#3b82f6',
                    borderWidth: 1,
                    borderRadius: 5,
                    barPercentage: 0.78,
                    categoryPercentage: 0.72,
                    maxBarThickness: 34
                },
                {
                    label: 'Gasto Real ($)',
                    data: gastoPlotVals,
                    realVals: gastoRealVals,
                    estadosList: estadosList,
                    backgroundColor: 'rgba(239, 68, 68, 0.85)',
                    borderColor: '#ef4444',
                    borderWidth: 1,
                    borderRadius: 5,
                    barPercentage: 0.78,
                    categoryPercentage: 0.72,
                    maxBarThickness: 34
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            scales: {
                x: {
                    ticks: {
                        color: '#9ca3af',
                        autoSkip: false,
                        maxRotation: 45,
                        minRotation: 0,
                        font: { size: 10, weight: '600' }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                },
                y: {
                    type: scaleMode,
                    min: isLog ? 500 : 0,
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10 },
                        callback: function(val) {
                            if (isLog && val === 500) return '$0 (Piso)';
                            return '$' + Number(val).toLocaleString('es-AR');
                        }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                }
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#f3f4f6',
                        font: { family: 'Inter', weight: '600', size: 11 },
                        usePointStyle: true,
                        boxWidth: 8
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(20, 20, 31, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: '#252538',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: 13, weight: '700' },
                    bodyFont: { size: 12 },
                    callbacks: {
                        label: function(context) {
                            const ds = context.dataset;
                            const label = ds.label || '';
                            const val = (ds.realVals && ds.realVals[context.dataIndex] !== undefined)
                                ? ds.realVals[context.dataIndex]
                                : context.parsed.y;
                            return ` ${label}: $${Number(val).toLocaleString('es-AR')}`;
                        },
                        afterBody: function(contexts) {
                            if (!contexts || contexts.length === 0) return '';
                            const ctx0 = contexts[0];
                            const estado = ctx0.dataset.estadosList?.[ctx0.dataIndex] || 'N/D';
                            return ` Semáforo: ${estado}`;
                        }
                    }
                },
                zoom: {
                    pan: { enabled: true, mode: 'x', threshold: 5 },
                    zoom: { wheel: { enabled: false }, pinch: { enabled: true }, mode: 'x' },
                    limits: { y: { min: isLog ? 500 : 0 } }
                }
            }
        }
    });

    setupDecoupledZoom(canvasId, () => performanceCharts[natKey], () => performanceScaleModes[natKey] === 'logarithmic');
}

/**
 * GRÁFICOS 1A, 1B y 1C: Desempeño por Categoría desglosado por Naturaleza del Gasto (Mes Activo)
 */
export function renderInteractiveChart(categoriesMes) {
    const allCats = [...(categoriesMes || [])].sort((a, b) =>
        a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })
    );
    state.cachedCategoriesDataForChart = allCats;

    ['FIJO', 'ESENCIAL', 'DISCRECIONAL'].forEach(natKey => {
        renderSingleNaturePerformanceChart(natKey, allCats);
    });
}

/**
 * GRÁFICO 2: Evolución Histórica por Categoría (Combo Chart + Micro KPIs)
 */
export function renderCategoryHistoryChart(categoryName, monthsCount) {
    const canvas = document.getElementById('category-history-canvas');
    if (!canvas) return;

    const categoriasDisponibles = (state.misCategoriasUnificadas && state.misCategoriasUnificadas.length > 0)
        ? state.misCategoriasUnificadas
        : ['Supermercado', 'Farmacia', 'Nafta', 'Restaurantes'];

    if (!categoryName) {
        categoryName = state.selectedCategoryHistoryName || 
            (categoriasDisponibles.includes('Supermercado') ? 'Supermercado' : categoriasDisponibles[0]);
    }
    state.selectedCategoryHistoryName = categoryName;

    const n = parseInt(monthsCount, 10) || state.selectedCategoryHistoryRange || 6;
    state.selectedCategoryHistoryRange = n;

    const selectEl = document.getElementById('cat-history-category-select');
    if (selectEl) {
        if (selectEl.options.length === 0) {
            selectEl.innerHTML = "";
            categoriasDisponibles.forEach(c => {
                const opt = document.createElement('option');
                opt.value = c;
                opt.innerText = c;
                selectEl.appendChild(opt);
            });
        }
        selectEl.value = categoryName;
    }

    const monthSelector = document.getElementById('global-month-selector');
    const activePeriod = monthSelector ? monthSelector.value : getLocalDateString().substring(0, 7);

        const [actY, actM] = activePeriod.split('-').map(Number);
    
    // AUD-N08: No promediar meses futuros vacíos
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
    for (let i = n - 1; i >= 0; i--) {
        let curM = limitM - i;
        let curY = limitY;
        while (curM <= 0) {
            curM += 12;
            curY -= 1;
        }
        const pStr = `${curY}-${String(curM).padStart(2, '0')}`;
        const lbl = `${mesesAbrev[curM - 1]} ${String(curY).substring(2)}`;
        timeline.push({ periodo: pStr, label: lbl });
    }

    let totalGasto = 0;
    let totalMeta = 0;
    let monthsWithMeta = 0;
    let monthsInTarget = 0;
    let maxGasto = 0;
    let maxGastoMonth = '';

    const labels = [];
    const gastoData = [];
    const metaData = [];
    const barColors = [];
    const barBorderColors = [];
    const details = [];

    timeline.forEach(m => {
        labels.push(m.label);

        const budgetItem = (state.allBudgetDataHistorico || []).find(b => b.periodo === m.periodo && b.nombre === categoryName);
        const metaVal = budgetItem ? (parseFloat(budgetItem.presupuesto_mensual) || 0) : 0;
        metaData.push(metaVal);
        totalMeta += metaVal;

        let gastoVal = 0;
        (state.globalTransData || []).forEach(t => {
            if (t.fecha && t.fecha.substring(0, 7) === m.periodo && isComputableBudgetExpense(t, categoryName)) {
                gastoVal += convertTransactionToARS(t);
            }
        });

        gastoData.push(gastoVal);
        totalGasto += gastoVal;

        if (gastoVal > maxGasto) {
            maxGasto = gastoVal;
            maxGastoMonth = m.label;
        }

        if (metaVal > 0) {
            monthsWithMeta++;
            if (gastoVal <= metaVal) {
                monthsInTarget++;
                barColors.push('rgba(16, 185, 129, 0.85)'); // Target (Verde)
                barBorderColors.push('#10b981');
            } else if (gastoVal <= metaVal * 1.10) {
                barColors.push('rgba(245, 158, 11, 0.85)'); // Riesgo (Amarillo)
                barBorderColors.push('#f59e0b');
            } else {
                barColors.push('rgba(239, 68, 68, 0.85)'); // Fuera (Rojo)
                barBorderColors.push('#ef4444');
            }
        } else {
            barColors.push('rgba(59, 130, 246, 0.85)'); // Azul neutral si no hubo meta
            barBorderColors.push('#3b82f6');
        }

        details.push({
            periodo: m.periodo,
            label: m.label,
            gasto: gastoVal,
            meta: metaVal
        });
    });

    // Renderizar Micro-KPIs
    const kpiContainer = document.getElementById('cat-history-kpis-container');
    if (kpiContainer) {
        const avgGasto = n > 0 ? (totalGasto / n) : 0;
        let cumplimientoHTML = '';
        if (monthsWithMeta > 0) {
            const pct = Math.round((monthsInTarget / monthsWithMeta) * 100);
            const colorPct = pct >= 80 ? 'var(--primary)' : (pct >= 50 ? 'var(--warning)' : 'var(--danger)');
            cumplimientoHTML = `
                <div class="micro-kpi-card">
                    <span class="micro-kpi-title">Cumplimiento Meta</span>
                    <span class="micro-kpi-val" style="color: ${colorPct};">${pct}%</span>
                    <span class="micro-kpi-sub">${monthsInTarget} de ${monthsWithMeta} meses en meta</span>
                </div>
            `;
        } else {
            cumplimientoHTML = `
                <div class="micro-kpi-card">
                    <span class="micro-kpi-title">Mes Pico / Máximo</span>
                    <span class="micro-kpi-val">$${Math.round(maxGasto).toLocaleString('es-AR')}</span>
                    <span class="micro-kpi-sub">${escapeHTML(maxGastoMonth || 'Sin consumos')}</span>
                </div>
            `;
        }

        kpiContainer.innerHTML = `
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Gasto Acumulado (${n}M)</span>
                <span class="micro-kpi-val">$${Math.round(totalGasto).toLocaleString('es-AR')}</span>
                <span class="micro-kpi-sub">Total período</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Promedio Mensual</span>
                <span class="micro-kpi-val">$${Math.round(avgGasto).toLocaleString('es-AR')}</span>
                <span class="micro-kpi-sub">Por mes</span>
            </div>
            ${cumplimientoHTML}
        `;
    }

    if (categoryHistoryChartInstance) {
        categoryHistoryChartInstance.destroy();
    }

    const ctx = canvas.getContext('2d');
    categoryHistoryChartInstance = new window.Chart(ctx, {
        type: 'bar',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Presupuesto Meta ($)',
                    type: 'line',
                    data: metaData,
                    borderColor: '#38bdf8',
                    backgroundColor: '#38bdf8',
                    borderWidth: 2.5,
                    borderDash: [5, 5],
                    pointBackgroundColor: '#38bdf8',
                    pointBorderColor: '#fff',
                    pointBorderWidth: 1.5,
                    pointRadius: 4.5,
                    pointHoverRadius: 7,
                    tension: 0.15,
                    order: 1
                },
                {
                    label: 'Gasto Real ($)',
                    type: 'bar',
                    data: gastoData,
                    backgroundColor: barColors,
                    borderColor: barBorderColors,
                    borderWidth: 1,
                    borderRadius: 6,
                    barPercentage: 0.62,
                    categoryPercentage: 0.8,
                    order: 2
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            scales: {
                x: {
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10, weight: '600' }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                },
                y: {
                    min: 0,
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10 },
                        callback: function(val) {
                            return '$' + Number(val).toLocaleString('es-AR');
                        }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                }
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#f3f4f6',
                        font: { family: 'Inter', weight: '600', size: 11 },
                        usePointStyle: true,
                        boxWidth: 8
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(20, 20, 31, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: '#252538',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: 13, weight: '700' },
                    bodyFont: { size: 12 },
                    callbacks: {
                        label: function(context) {
                            return ` ${context.dataset.label}: $${Number(context.parsed.y).toLocaleString('es-AR')}`;
                        },
                        afterBody: function(contexts) {
                            if (!contexts || contexts.length === 0) return '';
                            const idx = contexts[0].dataIndex;
                            const d = details[idx];
                            if (!d) return '';
                            if (d.meta > 0) {
                                const diff = d.meta - d.gasto;
                                const statusTxt = diff >= 0 
                                    ? `🟢 Ahorro: +$${Math.round(diff).toLocaleString('es-AR')}`
                                    : `🔴 Exceso: -$${Math.round(Math.abs(diff)).toLocaleString('es-AR')}`;
                                return ` ${statusTxt}`;
                            }
                            return ' Sin presupuesto asignado';
                        }
                    }
                }
            }
        }
    });
}

/**
 * GRÁFICO 3: Tendencia Histórica Multimensual Consolidada
 */
export function renderInteractiveHistoryChart(historicalList) {
    state.cachedHistoricalDataForChart = historicalList || [];
    const canvas = document.getElementById('interactive-history-canvas');
    if (!canvas) return;

    if (historyChart) {
        historyChart.destroy();
    }

    if (!historicalList || historicalList.length === 0) return;

    const labels = historicalList.map(h => h.mes);
    const gastos = historicalList.map(h => h.gastoTotal);
    const presupuestos = historicalList.map(h => h.metaTotal);

    const ctx = canvas.getContext('2d');
    historyChart = new Chart(ctx, {
        type: 'line',
        data: {
            labels: labels,
            datasets: [
                {
                    label: 'Gasto Total ($)',
                    data: gastos,
                    borderColor: '#ef4444',
                    backgroundColor: 'rgba(239, 68, 68, 0.1)',
                    fill: true,
                    tension: 0.25,
                    pointRadius: 6,
                    pointHoverRadius: 9,
                    pointBackgroundColor: '#ef4444'
                },
                {
                    label: 'Presupuesto Total ($)',
                    data: presupuestos,
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59, 130, 246, 0.05)',
                    fill: true,
                    tension: 0.25,
                    pointRadius: 6,
                    pointHoverRadius: 9,
                    pointBackgroundColor: '#3b82f6'
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            scales: {
                x: {
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10, weight: '600' }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                },
                y: {
                    min: 0,
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10 },
                        callback: function(val) {
                            return '$' + Number(val).toLocaleString('es-AR');
                        }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                }
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#f3f4f6',
                        font: { family: 'Inter', weight: '600', size: 11 },
                        usePointStyle: true,
                        boxWidth: 8
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(20, 20, 31, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: '#252538',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: 13, weight: '700' },
                    bodyFont: { size: 12 },
                    callbacks: {
                        label: function(context) {
                            return ` ${context.dataset.label}: $${Number(context.parsed.y).toLocaleString('es-AR')}`;
                        },
                        afterBody: function(contexts) {
                            if (!contexts || contexts.length < 2) return '';
                            const gasto = contexts[0].parsed.y;
                            const meta = contexts[1].parsed.y;
                            const dif = meta - gasto;
                            const signo = dif >= 0 ? '🟢 Ahorro neto' : '🔴 Déficit neto';
                            return ` ${signo}: $${Math.abs(dif).toLocaleString('es-AR')}`;
                        }
                    }
                },
                zoom: {
                    pan: { enabled: true, mode: 'x', threshold: 5 },
                    zoom: { wheel: { enabled: true }, pinch: { enabled: true }, mode: 'x' },
                    limits: { y: { min: 0 } }
                }
            }
        }
    });

    setupDecoupledZoom('interactive-history-canvas', () => historyChart, false);
}

export function toggleInteractiveScale(natKey = 'FIJO') {
    const key = String(natKey || 'FIJO').toUpperCase();
    const nextMode = (performanceScaleModes[key] === 'linear') ? 'logarithmic' : 'linear';
    performanceScaleModes[key] = nextMode;

    const lbl = document.getElementById(`lbl-scale-mode-${key.toLowerCase()}`);
    if (lbl) {
        lbl.innerText = (nextMode === 'linear') ? 'Lineal' : 'Logarítmica';
        lbl.style.color = (nextMode === 'linear') ? 'var(--blue)' : 'var(--warning)';
    }
    renderSingleNaturePerformanceChart(key, state.cachedCategoriesDataForChart);
}

export function resetInteractiveZoom(natKey = 'FIJO') {
    const key = String(natKey || 'FIJO').toUpperCase();
    const chart = performanceCharts[key];
    if (chart) {
        delete chart.options.scales.x.min;
        delete chart.options.scales.x.max;
        delete chart.options.scales.y.max;
        chart.options.scales.y.min = (performanceScaleModes[key] === 'logarithmic') ? 500 : 0;
        chart.resetZoom();
        chart.update();
    }
}

export function resetInteractiveHistoryZoom() {
    if (historyChart) {
        delete historyChart.options.scales.x.min;
        delete historyChart.options.scales.x.max;
        delete historyChart.options.scales.y.max;
        historyChart.options.scales.y.min = 0;
        historyChart.resetZoom();
        historyChart.update();
    }
}

export function zoomPerformanceChart(natKey, axis, factor) {
    const key = String(natKey || 'FIJO').toUpperCase();
    const chart = performanceCharts[key];
    if (chart) {
        if (axis === 'x') {
            chart.zoom({ x: factor });
        } else {
            const pMin = (performanceScaleModes[key] === 'logarithmic') ? 500 : 0;
            let curMax = chart.options.scales.y.max ?? chart.scales.y.max;
            let newMax = curMax * factor;
            if (newMax <= pMin + 10000) newMax = pMin + 10000;
            chart.options.scales.y.min = pMin;
            chart.options.scales.y.max = newMax;
            chart.update('none');
        }
    }
}

export function zoomHistoryChart(factor) {
    if (historyChart) {
        let curMax = historyChart.options.scales.y.max ?? historyChart.scales.y.max;
        let newMax = curMax * factor;
        if (newMax <= 10000) newMax = 10000;
        historyChart.options.scales.y.min = 0;
        historyChart.options.scales.y.max = newMax;
        historyChart.update('none');
    }
}

/**
 * GRÁFICO 4 (6° Gráfico Analítico): Flujo de Gasto Diario y Consumo de Presupuesto (Mes Activo)
 */
export function renderDailyBudgetFlowChart() {
    const canvas = document.getElementById('daily-budget-flow-canvas');
    if (!canvas) return;

    if (dailyBudgetFlowChart) {
        dailyBudgetFlowChart.destroy();
        dailyBudgetFlowChart = null;
    }

    const selector = document.getElementById('global-month-selector');
    const activePeriod = selector ? selector.value : getLocalDateString().substring(0, 7);
    const flow = buildDailyBudgetFlowData(activePeriod, state.globalTransData || [], state.globalBudgetData || []);

    const isLog = (dailyBudgetFlowScaleMode === 'logarithmic');
    const mapPlot = (arr) => arr.map(v => (isLog ? Math.max(500, v) : v));

    const ctx = canvas.getContext('2d');
    dailyBudgetFlowChart = new window.Chart(ctx, {
        type: 'line',
        data: {
            labels: flow.labels,
            datasets: [
                {
                    label: 'Presupuesto Remanente ($)',
                    data: mapPlot(flow.remainingBudget),
                    realVals: flow.remainingBudget,
                    borderColor: '#3b82f6',
                    backgroundColor: 'rgba(59, 130, 246, 0.10)',
                    fill: true,
                    tension: 0.35,
                    borderWidth: 2.5,
                    pointRadius: 3.5,
                    pointHoverRadius: 6,
                    pointBackgroundColor: '#3b82f6',
                    order: 2
                },
                {
                    label: 'Gasto Diario ($)',
                    data: mapPlot(flow.dailySpend),
                    realVals: flow.dailySpend,
                    borderColor: '#ef4444',
                    backgroundColor: 'rgba(239, 68, 68, 0.15)',
                    fill: true,
                    tension: 0.35,
                    borderWidth: 2.5,
                    pointRadius: 4,
                    pointHoverRadius: 7,
                    pointBackgroundColor: '#ef4444',
                    order: 1
                },
                {
                    label: 'Ritmo Ideal Teórico ($)',
                    data: mapPlot(flow.idealPace),
                    realVals: flow.idealPace,
                    borderColor: '#10b981',
                    backgroundColor: 'transparent',
                    fill: false,
                    tension: 0,
                    borderWidth: 2,
                    borderDash: [6, 6],
                    pointRadius: 0,
                    pointHoverRadius: 5,
                    pointBackgroundColor: '#10b981',
                    order: 3
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            scales: {
                x: {
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10, weight: '600' },
                        autoSkip: false,
                        maxRotation: 0
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                },
                y: {
                    type: dailyBudgetFlowScaleMode,
                    ...(isLog ? { min: 500 } : { suggestedMin: 0 }),
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10 },
                        callback: function(val) {
                            if (isLog && val === 500) return '$0 (Piso)';
                            return '$' + Number(val).toLocaleString('es-AR');
                        }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                }
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#f3f4f6',
                        font: { family: 'Inter', weight: '600', size: 11 },
                        usePointStyle: true,
                        boxWidth: 8
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(20, 20, 31, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: '#252538',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: 13, weight: '700' },
                    bodyFont: { size: 12 },
                    callbacks: {
                        title: function(items) {
                            if (!items || !items.length) return '';
                            const idx = items[0].dataIndex;
                            return idx === 0 ? 'Inicio de Mes (Día 0)' : `Día ${idx} del mes`;
                        },
                        label: function(context) {
                            const ds = context.dataset;
                            const val = (ds.realVals && ds.realVals[context.dataIndex] !== undefined)
                                ? ds.realVals[context.dataIndex]
                                : context.parsed.y;
                            return ` ${ds.label}: $${Math.round(Number(val)).toLocaleString('es-AR')}`;
                        },
                        afterBody: function(items) {
                            if (!items || !items.length) return '';
                            const idx = items[0].dataIndex;
                            const acum = flow.cumulativeSpend[idx] ?? 0;
                            return ` Gasto Acumulado: $${Math.round(acum).toLocaleString('es-AR')}`;
                        }
                    }
                },
                zoom: {
                    pan: { enabled: true, mode: 'x', threshold: 5 },
                    zoom: { wheel: { enabled: false }, pinch: { enabled: true }, mode: 'x' },
                    limits: { y: { min: isLog ? 500 : undefined } }
                }
            }
        }
    });

    setupDecoupledZoom('daily-budget-flow-canvas', () => dailyBudgetFlowChart, () => dailyBudgetFlowScaleMode === 'logarithmic');
}

export function toggleDailyFlowScale() {
    dailyBudgetFlowScaleMode = (dailyBudgetFlowScaleMode === 'linear') ? 'logarithmic' : 'linear';
    const lbl = document.getElementById('lbl-scale-mode-daily-flow');
    if (lbl) {
        lbl.innerText = (dailyBudgetFlowScaleMode === 'linear') ? 'Lineal' : 'Logarítmica';
        lbl.style.color = (dailyBudgetFlowScaleMode === 'linear') ? 'var(--blue)' : 'var(--warning)';
    }
    renderDailyBudgetFlowChart();
}

export function resetDailyFlowZoom() {
    if (dailyBudgetFlowChart) {
        delete dailyBudgetFlowChart.options.scales.x.min;
        delete dailyBudgetFlowChart.options.scales.x.max;
        delete dailyBudgetFlowChart.options.scales.y.max;
        if (dailyBudgetFlowScaleMode === 'logarithmic') {
            dailyBudgetFlowChart.options.scales.y.min = 500;
        } else {
            delete dailyBudgetFlowChart.options.scales.y.min;
            dailyBudgetFlowChart.options.scales.y.suggestedMin = 0;
        }
        dailyBudgetFlowChart.resetZoom();
        dailyBudgetFlowChart.update();
    }
}

export function zoomDailyFlowChart(factor) {
    if (dailyBudgetFlowChart) {
        const pMin = (dailyBudgetFlowScaleMode === 'logarithmic') ? 500 : 0;
        let curMax = dailyBudgetFlowChart.options.scales.y.max ?? dailyBudgetFlowChart.scales.y.max;
        let newMax = curMax * factor;
        if (newMax <= pMin + 10000) newMax = pMin + 10000;
        dailyBudgetFlowChart.options.scales.y.min = pMin;
        dailyBudgetFlowChart.options.scales.y.max = newMax;
        dailyBudgetFlowChart.update('none');
    }
}


/**
 * GRÁFICO DE INVERSIONES: Rendimientos Mensuales por Plataforma (Barras Apiladas, ARS)
 */
export function renderInvestmentReturnsChart(monthsCount) {
    const canvas = document.getElementById('investment-returns-canvas');
    if (!canvas) return;

    const n = parseInt(monthsCount, 10) || state.selectedInvestmentHistoryRange || 6;
    state.selectedInvestmentHistoryRange = n;

    document.querySelectorAll('.btn-inv-range').forEach(btn => {
        btn.classList.toggle('active', parseInt(btn.getAttribute('data-range'), 10) === n);
    });

    const selector = document.getElementById('global-month-selector');
    const activePeriod = selector ? selector.value : getLocalDateString().substring(0, 7);

    const data = buildMonthlyInvestmentReturnsData({
        activePeriod,
        monthsCount: n,
        transactions: state.globalTransData || [],
        investmentAccounts: CUENTAS_COMITENTES
    });

    investmentReturnsHasNeg = Boolean(data.hasNegative);

    const fmtSignedARS = (val) => {
        const num = Number(val) || 0;
        if (Math.abs(num) < 0.5) return '$0';
        return `${num > 0 ? '+' : '-'}$${Math.round(Math.abs(num)).toLocaleString('es-AR')}`;
    };
    const toneColor = (val) => {
        const num = Number(val) || 0;
        if (Math.abs(num) < 0.5) return 'var(--text-muted)';
        return num > 0 ? 'var(--primary)' : 'var(--danger)';
    };

    const kpiContainer = document.getElementById('inv-returns-kpis-container');
    if (kpiContainer) {
        const bestSub = (data.bestMonth && data.bestMonth.label)
            ? escapeHTML(data.bestMonth.label)
            : 'Sin rendimientos';

        kpiContainer.innerHTML = `
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Rendimiento Acumulado (${n}M)</span>
                <span class="micro-kpi-val" style="color: ${toneColor(data.totalAccumulated)};">${fmtSignedARS(data.totalAccumulated)}</span>
                <span class="micro-kpi-sub">Suma de las 4 plataformas</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Promedio Mensual</span>
                <span class="micro-kpi-val" style="color: ${toneColor(data.monthlyAverage)};">${fmtSignedARS(data.monthlyAverage)}</span>
                <span class="micro-kpi-sub">Sobre ${n} meses</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Mejor Mes</span>
                <span class="micro-kpi-val" style="color: ${toneColor(data.bestMonth.value)};">${fmtSignedARS(data.bestMonth.value)}</span>
                <span class="micro-kpi-sub">${bestSub}</span>
            </div>
        `;
    }

    const isLog = (investmentReturnsScaleMode === 'logarithmic');
    const logNoteEl = document.getElementById('inv-returns-log-note');
    if (logNoteEl) {
        logNoteEl.style.display = (isLog && data.hasZeroOrNegativeSegment) ? 'inline-flex' : 'none';
    }

    if (investmentReturnsChart) {
        investmentReturnsChart.destroy();
        investmentReturnsChart = null;
    }

    const fallbackColors = [
        { bg: 'rgba(59, 130, 246, 0.85)', border: '#3b82f6' },
        { bg: 'rgba(16, 185, 129, 0.85)', border: '#10b981' },
        { bg: 'rgba(245, 158, 11, 0.85)', border: '#f59e0b' },
        { bg: 'rgba(168, 85, 247, 0.85)', border: '#a855f7' }
    ];

    const datasets = data.accounts.map((acc, idx) => {
        const pal = INVESTMENT_PLATFORM_COLORS[acc] || fallbackColors[idx % fallbackColors.length];
        const realVals = data.seriesByAccount[acc] || [];
        const plotVals = isLog
            ? realVals.map(v => (v > 0.005 ? Math.max(100, v) : null))
            : realVals;

        return {
            label: acc,
            data: plotVals,
            realVals,
            backgroundColor: pal.bg,
            borderColor: pal.border,
            borderWidth: 1,
            borderRadius: 4,
            barPercentage: 0.72,
            categoryPercentage: 0.75,
            maxBarThickness: 54
        };
    });

    const ctx = canvas.getContext('2d');
    investmentReturnsChart = new window.Chart(ctx, {
        type: 'bar',
        data: {
            labels: data.labels,
            datasets
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            animation: { duration: 300 },
            interaction: {
                mode: 'index',
                intersect: false
            },
            scales: {
                x: {
                    stacked: true,
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10, weight: '600' }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                },
                y: {
                    stacked: true,
                    type: investmentReturnsScaleMode,
                    ...(isLog ? { min: 100 } : (!data.hasNegative ? { min: 0 } : {})),
                    ticks: {
                        color: '#9ca3af',
                        font: { size: 10 },
                        callback: function(val) {
                            return '$' + Number(val).toLocaleString('es-AR');
                        }
                    },
                    grid: { color: 'rgba(37, 37, 56, 0.6)' }
                }
            },
            plugins: {
                legend: {
                    labels: {
                        color: '#f3f4f6',
                        font: { family: 'Inter', weight: '600', size: 11 },
                        usePointStyle: true,
                        boxWidth: 8
                    }
                },
                tooltip: {
                    backgroundColor: 'rgba(20, 20, 31, 0.95)',
                    titleColor: '#fff',
                    bodyColor: '#e5e7eb',
                    borderColor: '#252538',
                    borderWidth: 1,
                    padding: 12,
                    titleFont: { size: 13, weight: '700' },
                    bodyFont: { size: 12 },
                    callbacks: {
                        label: function(context) {
                            const ds = context.dataset;
                            const val = (ds.realVals && ds.realVals[context.dataIndex] !== undefined)
                                ? ds.realVals[context.dataIndex]
                                : (context.parsed.y || 0);
                            return ` ${ds.label}: ${fmtSignedARS(val)}`;
                        },
                        afterBody: function(items) {
                            if (!items || !items.length) return '';
                            const idx = items[0].dataIndex;
                            const total = data.monthlyTotals[idx] ?? 0;
                            const lines = [` Total Mes: ${fmtSignedARS(total)}`];
                            if (isLog) {
                                const omitted = data.accounts.filter(acc => (data.seriesByAccount[acc][idx] || 0) <= 0.005);
                                if (omitted.length > 0) {
                                    const negList = data.accounts
                                        .filter(acc => (data.seriesByAccount[acc][idx] || 0) < -0.005)
                                        .map(acc => `${acc}: ${fmtSignedARS(data.seriesByAccount[acc][idx])}`);
                                    if (negList.length > 0) {
                                        lines.push(` Omitidos en log: ${negList.join(', ')}`);
                                    }
                                }
                            }
                            return lines;
                        }
                    }
                },
                zoom: {
                    pan: { enabled: true, mode: 'x', threshold: 5 },
                    zoom: { wheel: { enabled: false }, pinch: { enabled: true }, mode: 'x' },
                    limits: { y: { min: isLog ? 100 : undefined } }
                }
            }
        }
    });

    setupDecoupledZoom(
        'investment-returns-canvas',
        () => investmentReturnsChart,
        () => investmentReturnsScaleMode === 'logarithmic',
        () => investmentReturnsHasNeg
    );
}

export function toggleInvestmentReturnsScale() {
    investmentReturnsScaleMode = (investmentReturnsScaleMode === 'linear') ? 'logarithmic' : 'linear';
    const lbl = document.getElementById('lbl-scale-mode-inv-returns');
    if (lbl) {
        lbl.innerText = (investmentReturnsScaleMode === 'linear') ? 'Lineal' : 'Logarítmica';
        lbl.style.color = (investmentReturnsScaleMode === 'linear') ? 'var(--blue)' : 'var(--warning)';
    }
    renderInvestmentReturnsChart(state.selectedInvestmentHistoryRange);
}

export function resetInvestmentReturnsZoom() {
    if (investmentReturnsChart) {
        delete investmentReturnsChart.options.scales.x.min;
        delete investmentReturnsChart.options.scales.x.max;
        delete investmentReturnsChart.options.scales.y.max;
        if (investmentReturnsScaleMode === 'logarithmic') {
            investmentReturnsChart.options.scales.y.min = 100;
        } else if (!investmentReturnsHasNeg) {
            investmentReturnsChart.options.scales.y.min = 0;
        } else {
            delete investmentReturnsChart.options.scales.y.min;
        }
        investmentReturnsChart.resetZoom();
        investmentReturnsChart.update();
    }
}

export function zoomInvestmentReturnsChart(factor) {
    if (investmentReturnsChart) {
        if (investmentReturnsScaleMode === 'logarithmic') {
            const pMin = 100;
            let curMax = investmentReturnsChart.options.scales.y.max ?? investmentReturnsChart.scales.y.max;
            let newMax = curMax * factor;
            if (newMax <= pMin + 1000) newMax = pMin + 1000;
            investmentReturnsChart.options.scales.y.min = pMin;
            investmentReturnsChart.options.scales.y.max = newMax;
        } else if (investmentReturnsHasNeg) {
            let curMax = investmentReturnsChart.options.scales.y.max ?? investmentReturnsChart.scales.y.max;
            let curMin = investmentReturnsChart.options.scales.y.min ?? investmentReturnsChart.scales.y.min;
            let newMax = curMax > 0 ? Math.max(10000, curMax * factor) : curMax;
            let newMin = curMin < 0 ? Math.min(-10000, curMin * factor) : 0;
            investmentReturnsChart.options.scales.y.min = newMin;
            investmentReturnsChart.options.scales.y.max = newMax;
        } else {
            let curMax = investmentReturnsChart.options.scales.y.max ?? investmentReturnsChart.scales.y.max;
            let newMax = curMax * factor;
            if (newMax <= 10000) newMax = 10000;
            investmentReturnsChart.options.scales.y.min = 0;
            investmentReturnsChart.options.scales.y.max = newMax;
        }
        investmentReturnsChart.update('none');
    }
}
