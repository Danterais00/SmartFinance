import { _supabase, fetchMarketData, TIPO_CAMBIO_PRESUPUESTO } from './supabaseClient.js?v=9.26';
import { 
    state, 
    CUENTAS_OPERATIVAS, 
    CUENTAS_COMITENTES, 
    CUENTAS_COMITENTES_META, 
    CUENTAS_TARJETAS,
    CUENTAS_SISTEMA_TOTAL, 
    MESES_ES, 
    escapeHTML,
    formatUSD,
    getLocalDateString, 
    getPreviousMonthStr, 
    NATURALEZA_META,
    resolveCategoryNature,
    saveOfflineQueue, 
    syncOfflineQueue, 
    fetchDynamicCategories,
    APP_VERSION,
    withAssetVersion 
} from './state.js?v=9.26';
import { 
    calcularEstadoRAG, 
    executeFinancialAuditEngine, 
    buildUnifiedTransactionBatch, 
    buildCreditCardClosingBatch,
    convertTransactionToARS,
    isComputableBudgetExpense,
    sortCategoriesByNature,
    evaluateCommitmentsAndAlerts,
    normalizeFundingRulesConfig,
    recommendPaymentSource,
    buildMonthlyPendingPaymentSuggestions,
    evaluateMonthlyReconciliation
} from './financeEngine.js?v=9.26';
import { 
    renderInteractiveChart, 
    renderInteractiveHistoryChart, 
    renderCategoryHistoryChart,
    renderPortfolioPieChart, 
    renderSavingsPatrimonialTab, 
    toggleInteractiveScale, 
    resetInteractiveZoom, 
    resetInteractiveHistoryZoom,
    zoomPerformanceChart,
    zoomHistoryChart,
    renderDailyBudgetFlowChart,
    toggleDailyFlowScale,
    resetDailyFlowZoom,
    zoomDailyFlowChart,
    renderInvestmentReturnsChart,
    toggleInvestmentReturnsScale,
    resetInvestmentReturnsZoom,
    zoomInvestmentReturnsChart
} from './charts.js?v=9.26';
import { exportAuditPDF } from './pdfReport.js?v=9.26';
import { parseVisaStatement } from './statementImporter.js?v=9.26';
import { renderChangelogTable } from './changelog.js?v=9.26';

let parsedStatementItems = [];

function getEndOfMonthDateStr(yyyyMm) {
    if (!yyyyMm || yyyyMm.length < 7) return getLocalDateString();
    const [y, m] = yyyyMm.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    return `${y}-${String(m).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
}

function getNextMonthStr(yyyyMm) {
    if (!yyyyMm || yyyyMm.length < 7) return getLocalDateString().substring(0, 7);
    let [y, m] = yyyyMm.split('-').map(Number);
    m += 1;
    if (m > 12) {
        m = 1;
        y += 1;
    }
    return `${y}-${String(m).padStart(2, '0')}`;
}

function updateIncomeAccrualOptions() {
    const sel = document.getElementById('uni-periodo-imputacion');
    const fechaInput = document.getElementById('uni-fecha');
    if (!sel) return;

    const fechaStr = (fechaInput && fechaInput.value) ? fechaInput.value : getLocalDateString();
    const basePeriod = fechaStr.substring(0, 7);
    const nextPeriod = getNextMonthStr(basePeriod);

    const formatPeriodLabel = (ym) => {
        const [y, m] = ym.split('-').map(Number);
        return `${MESES_ES[m - 1]} ${y}`;
    };

    sel.innerHTML = `
        <option value="">Mismo mes de cobro (${formatPeriodLabel(basePeriod)} - Caja)</option>
        <option value="${nextPeriod}">Devengar a ${formatPeriodLabel(nextPeriod)} (Mes siguiente)</option>
    `;

    // Añadir también el mes activo global si difiere de basePeriod y nextPeriod
    const globalSel = document.getElementById('global-month-selector');
    if (globalSel && globalSel.value && globalSel.value !== basePeriod && globalSel.value !== nextPeriod) {
        const opt = document.createElement('option');
        opt.value = globalSel.value;
        opt.innerText = `Devengar a ${formatPeriodLabel(globalSel.value)}`;
        sel.appendChild(opt);
    }
}

// EXPOSICIÓN GLOBAL UI
window.UI = {
    showToast(message, isError = false) {
        const container = document.getElementById('toast-container');
        if (!container) return;
        const toast = document.createElement('div');
        toast.className = `toast ${isError ? 'error' : ''}`;
        toast.innerHTML = `<i class="fa-solid ${isError ? 'fa-triangle-exclamation' : 'fa-circle-check'}"></i> ${escapeHTML(message)}`;
        container.appendChild(toast);
        setTimeout(() => {
            toast.style.animation = 'fadeOut 0.4s forwards';
            setTimeout(() => toast.remove(), 400);
        }, 3200);
    },

    showAppAlert(title, message) {
        const modal = document.getElementById('global-alert-modal');
        const t = document.getElementById('global-alert-title');
        const m = document.getElementById('global-alert-message');
        if (t) t.innerText = title;
        if (m) m.innerText = message;
        if (modal) modal.classList.add('is-open');
    },

    showAppConfirm(title, message, onConfirm) {
        const modal = document.getElementById('global-confirm-modal');
        const t = document.getElementById('global-confirm-title');
        const m = document.getElementById('global-confirm-message');
        const btnAction = document.getElementById('btn-confirm-action');
        const btnCancel = document.getElementById('btn-confirm-cancel');
        if (t) t.innerText = title;
        if (m) m.innerText = message;
        if (modal) modal.classList.add('is-open');

        const cleanup = () => {
            if (modal) modal.classList.remove('is-open');
            btnAction.onclick = null;
            btnCancel.onclick = null;
        };

        btnAction.onclick = () => {
            cleanup();
            if (onConfirm) onConfirm();
        };
        btnCancel.onclick = cleanup;
    },

    closeModal(modalId) {
        const m = document.getElementById(modalId);
        if (m) m.classList.remove('is-open');
        if (modalId === 'edit-transaction-modal') {
            state.editingTransactionId = null;
        }
    },

    openModal(modalId) {
        const m = document.getElementById(modalId);
        if (m) m.classList.add('is-open');
    },

    selectActionType(type, buttonEl) {
        const pills = document.querySelectorAll('#action-type-selector-group .btn-type-pill');
        pills.forEach(b => b.classList.remove('active'));

        if (buttonEl) {
            buttonEl.classList.add('active');
        } else {
            const target = document.querySelector(`#action-type-selector-group .btn-type-pill[data-type="${type}"]`);
            if (target) target.classList.add('active');
        }

        const uniTipo = document.getElementById('uni-tipo');
        if (uniTipo) uniTipo.value = type;

        if (typeof window.updateUnifiedFormUI === 'function') window.updateUnifiedFormUI();
    },

    editBudgetDirect(catName, currentMeta, currentFecha = '', currentNaturaleza = '') {
        const titleEl = document.getElementById('modal-edit-budget-title');
        const hiddenCat = document.getElementById('edit-budget-cat-name');
        const inputAmount = document.getElementById('edit-budget-amount');
        const inputDate = document.getElementById('edit-budget-date');
        const inputNat = document.getElementById('edit-budget-naturaleza');
        const selector = document.getElementById('global-month-selector');
        const activePeriod = selector ? selector.value : getLocalDateString().substring(0, 7);

        if (titleEl) titleEl.innerText = `Ajustar: ${catName}`;
        if (hiddenCat) hiddenCat.value = catName;
        if (inputAmount) inputAmount.value = currentMeta;
        if (inputNat) {
            inputNat.value = resolveCategoryNature(catName, currentNaturaleza, currentFecha);
        }

        if (inputDate) {
            const [curY, curM] = activePeriod.split('-').map(Number);
            const lastDay = new Date(curY, curM, 0).getDate();
            inputDate.min = `${activePeriod}-01`;
            inputDate.max = `${activePeriod}-${String(lastDay).padStart(2, '0')}`;

            if (currentFecha) {
                const parts = currentFecha.split('-');
                const rawDay = parts[2] ? parts[2].padStart(2, '0') : '10';
                const safeDay = Math.min(parseInt(rawDay, 10), lastDay);
                inputDate.value = `${activePeriod}-${String(safeDay).padStart(2, '0')}`;
            } else {
                inputDate.value = '';
            }
        }
        window.UI.openModal('modal-edit-budget');
    },

    deleteBudgetDirect(catName) {
        const selector = document.getElementById('global-month-selector');
        const periodo = selector ? selector.value : getLocalDateString().substring(0, 7);

        window.UI.showAppConfirm("Eliminar Presupuesto", `¿Deseas quitar la meta asignada a "${catName}" para el período ${periodo}?`, async () => {
            const { error } = await _supabase.from('categorias').delete().eq('user_id', state.currentUser.id).eq('nombre', catName).eq('periodo', periodo);
            if (error) { window.UI.showAppAlert("Error", error.message); } 
            else { window.UI.showToast(`Presupuesto eliminado`); loadUserDataFromDatabase(); }
        });
    },

    payPendingAlert(categoria, monto) {
        window.UI.closeModal('notifications-modal-center');
        switchView('view-rapido', 'btn-nav-rapido');
        window.UI.selectActionType('GASTO');

        const elCat = document.getElementById('uni-categoria');
        const elMonto = document.getElementById('uni-monto');
        const elConcepto = document.getElementById('uni-concepto');

        if (elCat) elCat.value = categoria;
        if (elMonto) elMonto.value = monto;
        if (elConcepto) elConcepto.value = `Pago vencimiento: ${categoria}`;
        if (typeof window.updateUnifiedFormUI === 'function') window.updateUnifiedFormUI();
    },

    openEditTransactionModal(id) {
        const t = state.globalTransData.find(item => String(item.id) === String(id));
        if (!t) {
            window.UI.showAppAlert("Error", "No se encontró el registro seleccionado para editar.");
            return;
        }

        state.editingTransactionId = t.id;

        const fFecha = document.getElementById('edit-form-fecha');
        const fImporte = document.getElementById('edit-form-importe');
        const fConcepto = document.getElementById('edit-form-concepto');
        const fMetodo = document.getElementById('edit-form-metodo');
        const fCategoria = document.getElementById('edit-form-categoria');
        const fMoneda = document.getElementById('edit-form-moneda');
        const fPresup = document.getElementById('edit-form-presupuestado');
        const fEsCredito = document.getElementById('edit-form-es-credito');
        const fExcluir = document.getElementById('edit-form-excluir');
        const boxEditExcluir = document.getElementById('box-edit-excluir');

        const rawMonto = parseFloat(t.monto) || 0;

        if (fFecha) fFecha.value = t.fecha || getLocalDateString();
        if (fImporte) fImporte.value = Math.abs(rawMonto);
        if (fConcepto) fConcepto.value = t.descripcion || '';
        if (fMetodo) fMetodo.value = t.cuenta || '';

        if (fCategoria) {
            const catVal = t.categoria || '';
            if (catVal && !Array.from(fCategoria.options).some(opt => opt.value === catVal)) {
                const legacyOpt = document.createElement('option');
                legacyOpt.value = catVal;
                legacyOpt.innerText = catVal;
                fCategoria.appendChild(legacyOpt);
            }
            fCategoria.value = catVal;
        }

        if (fMoneda) fMoneda.value = t.moneda || 'ARS';
        if (fPresup) fPresup.value = t.presupuestado || 'SI';
        if (fEsCredito) fEsCredito.value = (rawMonto < 0) ? 'true' : 'false';
        const esOperacionNoPresupuestable = (
            t.tipo !== 'gasto' ||
            !!t.transfer_group_id ||
            t.categoria === 'Transferencia Interna' ||
            t.categoria === 'Compra/Venta Divisas' ||
            t.categoria === 'Pago Tarjeta de Crédito' ||
            t.categoria === 'Ajuste Técnico Saldos'
        );
        if (boxEditExcluir) boxEditExcluir.style.display = esOperacionNoPresupuestable ? 'none' : 'flex';
        if (fExcluir) fExcluir.checked = (t.presupuestado === 'NO_COMPUTA');

        window.UI.openModal('edit-transaction-modal');
    },

    deleteTransaction(id) {
        const t = state.globalTransData.find(item => String(item.id) === String(id));
        if (!t) {
            window.UI.showAppAlert("Error", "No se encontró el movimiento a eliminar.");
            return;
        }

        const isTransfer = !!t.transfer_group_id;
        const montoNum = Math.abs(parseFloat(t.monto) || 0);
        const sym = t.moneda === 'USD' ? 'u$d' : '$';

        const titulo = isTransfer ? "Eliminar Movimiento Vinculado" : "Eliminar Movimiento";
        const mensaje = isTransfer
            ? `Este registro forma parte de una transferencia o cancelación de tarjeta ("${t.descripcion || 'Sin detalle'}"). ¿Deseas eliminar ambas patas de la operación para mantener la partida doble cuadrada?`
            : `¿Deseas eliminar permanentemente el registro "${t.descripcion || 'Sin detalle'}" por ${sym} ${montoNum.toLocaleString('es-AR')}?`;

        window.UI.showAppConfirm(titulo, mensaje, async () => {
            try {
                let res;
                if (isTransfer) {
                    res = await _supabase.from('transacciones').delete().eq('transfer_group_id', t.transfer_group_id);
                } else {
                    res = await _supabase.from('transacciones').delete().eq('id', t.id);
                }

                if (res.error) throw res.error;

                window.UI.showToast(isTransfer ? "Operación doble eliminada con éxito" : "Movimiento eliminado con éxito");
                await loadUserDataFromDatabase();
            } catch (err) {
                console.error("Error al eliminar movimiento:", err);
                window.UI.showAppAlert("Error al Eliminar", err.message);
            }
        });
    },

    toggleChat() {
        const panel = document.getElementById('chat-panel');
        const overlay = document.getElementById('chat-overlay');
        if (panel.classList.contains('is-open')) {
            panel.classList.remove('is-open');
            overlay.classList.remove('is-active');
        } else {
            panel.classList.add('is-open');
            overlay.classList.add('is-active');
            setTimeout(() => document.getElementById('chat-input')?.focus(), 300);
        }
    },

    sendDummyMessage(forcedText) {
        const input = document.getElementById('chat-input');
        const text = forcedText || input.value.trim();
        if (!text) return;
        
        const safeText = escapeHTML(text);
        const chatBody = document.getElementById('chat-body');
        chatBody.innerHTML += `
            <div class="chat-msg user">
                <div class="msg-bubble">${safeText}</div>
                <div class="chat-time">Ahora</div>
            </div>
        `;
        input.value = "";
        chatBody.scrollTop = chatBody.scrollHeight;

        setTimeout(() => {
            let responseHtml = `<em>[Modo Diseño]</em> Entiendo tu consulta sobre: "<strong>${safeText}</strong>". Próximamente me conectarán a la base de conocimiento de Supabase para responderte con exactitud.`;
            const queryLower = safeText.toLowerCase();
            
            if (queryLower.includes('importo') || queryLower.includes('excel')) {
                responseHtml = `Para importar tu Excel de Visa:<br><br>1. Ve a "Historial de Movimientos" y tocá <strong>Importar Consumos</strong>.<br>2. Elegí a qué tarjeta corresponden los gastos y en qué mes los vas a pagar.<br>3. Subí el Excel y quitá lo que ya tenías cargado.<br><br>¡Yo me encargo de imputar todo a tu presupuesto!`;
            } else if (queryLower.includes('duplicada') || queryLower.includes('huérfana') || queryLower.includes('partida doble')) {
                responseHtml = `En SmartFinance, las transferencias, pagos de tarjeta y compra de divisas usan <strong>partida doble</strong>. Si cargás solo el gasto y no marcás qué cuenta recibe el dinero, el sistema lo marca como "huérfano" porque el dinero parece desaparecer. Siempre usá el botón <strong>Pase / Tarjeta</strong> para estos casos.`;
            } else if (queryLower.includes('rag') || queryLower.includes('semáforo')) {
                responseHtml = `El semáforo <strong>RAG</strong> (Red, Amber, Green) te avisa cómo venís con tus metas:<br><br>🟢 <strong>Target:</strong> Gastaste igual o menos de lo planeado.<br>🟡 <strong>Riesgo:</strong> Te pasaste hasta un 10% del presupuesto.<br>🔴 <strong>Fuera:</strong> Excediste tu meta por más de un 10%.`;
            } else if (queryLower.includes('patrimonio') || queryLower.includes('activos') || queryLower.includes('tengo')) {
                const m = state.currentMonthMetrics;
                if (m) {
                    responseHtml = `Según tu corte al <strong>${m.cutoffDateStr}</strong>:<br><br>• Activos (ARS+USD): <strong>$${Math.round(m.totalActivos).toLocaleString('es-AR')}</strong><br>• Deuda Tarjetas: <strong>$${Math.round(m.deudaTarjetasTotal).toLocaleString('es-AR')}</strong><br>• Patrimonio Neto Real: <strong style="color:var(--primary);">$${Math.round(m.patrimonioNeto).toLocaleString('es-AR')}</strong>.`;
                } else {
                    responseHtml = `Por favor recargá la pantalla de Inicio para que pueda leer tus saldos en vivo.`;
                }
            } else if (queryLower.includes('deuda') || queryLower.includes('pasivo') || queryLower.includes('tarjeta')) {
                const m = state.currentMonthMetrics;
                if (m && m.deudaTarjetasTotal > 0) {
                    responseHtml = `Tu pasivo total exigible al <strong>${m.cutoffDateStr}</strong> es de <strong style="color:var(--danger);">-$${Math.round(m.deudaTarjetasTotal).toLocaleString('es-AR')}</strong> consolidando todas tus tarjetas.`;
                } else {
                    responseHtml = `Actualmente <strong>no tenés deuda exigible</strong> en tarjetas para el período activo.`;
                }
            }

            chatBody.innerHTML += `
                <div class="chat-msg bot">
                    <div class="msg-bubble">${responseHtml}</div>
                    <div class="chat-time">Ahora</div>
                </div>
            `;
            chatBody.scrollTop = chatBody.scrollHeight;
        }, 800);
    }
};

function switchView(targetViewId, targetTabBtnId) {
    document.querySelectorAll('.view-container').forEach(v => v.classList.remove('active'));
    document.querySelectorAll('.mobile-tab-bar .tab-item').forEach(b => b.classList.remove('active'));
    document.getElementById(targetViewId)?.classList.add('active');
    document.getElementById(targetTabBtnId)?.classList.add('active');
    if (targetViewId === 'view-mas' && document.getElementById('subview-graficos')?.classList.contains('active')) {
        refreshAnalyticsCharts();
    } else if (targetViewId === 'view-inversiones') {
        requestAnimationFrame(() => {
            renderInvestmentReturnsChart(state.selectedInvestmentHistoryRange);
        });
    }
    window.scrollTo({ top: 0, behavior: 'smooth' });
}

function refreshAnalyticsCharts() {
    requestAnimationFrame(() => {
        buildHistoricalChartData();
        renderInteractiveChart(state.cachedCategoriesDataForChart);
        renderCategoryHistoryChart(state.selectedCategoryHistoryName, state.selectedCategoryHistoryRange);
        renderDailyBudgetFlowChart();
    });
}

function switchSubTab(targetSubViewId, targetSubBtnId) {
    document.querySelectorAll('.subview-content').forEach(sv => sv.classList.remove('active'));
    document.querySelectorAll('.subtabs-nav .subtab-link').forEach(btn => btn.classList.remove('active'));
    document.getElementById(targetSubViewId)?.classList.add('active');
    document.getElementById(targetSubBtnId)?.classList.add('active');
    
    if (targetSubViewId === 'subview-graficos') {
        refreshAnalyticsCharts();
    }
}

function switchConfigSubTab(targetConfigSubViewId, targetConfigBtnId) {
    document.querySelectorAll('#view-config .config-subview-content').forEach(sv => sv.classList.remove('active'));
    document.querySelectorAll('#view-config .config-subtabs-nav .subtab-link').forEach(btn => btn.classList.remove('active'));
    document.getElementById(targetConfigSubViewId)?.classList.add('active');
    document.getElementById(targetConfigBtnId)?.classList.add('active');
}

function initMonthSelector() {
    const selector = document.getElementById('global-month-selector');
    const importMonthSelector = document.getElementById('import-target-period');
    if (!selector) return;
    const prevVal = selector.value;
    selector.innerHTML = "";
    if (importMonthSelector) importMonthSelector.innerHTML = "";

    const fechaBase = new Date(2026, 6, 1);
    const fechaActual = new Date();
    const fechaLimiteFutura = new Date(fechaActual.getFullYear(), fechaActual.getMonth() + 12, 1);
    let currentIter = new Date(fechaBase);
    let opciones = [];
    while (currentIter <= fechaLimiteFutura) {
        const y = currentIter.getFullYear();
        const m = String(currentIter.getMonth() + 1).padStart(2, '0');
        const val = `${y}-${m}`;
        const label = `${MESES_ES[currentIter.getMonth()]} ${y}`;
        opciones.unshift({ val, label });
        currentIter.setMonth(currentIter.getMonth() + 1);
    }
    opciones.forEach(opt => {
        const o = document.createElement('option');
        o.value = opt.val; o.innerText = opt.label;
        selector.appendChild(o);

        if (importMonthSelector) {
            const o2 = document.createElement('option');
            o2.value = opt.val; o2.innerText = opt.label;
            importMonthSelector.appendChild(o2);
        }
    });

    const mesActualStr = getLocalDateString().substring(0, 7);
    if (prevVal && Array.from(selector.options).some(o => o.value === prevVal)) {
        selector.value = prevVal;
        if (importMonthSelector) importMonthSelector.value = prevVal;
    } else if (Array.from(selector.options).some(o => o.value === mesActualStr)) {
        selector.value = mesActualStr;
        if (importMonthSelector) importMonthSelector.value = mesActualStr;
    }

    const preFechaInput = document.getElementById('pre-fecha');
    if (preFechaInput && selector) {
        const [y, m] = selector.value.split('-').map(Number);
        const lastDay = new Date(y, m, 0).getDate();
        preFechaInput.min = `${selector.value}-01`;
        preFechaInput.max = `${selector.value}-${String(lastDay).padStart(2, '0')}`;
    }

    updateIncomeAccrualOptions();
}

function populateSelectOptions() {
    const fillSelect = (id, options, keepFirst = false) => {
        const el = document.getElementById(id);
        if (!el) return;
        const firstOpt = keepFirst ? el.options[0] : null;
        el.innerHTML = "";
        if (firstOpt) el.appendChild(firstOpt);
        options.forEach(opt => { const o = document.createElement('option'); o.value = opt; o.innerText = opt; el.appendChild(o); });
    };
    fillSelect('uni-origen', CUENTAS_SISTEMA_TOTAL);
    fillSelect('uni-destino', CUENTAS_SISTEMA_TOTAL);
    fillSelect('uni-categoria', state.misCategoriasUnificadas);
    fillSelect('pre-cat', state.misCategoriasUnificadas);
    const preCatEl = document.getElementById('pre-cat');
    const preNatEl = document.getElementById('pre-naturaleza');
    const preFechaEl = document.getElementById('pre-fecha');
    if (preCatEl && preNatEl) {
        preNatEl.value = resolveCategoryNature(preCatEl.value, null, preFechaEl ? preFechaEl.value : null);
    }
    fillSelect('audit-cuenta', CUENTAS_OPERATIVAS);
    fillSelect('edit-form-metodo', CUENTAS_SISTEMA_TOTAL);
    fillSelect('edit-form-categoria', state.misCategoriasUnificadas);
    fillSelect('close-card-select', CUENTAS_TARJETAS);
    fillSelect('import-target-card', CUENTAS_TARJETAS);
    fillSelect('filter-cuenta', CUENTAS_SISTEMA_TOTAL, true);
    fillSelect('filter-categoria', state.misCategoriasUnificadas, true);
    
    fillSelect('cat-history-category-select', state.misCategoriasUnificadas);
    const catHistSel = document.getElementById('cat-history-category-select');
    if (catHistSel && state.selectedCategoryHistoryName) {
        catHistSel.value = state.selectedCategoryHistoryName;
    }
}

const FUNDING_RULES_STORAGE_PREFIX = 'sf_funding_rules_v96_';

function getFundingRulesStorageKey() {
    const uid = state.currentUser?.id || 'default';
    return `${FUNDING_RULES_STORAGE_PREFIX}${uid}`;
}

function getEffectiveFundingConfig() {
    const normalized = normalizeFundingRulesConfig(
        state.fundingRulesConfig,
        CUENTAS_SISTEMA_TOTAL,
        state.misCategoriasUnificadas,
        CUENTAS_TARJETAS
    );
    state.fundingRulesConfig = normalized;
    return normalized;
}

async function loadFundingRulesFromSupabase() {
    const fallbackRaw = localStorage.getItem(getFundingRulesStorageKey());
    let localCfg = null;
    if (fallbackRaw) {
        try { localCfg = JSON.parse(fallbackRaw); } catch (e) {}
    }

    if (!state.currentUser || !navigator.onLine) {
        state.fundingRulesConfig = normalizeFundingRulesConfig(
            localCfg,
            CUENTAS_SISTEMA_TOTAL,
            state.misCategoriasUnificadas,
            CUENTAS_TARJETAS
        );
        renderFundingRulesSettingsUI();
        return;
    }

    try {
        const { data, error } = await _supabase
            .from('user_funding_rules')
            .select('rules_json')
            .eq('user_id', state.currentUser.id)
            .maybeSingle();

        if (error) {
            // Si aún no existe la tabla o hay error transitorio, usa respaldo local sin interrumpir la carga
            state.fundingRulesConfig = normalizeFundingRulesConfig(
                localCfg,
                CUENTAS_SISTEMA_TOTAL,
                state.misCategoriasUnificadas,
                CUENTAS_TARJETAS
            );
        } else if (data && data.rules_json) {
            state.fundingRulesConfig = normalizeFundingRulesConfig(
                data.rules_json,
                CUENTAS_SISTEMA_TOTAL,
                state.misCategoriasUnificadas,
                CUENTAS_TARJETAS
            );
            localStorage.setItem(getFundingRulesStorageKey(), JSON.stringify(state.fundingRulesConfig));
        } else {
            state.fundingRulesConfig = normalizeFundingRulesConfig(
                localCfg,
                CUENTAS_SISTEMA_TOTAL,
                state.misCategoriasUnificadas,
                CUENTAS_TARJETAS
            );
        }
    } catch (e) {
        state.fundingRulesConfig = normalizeFundingRulesConfig(
            localCfg,
            CUENTAS_SISTEMA_TOTAL,
            state.misCategoriasUnificadas,
            CUENTAS_TARJETAS
        );
    }

    renderFundingRulesSettingsUI();
}

async function saveFundingRulesConfig(nextConfig, showFeedback = true) {
    const normalized = normalizeFundingRulesConfig(
        nextConfig,
        CUENTAS_SISTEMA_TOTAL,
        state.misCategoriasUnificadas,
        CUENTAS_TARJETAS
    );
    state.fundingRulesConfig = normalized;
    try {
        localStorage.setItem(getFundingRulesStorageKey(), JSON.stringify(normalized));
    } catch (e) {}

    if (state.currentUser && navigator.onLine) {
        try {
            const { error } = await _supabase
                .from('user_funding_rules')
                .upsert({
                    user_id: state.currentUser.id,
                    rules_json: normalized,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id' });

            if (error) {
                if (showFeedback) {
                    window.UI.showToast("Reglas guardadas localmente (verificá la tabla en Supabase para sincronizar)");
                }
                return;
            }
        } catch (e) {
            if (showFeedback) {
                window.UI.showToast("Reglas guardadas localmente");
            }
            return;
        }
    }

    if (showFeedback) {
        window.UI.showToast("Reglas de origen de fondos guardadas");
    }
}

function renderFundingRulesSettingsUI() {
    const cfg = getEffectiveFundingConfig();
    const listEl = document.getElementById('funding-priority-list');
    const tbodyEl = document.getElementById('funding-category-rules-tbody');
    const newCatAccSel = document.getElementById('new-cat-assigned-account');

    if (newCatAccSel) {
        const prevVal = newCatAccSel.value || 'AUTO';
        newCatAccSel.innerHTML = `<option value="AUTO">Automática (Según prioridad)</option>` +
            CUENTAS_SISTEMA_TOTAL.map(acc => `<option value="${escapeHTML(acc)}">${escapeHTML(acc)}</option>`).join('');
        newCatAccSel.value = Array.from(newCatAccSel.options).some(o => o.value === prevVal) ? prevVal : 'AUTO';
    }

    if (listEl) {
        listEl.innerHTML = cfg.priorityOrder.map((acc, idx) => {
            const isGal = (acc === 'Galicia');
            const badge = isGal
                ? `<span class="funding-role-tag">Solo categorías habilitadas / tarjeta Galicia</span>`
                : `<span class="funding-role-tag">Prioridad #${idx + 1}</span>`;
            return `
                <div class="funding-priority-row" data-acc="${escapeHTML(acc)}">
                    <div class="funding-priority-left">
                        <span class="funding-rank-num">${idx + 1}</span>
                        <span class="funding-acc-name">${escapeHTML(acc)}</span>
                        ${badge}
                    </div>
                    <div class="funding-priority-actions">
                        <button type="button" class="btn-zoom-action btn-prio-up" data-idx="${idx}" title="Subir prioridad" ${idx === 0 ? 'disabled' : ''}><i class="fa-solid fa-chevron-up"></i></button>
                        <button type="button" class="btn-zoom-action btn-prio-down" data-idx="${idx}" title="Bajar prioridad" ${idx === cfg.priorityOrder.length - 1 ? 'disabled' : ''}><i class="fa-solid fa-chevron-down"></i></button>
                    </div>
                </div>
            `;
        }).join('');
    }

    if (tbodyEl) {
        const cats = [...(state.misCategoriasUnificadas || [])]
            .filter(c => c !== 'Ajuste Técnico Saldos')
            .sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' }));

        tbodyEl.innerHTML = cats.map(cat => {
            const r = cfg.categoryRules[cat] || { assignedAccount: 'AUTO', allowGalicia: false };
            const isCardCat = CUENTAS_TARJETAS.includes(cat);
            const accOptions = [`<option value="AUTO" ${r.assignedAccount === 'AUTO' ? 'selected' : ''}>Automática (Según prioridad)</option>`]
                .concat(CUENTAS_SISTEMA_TOTAL.map(acc => `<option value="${escapeHTML(acc)}" ${r.assignedAccount === acc ? 'selected' : ''}>${escapeHTML(acc)}</option>`))
                .join('');

            return `
                <tr data-cat-rule="${escapeHTML(cat)}">
                    <td style="font-weight: 600;">${escapeHTML(cat)}</td>
                    <td>
                        <select class="funding-cat-acc-select" data-cat="${escapeHTML(cat)}" ${isCardCat ? 'title="Tarjeta vinculada a su cuenta correspondiente"' : ''}>
                            ${accOptions}
                        </select>
                    </td>
                    <td style="text-align: center;">
                        <input type="checkbox" class="funding-cat-gal-check" data-cat="${escapeHTML(cat)}" ${r.allowGalicia ? 'checked' : ''} style="width: 17px; height: 17px; cursor: pointer; accent-color: var(--primary);">
                    </td>
                </tr>
            `;
        }).join('');
    }
}


const RECONCILIATION_STORAGE_PREFIX = 'sf_monthly_recon_v97_';

function getReconciliationStorageKey(periodo) {
    const uid = state.currentUser?.id || 'default';
    return `${RECONCILIATION_STORAGE_PREFIX}${uid}_${periodo}`;
}

function getActivePeriodStr() {
    const selector = document.getElementById('global-month-selector');
    return selector ? selector.value : getLocalDateString().substring(0, 7);
}

async function loadMonthlyReconciliationFromSupabase(periodo) {
    const activePeriod = periodo || getActivePeriodStr();
    const localRaw = localStorage.getItem(getReconciliationStorageKey(activePeriod));
    let localData = {};
    if (localRaw) {
        try { localData = JSON.parse(localRaw) || {}; } catch (e) { localData = {}; }
    }

    if (!state.currentUser || !navigator.onLine) {
        state.monthlyReconciliation = localData;
        return;
    }

    try {
        const { data, error } = await _supabase
            .from('user_monthly_reconciliations')
            .select('balances_json')
            .eq('user_id', state.currentUser.id)
            .eq('periodo', activePeriod)
            .maybeSingle();

        if (!error && data && data.balances_json) {
            state.monthlyReconciliation = data.balances_json;
            try {
                localStorage.setItem(getReconciliationStorageKey(activePeriod), JSON.stringify(data.balances_json));
            } catch (e) {}
        } else {
            state.monthlyReconciliation = localData;
        }
    } catch (e) {
        state.monthlyReconciliation = localData;
    }
}

async function saveMonthlyReconciliationToSupabase(reconData, showFeedback = true) {
    const activePeriod = getActivePeriodStr();
    const cleanData = {};
    Object.keys(reconData || {}).forEach(k => {
        const v = reconData[k];
        if (v !== null && v !== undefined && String(v).trim() !== '' && isFinite(parseFloat(v))) {
            cleanData[k] = Number(parseFloat(v).toFixed(2));
        }
    });

    state.monthlyReconciliation = cleanData;
    try {
        localStorage.setItem(getReconciliationStorageKey(activePeriod), JSON.stringify(cleanData));
    } catch (e) {}

    if (state.currentUser && navigator.onLine) {
        try {
            const { error } = await _supabase
                .from('user_monthly_reconciliations')
                .upsert({
                    user_id: state.currentUser.id,
                    periodo: activePeriod,
                    balances_json: cleanData,
                    updated_at: new Date().toISOString()
                }, { onConflict: 'user_id,periodo' });

            if (error) {
                if (showFeedback) {
                    window.UI.showToast("Saldos guardados localmente (creá la tabla en Supabase para sincronizar)");
                }
                return;
            }
        } catch (e) {
            if (showFeedback) window.UI.showToast("Saldos guardados localmente");
            return;
        }
    }

    if (showFeedback) {
        window.UI.showToast(`Conciliación de ${activePeriod} guardada`);
    }
}

function renderMonthlyReconciliationUI() {
    const opTbody = document.getElementById('recon-operational-tbody');
    const invTbody = document.getElementById('recon-investments-tbody');
    const summaryBar = document.getElementById('recon-summary-bar');
    const periodBadge = document.getElementById('recon-period-badge');
    if (!opTbody || !invTbody) return;

    const selector = document.getElementById('global-month-selector');
    if (periodBadge && selector && selector.selectedIndex >= 0) {
        periodBadge.innerText = `Cierre: ${selector.options[selector.selectedIndex].text}`;
    }

    const summary = evaluateMonthlyReconciliation({
        reconData: state.monthlyReconciliation || {},
        balancesARS: state.currentAccountBalancesARS,
        balancesUSD: state.currentAccountBalancesUSD,
        operationalAccounts: CUENTAS_OPERATIVAS,
        investmentAccounts: CUENTAS_COMITENTES,
        totalGastosMes: state.currentMonthMetrics?.totalEgresosRealesMes || 0,
        fxRate: TIPO_CAMBIO_PRESUPUESTO,
        transactions: state.globalTransData || [],
        activeMonth: getActivePeriodStr()
    });

    const fmtMoney = (val, cur) => {
        const num = Number(val || 0);
        if (cur === 'USD') return formatUSD(num);
        return `${num < 0 ? '-' : ''}$${Math.abs(num).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
    };

    const buildRows = (rows, isInvestment = false) => {
        return rows.map(r => {
            const curBadge = `<span class="recon-cur-badge ${r.currency === 'USD' ? 'is-usd' : ''}">${r.currency}</span>`;
            const inputVal = r.hasReal ? r.realBalance : '';
            let diffHtml = `<span style="color: var(--text-muted);">-</span>`;
            let statusColor = 'var(--text-muted)';

            if (r.hasReal) {
                const sign = r.diff > 0 ? '+' : '';
                if (isInvestment) {
                    statusColor = Math.abs(r.diff) < 0.01 ? 'var(--text-muted)' : (r.diff > 0 ? 'var(--primary)' : 'var(--danger)');
                } else {
                    statusColor = r.status === 'Cuadrado' ? 'var(--primary)' : (r.status === 'Tolerable' ? 'var(--warning)' : 'var(--danger)');
                }
                diffHtml = `<span style="color: ${statusColor}; font-weight: 700;">${sign}${fmtMoney(r.diff, r.currency)}</span>`;
            }

            const cierreColor = (r.cierreStatus === 'Ajustado' || r.cierreStatus === 'Cuadrado') ? 'var(--primary)' : (r.cierreStatus === 'Pendiente' ? 'var(--warning)' : 'var(--text-muted)');
            const accSubtitle = isInvestment ? (CUENTAS_COMITENTES_META[r.account]?.subtitle || '') : '';
            const accSubtitleHTML = accSubtitle ? `<small class="recon-acc-subtitle">${escapeHTML(accSubtitle)}</small>` : '';
            return `<tr>
                <td style="font-weight: 600;">${escapeHTML(r.account)}${curBadge}${accSubtitleHTML}</td>
                <td style="text-align: right; white-space: nowrap;">${fmtMoney(r.sfBalance, r.currency)}</td>
                <td style="text-align: right;">
                    <input type="number" step="0.01" class="recon-real-input" data-recon-key="${escapeHTML(r.key)}" value="${inputVal}" placeholder="Sin relevar">
                </td>
                <td style="text-align: right; white-space: nowrap;">${diffHtml}</td>
                <td style="text-align: center; font-weight: 700; color: ${statusColor};">${escapeHTML(r.status)}</td>
                <td style="text-align: center; font-size: 11.5px; font-weight: 700; color: ${cierreColor};">${escapeHTML(r.cierreStatus || '-')}</td>
            </tr>`;
        }).join('');
    };

    opTbody.innerHTML = buildRows(summary.operationalRows, false);
    invTbody.innerHTML = buildRows(summary.investmentRows, true);

    if (summaryBar) {
        const precText = summary.opReconciledCount > 0 ? `${summary.precisionPct.toFixed(2)}%` : '-';
        const precColor = summary.opReconciledCount === 0 ? 'var(--text-muted)' : (summary.scoreDelta > 0 ? 'var(--primary)' : (summary.scoreDelta === 0 ? 'var(--warning)' : 'var(--danger)'));
        const invColor = summary.totalInvReturnARS > 0 ? 'var(--primary)' : (summary.totalInvReturnARS < 0 ? 'var(--danger)' : 'var(--text-muted)');
        const scoreStr = summary.opReconciledCount > 0 ? `${summary.scoreDelta >= 0 ? '+' : ''}${summary.scoreDelta} pts` : 'Sin impacto';

        summaryBar.innerHTML = `
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Precisión Operativa</span>
                <span class="micro-kpi-val" style="color: ${precColor};">${precText}</span>
                <span class="micro-kpi-sub">${escapeHTML(summary.precisionLabel)}</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Desvío Abs. Operativo</span>
                <span class="micro-kpi-val">$${Math.round(summary.totalAbsDiffOperativeARS).toLocaleString('es-AR')}</span>
                <span class="micro-kpi-sub">${summary.opReconciledCount} cuentas relevadas</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Rendimiento Inversiones</span>
                <span class="micro-kpi-val" style="color: ${invColor};">${summary.totalInvReturnARS >= 0 ? '+' : '-'}$${Math.round(Math.abs(summary.totalInvReturnARS)).toLocaleString('es-AR')}</span>
                <span class="micro-kpi-sub">${summary.invReconciledCount} comitentes relevadas</span>
            </div>
            <div class="micro-kpi-card">
                <span class="micro-kpi-title">Impacto Score Contable</span>
                <span class="micro-kpi-val" style="color: ${precColor};">${scoreStr}</span>
                <span class="micro-kpi-sub">Reflejado en Reporte PDF</span>
            </div>
        `;
    }
}

function renderGastoFundingRecommendation(catGastosMap = null) {
    const effectiveCatGastos = catGastosMap || state.cachedCatGastosMap || {};
    const box = document.getElementById('funding-recommendation-box');
    const sugCol = document.getElementById('box-uni-sugerencias');
    const splitRow = document.getElementById('cargar-main-split-row');
    const tipoEl = document.getElementById('uni-tipo');
    if (!box) return;

    const opType = tipoEl ? tipoEl.value : 'GASTO';
    if (opType !== 'GASTO') {
        box.style.display = 'none';
        box.innerHTML = '';
        if (sugCol) sugCol.classList.remove('has-active-rec');
        if (splitRow) splitRow.classList.remove('has-side-rec');
        return;
    }

    const catVal = document.getElementById('uni-categoria')?.value || '';
    const montoVal = parseFloat(document.getElementById('uni-monto')?.value) || 0;
    const monedaVal = document.getElementById('uni-moneda')?.value || 'ARS';
    const origenEl = document.getElementById('uni-origen');
    const selectedAcc = origenEl ? origenEl.value : '';

    const cfg = getEffectiveFundingConfig();
    const rec = recommendPaymentSource({
        categoryName: catVal,
        amount: montoVal,
        currency: monedaVal,
        selectedAccount: selectedAcc,
        accounts: CUENTAS_OPERATIVAS,
        balancesARS: state.currentAccountBalancesARS,
        balancesUSD: state.currentAccountBalancesUSD,
        budgets: state.globalBudgetData,
        catGastosMap: effectiveCatGastos,
        fundingConfig: cfg,
        cardAccounts: CUENTAS_TARJETAS,
        fxRate: TIPO_CAMBIO_PRESUPUESTO
    });

    const altButtonsHTML = (rec.alternatives || []).map(alt => {
        const arsRounded = Math.round(alt.currentARS).toLocaleString('es-AR');
        return `<button type="button" class="funding-alt-chip" data-pick-acc="${escapeHTML(alt.account)}">${escapeHTML(alt.account)} ($${arsRounded})</button>`;
    }).join('');

    const recFreeARS = Math.round(rec.proj.freeTotalARS[rec.recommendedAccount] || 0).toLocaleString('es-AR');
    const recCurrARS = Math.round(rec.proj.currentARS[rec.recommendedAccount] || 0).toLocaleString('es-AR');

    const badgeClass = rec.isConfiguredInSettings ? 'funding-rec-badge is-configured' : 'funding-rec-badge';
    const accNameStyle = rec.isConfiguredInSettings ? 'style="color: var(--primary);"' : '';
    const balancesLabel = rec.isCreditCard
        ? 'Se imputa a tarjeta (no consume liquidez operativa)'
        : `Libre ARS: $${recFreeARS} (Actual ARS: $${recCurrARS})`;

    box.style.display = 'flex';
    if (sugCol) sugCol.classList.add('has-active-rec');
    if (splitRow) splitRow.classList.add('has-side-rec');
    box.innerHTML = `
        <div class="funding-rec-top">
            <span class="${badgeClass}"><i class="fa-solid ${rec.isCreditCard ? 'fa-credit-card' : 'fa-lightbulb'}"></i> Sugerida: <strong ${accNameStyle}>${escapeHTML(rec.recommendedAccount)}</strong></span>
            <span class="funding-rec-balances">${balancesLabel}</span>
        </div>
        ${altButtonsHTML ? `<div class="funding-alt-row"><span class="funding-alt-label">Alternativas:</span>${altButtonsHTML}</div>` : `<div class="funding-alt-label">Sin otras cuentas con saldo actual en pesos.</div>`}
    `;

    box.querySelectorAll('[data-pick-acc]').forEach(btn => {
        btn.addEventListener('click', () => {
            const pick = btn.getAttribute('data-pick-acc');
            if (origenEl && pick) {
                origenEl.value = pick;
                renderGastoFundingRecommendation(effectiveCatGastos);
            }
        });
    });
}

function formatShortAccountLabel(accountName) {
    const raw = String(accountName || '').trim();
    if (!raw) return '';
    if (raw.startsWith('Tarjeta de Crédito ')) {
        const bank = raw.slice('Tarjeta de Crédito '.length).trim();
        return `T. ${bank.replace('Mercado Pago', 'M. Pago')}`;
    }
    if (raw.startsWith('Mercado Pago ')) {
        return `MP ${raw.slice('Mercado Pago '.length).trim()}`;
    }
    return raw;
}

function updateMonthlyPaymentCoverageCache(catGastosMap = {}) {
    const cfg = getEffectiveFundingConfig();
    const suggestions = buildMonthlyPendingPaymentSuggestions({
        budgets: state.globalBudgetData,
        catGastosMap,
        accounts: CUENTAS_OPERATIVAS,
        balancesARS: state.currentAccountBalancesARS,
        balancesUSD: state.currentAccountBalancesUSD,
        fundingConfig: cfg,
        cardAccounts: CUENTAS_TARJETAS,
        fxRate: TIPO_CAMBIO_PRESUPUESTO
    });

    state.cachedPaymentSuggestions = suggestions;
    const covMap = {};
    (suggestions || []).forEach(s => {
        if (s && s.category) {
            covMap[s.category] = s;
        }
    });
    state.cachedPaymentCoverageMap = covMap;
    return covMap;
}

function recalculateFinancialMetrics() {
    const selector = document.getElementById('global-month-selector');
    const activeMonth = selector ? selector.value : getLocalDateString().substring(0, 7);
    const cutoffDateStr = getEndOfMonthDateStr(activeMonth);

    state.currentAccountBalancesARS = {}; state.currentAccountBalancesUSD = {};
    state.brokerEarningsARS = {}; state.brokerEarningsUSD = {};
    state.creditCardDebtARS = {}; state.creditCardDebtUSD = {};

    CUENTAS_SISTEMA_TOTAL.forEach(acc => { state.currentAccountBalancesARS[acc] = 0; state.currentAccountBalancesUSD[acc] = 0; });
    CUENTAS_COMITENTES.forEach(b => { state.brokerEarningsARS[b] = 0; state.brokerEarningsUSD[b] = 0; });
    CUENTAS_TARJETAS.forEach(c => { state.creditCardDebtARS[c] = 0; state.creditCardDebtUSD[c] = 0; });

    let totalIngresosMes = 0;
    let totalGastosPresupuestados = 0; 
    let totalEgresosRealesMes = 0;      
    let totalPlanificadoMes = 0;
    let catGastosMap = {}; 
    state.misCategoriasUnificadas.forEach(c => { catGastosMap[c] = 0; });

    state.globalTransData.forEach(t => {
        const monto = parseFloat(t.monto) || 0;
        const txDate = t.fecha || '';
        const isUpToSelectedMonthEnd = txDate && txDate <= cutoffDateStr;
        const isCurrentMonth = txDate && txDate.substring(0, 7) === activeMonth;
        
        const convUSD = convertTransactionToARS(t);
        const esTarjeta = CUENTAS_TARJETAS.includes(t.cuenta);

        // Corte patrimonial exacto al último día del período activo (AUD-04)
        if (isUpToSelectedMonthEnd) {
            if (esTarjeta) {
                if (t.moneda === 'USD') { 
                    if (t.tipo === 'gasto') state.creditCardDebtUSD[t.cuenta] += monto; 
                    else if (t.tipo === 'ingreso') state.creditCardDebtUSD[t.cuenta] -= monto; 
                } else { 
                    if (t.tipo === 'gasto') state.creditCardDebtARS[t.cuenta] += monto; 
                    else if (t.tipo === 'ingreso') state.creditCardDebtARS[t.cuenta] -= monto; 
                }
            } else {
                if (t.moneda === 'USD') { 
                    if (t.tipo === 'ingreso') state.currentAccountBalancesUSD[t.cuenta] += monto; 
                    else if (t.tipo === 'gasto') state.currentAccountBalancesUSD[t.cuenta] -= monto; 
                } else { 
                    if (t.tipo === 'ingreso') state.currentAccountBalancesARS[t.cuenta] += monto; 
                    else if (t.tipo === 'gasto') state.currentAccountBalancesARS[t.cuenta] -= monto; 
                }
            }
        }

        const esTransferenciaOPago = (
            t.categoria === 'Transferencia Interna' || 
            t.categoria === 'Compra/Venta Divisas' || 
            t.categoria === 'Pago Tarjeta de Crédito' || 
            t.categoria === 'Ajuste Técnico Saldos'
        );

        // Reconocimiento de ingresos por devengamiento opcional (AUD-08) o fecha de caja
        if (t.tipo === 'ingreso' && !esTransferenciaOPago && txDate) {
            const hasDevengamiento = (typeof t.presupuestado === 'string' && t.presupuestado.startsWith('DEV:'));
            const effectiveIncomeMonth = hasDevengamiento ? t.presupuestado.substring(4, 11) : txDate.substring(0, 7);
            if (effectiveIncomeMonth === activeMonth) {
                totalIngresosMes += convUSD;
            }
        }

        if (isCurrentMonth) {
            if (t.categoria === 'Rendimiento Inversiones') {
                const signedMonto = (t.tipo === 'gasto') ? -monto : monto;
                if (t.moneda === 'USD') state.brokerEarningsUSD[t.cuenta] += signedMonto;
                else state.brokerEarningsARS[t.cuenta] += signedMonto;
            }

            if (t.tipo === 'gasto' && !esTransferenciaOPago) {
                if (t.categoria === 'Rendimiento Inversiones') {
                    totalIngresosMes -= convUSD;
                } else {
                    totalEgresosRealesMes += convUSD;

                    if (isComputableBudgetExpense(t)) {
                        totalGastosPresupuestados += convUSD;
                        if (catGastosMap[t.categoria] !== undefined) {
                            catGastosMap[t.categoria] += convUSD;
                        }
                    }
                }
            }
        }
    });

    let catMetaMap = {}; 
    let catFechaMap = {};
    let catNaturalezaMap = {};
    state.misCategoriasUnificadas.forEach(c => { 
        catMetaMap[c] = 0; 
        catFechaMap[c] = null;
        catNaturalezaMap[c] = null;
    });

    state.globalBudgetData.forEach(b => {
        const val = parseFloat(b.presupuesto_mensual) || 0;
        totalPlanificadoMes += val;
        if (catMetaMap[b.nombre] !== undefined) {
            catMetaMap[b.nombre] = val;
            catFechaMap[b.nombre] = b.fecha_vencimiento || null;
            catNaturalezaMap[b.nombre] = b.naturaleza || null;
        }
    });

    const cuentasActivoUnicas = [...new Set([...CUENTAS_OPERATIVAS, ...CUENTAS_COMITENTES])];
    let totalActivos = 0; 
    cuentasActivoUnicas.forEach(acc => { 
        totalActivos += (state.currentAccountBalancesARS[acc] || 0) + ((state.currentAccountBalancesUSD[acc] || 0) * TIPO_CAMBIO_PRESUPUESTO); 
    });

    let totalLiquidezARS = 0; 
    let totalLiquidezUSD = 0;
    CUENTAS_OPERATIVAS.forEach(acc => { 
        totalLiquidezARS += (state.currentAccountBalancesARS[acc] || 0); 
        totalLiquidezUSD += (state.currentAccountBalancesUSD[acc] || 0); 
    });

    let deudaTarjetasTotal = 0; 
    CUENTAS_TARJETAS.forEach(c => { 
        deudaTarjetasTotal += (state.creditCardDebtARS[c] || 0) + ((state.creditCardDebtUSD[c] || 0) * TIPO_CAMBIO_PRESUPUESTO); 
    });

    let patrimonioNeto = totalActivos - deudaTarjetasTotal;
    let ahorroMes = totalIngresosMes - totalEgresosRealesMes;

    // Almacena las métricas consolidadas en state para paridad 1:1 con el reporte PDF (AUD-06)
    state.currentMonthMetrics = {
        activeMonth,
        cutoffDateStr,
        totalActivos,
        deudaTarjetasTotal,
        patrimonioNeto,
        totalIngresosMes,
        totalPlanificadoMes,
        totalGastosPresupuestados,
        totalEgresosRealesMes,
        ahorroMes,
        totalLiquidezARS,
        totalLiquidezUSD
    };

    const setCard = (id, mainText, subText = '', subColor = '') => {
        const el = document.getElementById(id);
        if (!el) return;
        el.innerHTML = `<span class="main-val">${mainText}</span>${subText ? `<span class="sub-val" ${subColor ? `style="color: ${subColor} !important;"` : ''}>${subText}</span>` : ''}`;
    };

    let subPatrimonio = 'Sin pasivos'; 
    let colorPatrimonio = 'var(--text-muted)';
    if (deudaTarjetasTotal > 0) { 
        subPatrimonio = `Pasivo: -$${Math.round(deudaTarjetasTotal).toLocaleString('es-AR')}`; 
        colorPatrimonio = 'var(--danger)'; 
    } else if (deudaTarjetasTotal < 0) { 
        subPatrimonio = `Saldo a favor: +$${Math.round(Math.abs(deudaTarjetasTotal)).toLocaleString('es-AR')}`; 
        colorPatrimonio = 'var(--primary)'; 
    }

    const extraPresupuesto = totalEgresosRealesMes - totalGastosPresupuestados;
    const subGastos = (extraPresupuesto > 1.0) 
        ? `Pptado: $${Math.round(totalGastosPresupuestados).toLocaleString('es-AR')}` 
        : '100% presupuestado';

    setCard('metric-patrimonio', `$${Math.round(patrimonioNeto).toLocaleString('es-AR')}`, subPatrimonio, colorPatrimonio);
    setCard('metric-ingresos', `$${Math.round(totalIngresosMes).toLocaleString('es-AR')}`);
    setCard('metric-presupuesto', `$${Math.round(totalPlanificadoMes).toLocaleString('es-AR')}`);
    setCard('metric-gastos', `$${Math.round(totalEgresosRealesMes).toLocaleString('es-AR')}`, subGastos, 'var(--text-muted)');
    setCard('metric-ahorro', `$${Math.round(ahorroMes).toLocaleString('es-AR')}`, ahorroMes >= 0 ? 'Superávit Real' : 'Déficit Real', ahorroMes >= 0 ? 'var(--primary)' : 'var(--danger)');
    

    renderPortfolioPieChart(state.currentAccountBalancesARS, state.currentAccountBalancesUSD);
    renderSavingsPatrimonialTab(state.currentAccountBalancesARS, state.currentAccountBalancesUSD, state.brokerEarningsARS, state.brokerEarningsUSD);

    const commitmentsStatusMap = checkRemindersAndAlerts(catGastosMap);

    let categoriesMes = [];
    state.misCategoriasUnificadas.forEach(c => {
        if (c === 'Ajuste Técnico Saldos') return;
        let meta = catMetaMap[c] || 0; 
        let gasto = catGastosMap[c] || 0;
        let fechaVenc = catFechaMap[c] || null;
        let commitInfo = commitmentsStatusMap[c] || null;
        let naturaleza = resolveCategoryNature(c, catNaturalezaMap[c], fechaVenc);

        if (meta > 0 || gasto > 0 || fechaVenc) {
            categoriesMes.push({ 
                nombre: c, 
                meta, 
                gasto, 
                fechaVenc, 
                naturaleza,
                isPaid: commitInfo ? commitInfo.isPaid : (gasto > 0),
                estado: calcularEstadoRAG(meta, gasto) 
            });
        }
    });

    state.cachedCatGastosMap = catGastosMap;
    updateMonthlyPaymentCoverageCache(catGastosMap);
    renderBudgetExecutionSummary(categoriesMes);
    renderAccuracyTable(categoriesMes);
    renderGastoFundingRecommendation(catGastosMap);
    renderMonthlyReconciliationUI();
    renderInteractiveChart(categoriesMes);
    buildHistoricalChartData();
    renderCategoryHistoryChart(state.selectedCategoryHistoryName, state.selectedCategoryHistoryRange);
    renderDailyBudgetFlowChart();
    renderInvestmentReturnsChart(state.selectedInvestmentHistoryRange);
}

/**
 * Banner Macro de Ejecución Presupuestaria Global (Presupuesto vs Gasto vs Disponible/Exceso)
 */
function renderBudgetExecutionSummary(categoriesMes) {
    const pctBadge = document.getElementById('budget-global-pct-badge');
    const progressFill = document.getElementById('budget-global-progress-fill');
    const kpiContainer = document.getElementById('budget-global-kpis-container');
    if (!pctBadge || !progressFill || !kpiContainer) return;

    const totalMeta = (categoriesMes || []).reduce((acc, c) => acc + (parseFloat(c.meta) || 0), 0);
    const totalGasto = (categoriesMes || []).reduce((acc, c) => acc + (parseFloat(c.gasto) || 0), 0);
    const diferencia = totalMeta - totalGasto;

    const ragGlobal = calcularEstadoRAG(totalMeta, totalGasto);
    const barColor = ragGlobal === 'Target' ? 'var(--primary)' : (ragGlobal === 'Riesgo' ? 'var(--warning)' : 'var(--danger)');

    let pctUsado = 0;
    let pctText = '0,0% ejecutado';
    if (totalMeta > 0) {
        pctUsado = (totalGasto / totalMeta) * 100;
        pctText = `${pctUsado.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}% ejecutado`;
    } else if (totalGasto > 0) {
        pctUsado = 100;
        pctText = 'Sin presupuesto asignado';
    }

    const barWidth = Math.min(100, Math.max(0, pctUsado));
    pctBadge.innerText = pctText;
    pctBadge.style.color = barColor;
    progressFill.style.width = `${barWidth}%`;
    progressFill.style.backgroundColor = barColor;

    const isPositive = (diferencia >= 0);
    const dispTitle = isPositive ? 'DISPONIBLE GLOBAL' : 'EXCESO GLOBAL';
    const dispSign = isPositive ? '+' : '-';
    const dispColor = (totalMeta === 0 && totalGasto === 0) 
        ? 'var(--text-muted)' 
        : (isPositive ? 'var(--primary)' : 'var(--danger)');
    const dispSub = isPositive ? 'Margen restante del mes' : 'Superaste la meta global';

    kpiContainer.innerHTML = `
        <div class="micro-kpi-card" title="Meta planificada del mes">
            <span class="micro-kpi-title">Presupuestado</span>
            <span class="micro-kpi-val">$${Math.round(totalMeta).toLocaleString('es-AR')}</span>
        </div>
        <div class="micro-kpi-card" title="Gastos computados dentro del presupuesto">
            <span class="micro-kpi-title">Ejecutado</span>
            <span class="micro-kpi-val">$${Math.round(totalGasto).toLocaleString('es-AR')}</span>
        </div>
        <div class="micro-kpi-card" title="${dispSub}">
            <span class="micro-kpi-title">${dispTitle}</span>
            <span class="micro-kpi-val" style="color: ${dispColor};">${dispSign}$${Math.round(Math.abs(diferencia)).toLocaleString('es-AR')}</span>
        </div>
    `;

    const partialContainer = document.getElementById('budget-partial-grid-container');
    if (partialContainer) {
        const groups = ['FIJO', 'ESENCIAL', 'DISCRECIONAL'];
        partialContainer.innerHTML = groups.map(natKey => {
            const metaInfo = NATURALEZA_META[natKey] || { label: natKey, color: 'var(--blue)' };
            const grpItems = (categoriesMes || []).filter(c => resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc) === natKey);
            const grpMeta = grpItems.reduce((acc, c) => acc + (parseFloat(c.meta) || 0), 0);
            const grpGasto = grpItems.reduce((acc, c) => acc + (parseFloat(c.gasto) || 0), 0);
            const grpRag = calcularEstadoRAG(grpMeta, grpGasto);
            const grpBarColor = grpRag === 'Target' ? 'var(--primary)' : (grpRag === 'Riesgo' ? 'var(--warning)' : 'var(--danger)');

            let grpPct = 0;
            let grpPctLabel = '0,0%';
            if (grpMeta > 0) {
                grpPct = (grpGasto / grpMeta) * 100;
                grpPctLabel = `${grpPct.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
            } else if (grpGasto > 0) {
                grpPct = 100;
                grpPctLabel = 'Sin meta';
            }
            const grpBarWidth = Math.min(100, Math.max(0, grpPct));

            const safeNat = escapeHTML(natKey);
            return `
                <div class="partial-budget-col" data-jump-nat="${safeNat}" role="button" tabindex="0" title="Ver ${escapeHTML(metaInfo.label)} en Presupuestos & RAG" style="--partial-accent: ${metaInfo.color};">
                    <div class="partial-budget-top">
                        <span class="partial-budget-name"><span class="partial-accent-dot"></span>${escapeHTML(metaInfo.label)}<i class="fa-solid fa-arrow-up-right-from-square partial-jump-icon" aria-hidden="true"></i></span>
                        <span class="partial-budget-pct" style="color: ${grpBarColor};">${grpPctLabel}</span>
                    </div>
                    <div class="partial-progress-track">
                        <div class="partial-progress-fill" style="width: ${grpBarWidth}%; background-color: ${grpBarColor};"></div>
                    </div>
                    <div class="partial-budget-amounts">
                        <strong>$${Math.round(grpGasto).toLocaleString('es-AR')}</strong> <span>/ $${Math.round(grpMeta).toLocaleString('es-AR')}</span>
                    </div>
                </div>
            `;
        }).join('');

        if (!partialContainer.dataset.jumpBound) {
            const jumpToRagNatureGroup = (natKey) => {
                if (!natKey) return;
                state.ragViewMode = 'NATURALEZA';
                try { localStorage.setItem('sf_rag_view_mode', 'NATURALEZA'); } catch (err) {}
                state.ragExpandedGroups = new Set([natKey]);

                switchView('view-mas', 'btn-nav-mas');
                switchSubTab('subview-presupuestos', 'subtab-btn-presupuestos');
                renderAccuracyTable(state.cachedCategoriesDataForChart);

                requestAnimationFrame(() => {
                    const targetRow = document.querySelector(`#accuracy-body-real tr.rag-group-header-row[data-rag-group="${natKey}"]`);
                    if (targetRow) {
                        targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
                        targetRow.classList.remove('rag-group-highlight');
                        void targetRow.offsetWidth;
                        targetRow.classList.add('rag-group-highlight');
                    }
                });
            };

            partialContainer.addEventListener('click', (e) => {
                const col = e.target.closest('.partial-budget-col[data-jump-nat]');
                if (col) {
                    jumpToRagNatureGroup(col.getAttribute('data-jump-nat'));
                }
            });

            partialContainer.addEventListener('keydown', (e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                    const col = e.target.closest('.partial-budget-col[data-jump-nat]');
                    if (col) {
                        e.preventDefault();
                        jumpToRagNatureGroup(col.getAttribute('data-jump-nat'));
                    }
                }
            });

            partialContainer.dataset.jumpBound = 'true';
        }
    }
}

function buildCoverageCellHTML(c, coverageMap = {}) {
    const cov = coverageMap[c.nombre];
    if (!cov) {
        const meta = parseFloat(c.meta) || 0;
        const tip = meta > 0
            ? 'Sin saldo pendiente por cubrir en el mes.'
            : 'Sin presupuesto pendiente por cubrir.';
        return `<span class="rag-cov-badge is-covered" title="${escapeHTML(tip)}"><i class="fa-solid fa-check"></i> Cubierto</span>`;
    }

    const shortAcc = formatShortAccountLabel(cov.suggestedAccount);
    const safeShort = escapeHTML(shortAcc);
    const safeTip = escapeHTML(cov.message || '');

    if (cov.statusType === 'card') {
        return `<span class="rag-cov-badge is-card" title="${safeTip}"><i class="fa-solid fa-credit-card"></i> ${safeShort}</span>`;
    }

    if (cov.statusType === 'shortfall') {
        const missing = Math.round(parseFloat(cov.shortfall) || 0);
        return `<span class="rag-cov-badge is-shortfall" title="${safeTip}">
            <span class="rag-cov-line"><i class="fa-solid fa-triangle-exclamation"></i> ${safeShort}</span>
            <small class="rag-cov-shortfall">Falta $${missing.toLocaleString('es-AR')}</small>
        </span>`;
    }

    return `<span class="rag-cov-badge is-ok" title="${safeTip}"><i class="fa-solid fa-circle-check"></i> ${safeShort}</span>`;
}

function buildCoverageGroupSummaryHTML(items, coverageMap = {}) {
    const shortfallItems = [];
    let okCount = 0;
    let cardCount = 0;
    let totalShortfall = 0;

    (items || []).forEach(c => {
        const cov = coverageMap[c.nombre];
        if (!cov) return;
        if (cov.statusType === 'shortfall') {
            shortfallItems.push(cov);
            totalShortfall += (parseFloat(cov.shortfall) || 0);
        } else if (cov.statusType === 'card') {
            cardCount++;
        } else {
            okCount++;
        }
    });

    if (shortfallItems.length > 0) {
        const label = `${shortfallItems.length} sin cubrir`;
        const details = shortfallItems
            .map(s => `${s.category}: falta $${Math.round(parseFloat(s.shortfall) || 0).toLocaleString('es-AR')} en ${s.suggestedAccount}`)
            .join(' | ');
        return `<span class="rag-cov-badge is-shortfall is-group-summary" title="${escapeHTML(details)}">
            <span class="rag-cov-line"><i class="fa-solid fa-triangle-exclamation"></i> ${escapeHTML(label)}</span>
            <small class="rag-cov-shortfall">Falta $${Math.round(totalShortfall).toLocaleString('es-AR')}</small>
        </span>`;
    }

    let tip = 'Todas las categorías del grupo están cubiertas.';
    if (okCount > 0 || cardCount > 0) {
        const parts = [];
        if (okCount > 0) parts.push(`${okCount} con saldo disponible`);
        if (cardCount > 0) parts.push(`${cardCount} imputada${cardCount === 1 ? '' : 's'} a tarjeta`);
        tip = `Sin faltantes de liquidez (${parts.join(', ')}).`;
    }
    return `<span class="rag-cov-badge is-ok is-group-summary" title="${escapeHTML(tip)}"><i class="fa-solid fa-circle-check"></i> Todo cubierto</span>`;
}

function buildAccuracyCategoryRowHTML(c, todayIso, showNatureTag = false, coverageMap = {}) {
    const badgeColor = c.estado === 'Target' ? 'var(--primary)' : (c.estado === 'Riesgo' ? 'var(--warning)' : 'var(--danger)');
    let campanaHTML = '';

    if (c.fechaVenc && !c.isPaid) {
        let colorCampana = 'var(--text-muted)';
        let animacion = '';
        if (c.fechaVenc < todayIso) {
            colorCampana = 'var(--danger)';
        } else if (c.fechaVenc === todayIso) {
            colorCampana = 'var(--warning)';
            animacion = 'fa-shake';
        }
        const [, m, d] = c.fechaVenc.split('-');
        campanaHTML = `<span style="font-size:11px; color:${colorCampana}; font-weight:600;" title="Vence el ${escapeHTML(d)}/${escapeHTML(m)}"><i class="fa-solid fa-bell ${animacion}"></i> ${escapeHTML(d)}/${escapeHTML(m)}</span>`;
    } else if (c.fechaVenc && c.isPaid) {
        campanaHTML = `<span style="font-size:11px; color:var(--primary); font-weight:600;" title="Pagado en el mes activo"><i class="fa-solid fa-circle-check"></i> Pagado</span>`;
    }

    const dif = c.meta - c.gasto;
    let dispHTML = '';
    if (c.meta === 0 && c.gasto > 0) {
        dispHTML = `
            <span style="color:var(--danger); font-weight:700;">-$${Math.round(c.gasto).toLocaleString('es-AR')}</span>
            <span style="display:block; font-size:9.5px; color:var(--text-muted); font-weight:500;">sin meta</span>
        `;
    } else if (dif >= 0) {
        dispHTML = `<span style="color:var(--primary); font-weight:700;">+$${Math.round(dif).toLocaleString('es-AR')}</span>`;
    } else {
        dispHTML = `<span style="color:var(--danger); font-weight:700;">-$${Math.round(Math.abs(dif)).toLocaleString('es-AR')}</span>`;
    }

    let miniBarHTML = '';
    if (c.meta > 0) {
        const pctRow = Math.min(100, Math.max(0, (c.gasto / c.meta) * 100));
        const pctRealLabel = ((c.gasto / c.meta) * 100).toFixed(1);
        miniBarHTML = `
            <div class="mini-progress-track" title="${pctRealLabel}% del presupuesto utilizado">
                <div class="mini-progress-fill" style="width:${pctRow}%; background-color:${badgeColor};"></div>
            </div>
        `;
    } else if (c.gasto > 0) {
        miniBarHTML = `
            <div class="mini-progress-track" title="Gasto sin presupuesto asignado">
                <div class="mini-progress-fill" style="width:100%; background-color:var(--danger); opacity:0.65;"></div>
            </div>
        `;
    }

    const natKey = resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc);
    const natMeta = NATURALEZA_META[natKey] || NATURALEZA_META.DISCRECIONAL;
    const naturePillHTML = showNatureTag
        ? `<span class="rag-nature-pill" style="color:${natMeta.color}; border-color:${natMeta.color}40;">${escapeHTML(natMeta.shortLabel)}</span>`
        : '';

    const safeCatAttr = escapeHTML(c.nombre);
    const safeFechaAttr = escapeHTML(c.fechaVenc || '');
    const safeNatAttr = escapeHTML(natKey);

    return `<tr>
        <td class="rag-popover-trigger" data-rag-cat="${safeCatAttr}" style="font-weight:600;">
            <span>${safeCatAttr}${naturePillHTML}<i class="fa-solid fa-circle-info rag-popover-hint" title="Ver detalle de gastos del mes"></i></span>
        </td>
        <td style="text-align:center; white-space:nowrap;">${campanaHTML || '<span style="color:var(--text-muted); font-size:11px;">-</span>'}</td>
        <td style="text-align:right; white-space:nowrap;">$${c.meta.toLocaleString('es-AR')}</td>
        <td class="rag-popover-trigger" data-rag-cat="${safeCatAttr}" style="text-align:right; font-weight:700; white-space:nowrap;">
            <div>$${c.gasto.toLocaleString('es-AR')}</div>
            ${miniBarHTML}
        </td>
        <td style="text-align:right; white-space:nowrap;">${dispHTML}</td>
        <td class="rag-cov-cell" style="text-align:center; white-space:nowrap;">${buildCoverageCellHTML(c, coverageMap)}</td>
        <td style="text-align:center;"><span style="color:${badgeColor}; font-weight:700;">● ${escapeHTML(c.estado)}</span></td>
        <td style="text-align:center; white-space:nowrap;">
            <button type="button" class="btn-action btn-edit-budget" data-cat="${safeCatAttr}" data-meta="${c.meta}" data-fecha="${safeFechaAttr}" data-naturaleza="${safeNatAttr}" title="Editar Presupuesto, Naturaleza y Vencimiento"><i class="fa-solid fa-pen-to-square"></i></button>
            <button type="button" class="btn-delete btn-delete-budget" data-cat="${safeCatAttr}" title="Eliminar Presupuesto"><i class="fa-solid fa-trash"></i></button>
        </td>
    </tr>`;
}

function buildAccuracyGroupHeaderHTML(natKey, items, isExpanded = false, coverageMap = {}) {
    const metaInfo = NATURALEZA_META[natKey] || NATURALEZA_META.DISCRECIONAL;
    const grpMeta = items.reduce((acc, c) => acc + (parseFloat(c.meta) || 0), 0);
    const grpGasto = items.reduce((acc, c) => acc + (parseFloat(c.gasto) || 0), 0);
    const grpDif = grpMeta - grpGasto;
    const grpEstado = calcularEstadoRAG(grpMeta, grpGasto);
    const badgeColor = grpEstado === 'Target' ? 'var(--primary)' : (grpEstado === 'Riesgo' ? 'var(--warning)' : 'var(--danger)');

    const dispHTML = grpDif >= 0
        ? `<span style="color:var(--primary); font-weight:800;">+$${Math.round(grpDif).toLocaleString('es-AR')}</span>`
        : `<span style="color:var(--danger); font-weight:800;">-$${Math.round(Math.abs(grpDif)).toLocaleString('es-AR')}</span>`;

    const pctGroup = grpMeta > 0 ? Math.min(100, Math.max(0, (grpGasto / grpMeta) * 100)) : (grpGasto > 0 ? 100 : 0);
    const pctLabel = grpMeta > 0 ? `${((grpGasto / grpMeta) * 100).toFixed(1)}%` : (grpGasto > 0 ? 'Sin meta' : '0%');
    const arrowGlyph = isExpanded ? '▾' : '▸';
    const safeNatKey = escapeHTML(natKey);

    return `<tr class="rag-group-header-row ${isExpanded ? 'is-expanded' : 'is-collapsed'}" data-rag-group="${safeNatKey}" role="button" tabindex="0" aria-expanded="${isExpanded ? 'true' : 'false'}" style="--group-accent: ${metaInfo.color};" title="${isExpanded ? 'Clic para colapsar grupo' : 'Clic para desplegar categorías'}">
        <td colspan="2">
            <div class="rag-group-title-wrap">
                <i class="fa-solid ${metaInfo.icon}" style="color:${metaInfo.color};"></i>
                <span>${escapeHTML(metaInfo.label)}</span>
                <span class="rag-group-count">${items.length}</span>
            </div>
        </td>
        <td style="text-align:right; font-weight:800; white-space:nowrap;">$${Math.round(grpMeta).toLocaleString('es-AR')}</td>
        <td style="text-align:right; font-weight:800; white-space:nowrap;">
            <div>$${Math.round(grpGasto).toLocaleString('es-AR')}</div>
            <div class="mini-progress-track" title="${pctLabel} ejecutado en el bloque">
                <div class="mini-progress-fill" style="width:${pctGroup}%; background-color:${badgeColor};"></div>
            </div>
        </td>
        <td style="text-align:right; white-space:nowrap;">${dispHTML}</td>
        <td class="rag-cov-cell" style="text-align:center; white-space:nowrap;">${buildCoverageGroupSummaryHTML(items, coverageMap)}</td>
        <td style="text-align:center;"><span style="color:${badgeColor}; font-weight:800;">● ${escapeHTML(grpEstado)}</span></td>
        <td style="text-align:center; font-size:10.5px; color:var(--text-muted); font-weight:700;"><span class="rag-group-pct-toggle"><span>${pctLabel}</span><span class="rag-group-arrow" aria-hidden="true">${arrowGlyph}</span></span></td>
    </tr>`;
}

let ragPopoverHideTimer = null;
let ragPopoverActiveCategory = null;

function hideRagCategoryPopover(immediate = false) {
    if (ragPopoverHideTimer) {
        clearTimeout(ragPopoverHideTimer);
        ragPopoverHideTimer = null;
    }
    const pop = document.getElementById('rag-category-popover');
    if (!pop) return;
    if (immediate) {
        pop.classList.remove('is-visible');
        pop.setAttribute('aria-hidden', 'true');
        pop.innerHTML = '';
        ragPopoverActiveCategory = null;
    } else {
        ragPopoverHideTimer = setTimeout(() => {
            pop.classList.remove('is-visible');
            pop.setAttribute('aria-hidden', 'true');
            ragPopoverActiveCategory = null;
        }, 160);
    }
}

function positionRagCategoryPopover(pop, triggerEl) {
    const rect = triggerEl.getBoundingClientRect();
    const popWidth = Math.min(340, window.innerWidth - 24);
    pop.style.width = `${popWidth}px`;

    // Medir altura real
    const popHeight = pop.offsetHeight || 220;
    let left = rect.left;
    if (left + popWidth > window.innerWidth - 12) {
        left = window.innerWidth - popWidth - 12;
    }
    if (left < 12) left = 12;

    let top = rect.bottom + 6;
    if (top + popHeight > window.innerHeight - 12 && rect.top > popHeight + 14) {
        top = Math.max(12, rect.top - popHeight - 6);
    }

    pop.style.left = `${Math.round(left)}px`;
    pop.style.top = `${Math.round(top)}px`;
}

function showRagCategoryPopover(categoryName, triggerEl) {
    const pop = document.getElementById('rag-category-popover');
    if (!pop || !categoryName || !triggerEl) return;

    if (ragPopoverHideTimer) {
        clearTimeout(ragPopoverHideTimer);
        ragPopoverHideTimer = null;
    }

    const selector = document.getElementById('global-month-selector');
    const activeMonth = selector ? selector.value : getLocalDateString().substring(0, 7);
    const periodLabel = (selector && selector.selectedIndex >= 0)
        ? selector.options[selector.selectedIndex].text
        : activeMonth;

    const gastosCat = (state.globalTransData || [])
        .filter(t => t.fecha && t.fecha.substring(0, 7) === activeMonth && isComputableBudgetExpense(t, categoryName))
        .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));

    let totalARS = 0;
    let bodyHTML = '';

    if (gastosCat.length === 0) {
        bodyHTML = `<div class="rag-popover-empty">Sin gastos imputados en este período.</div>`;
    } else {
        bodyHTML = gastosCat.map(t => {
            const rawMonto = parseFloat(t.monto) || 0;
            const equivARS = convertTransactionToARS(t);
            totalARS += equivARS;

            const parts = (t.fecha || '').split('-');
            const fechaCorta = (parts.length === 3) ? `${parts[2]}/${parts[1]}` : (t.fecha || '-');
            const concepto = escapeHTML((t.descripcion || '').trim() || 'Sin detalle');

            const isNeg = equivARS < 0;
            const signStr = isNeg ? '-' : '';
            const colorStyle = isNeg ? 'style="color:var(--primary);"' : '';
            const formattedARS = `${signStr}$${Math.round(Math.abs(equivARS)).toLocaleString('es-AR')}`;
            const usdSub = (t.moneda === 'USD')
                ? `<small>${rawMonto < 0 ? '-' : ''}u$d ${Math.abs(rawMonto).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</small>`
                : '';

            return `<div class="rag-popover-item">
                <span class="rag-popover-date">${escapeHTML(fechaCorta)}</span>
                <span class="rag-popover-concept" title="${concepto}">${concepto}</span>
                <span class="rag-popover-amount" ${colorStyle}>${formattedARS}${usdSub}</span>
            </div>`;
        }).join('');
    }

    pop.innerHTML = `
        <div class="rag-popover-header">
            <span class="rag-popover-title">${escapeHTML(categoryName)}</span>
            <span class="rag-popover-period">${escapeHTML(periodLabel)}</span>
        </div>
        <div class="rag-popover-body">${bodyHTML}</div>
        <div class="rag-popover-footer">
            <span>Total (${gastosCat.length} ${gastosCat.length === 1 ? 'gasto' : 'gastos'})</span>
            <strong>$${Math.round(totalARS).toLocaleString('es-AR')}</strong>
        </div>
    `;

    pop.classList.add('is-visible');
    pop.setAttribute('aria-hidden', 'false');
    ragPopoverActiveCategory = categoryName;
    positionRagCategoryPopover(pop, triggerEl);
}

function renderAccuracyTable(categoriesMes) {
    hideRagCategoryPopover(true);
    const tbody = document.getElementById('accuracy-body-real');
    if (!tbody) return;
    tbody.innerHTML = "";
    if (!categoriesMes || categoriesMes.length === 0) { 
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center; color:var(--text-muted); padding:16px;">Sin registros ni presupuesto activo para este período.</td></tr>`; 
        return; 
    }

    const mode = state.ragViewMode || 'NATURALEZA';
    document.querySelectorAll('.btn-rag-mode').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-rag-mode') === mode);
    });

    const coverageMap = state.cachedPaymentCoverageMap || {};
    const todayIso = getLocalDateString();
    const severityRank = { 'Fuera': 0, 'Riesgo': 1, 'Target': 2 };
    const execRatio = (c) => (c.meta > 0 ? (c.gasto / c.meta) : (c.gasto > 0 ? 999 : -1));

    let rowsHTML = '';

    if (mode === 'NATURALEZA') {
        if (!(state.ragExpandedGroups instanceof Set)) {
            state.ragExpandedGroups = new Set();
        }
        const order = ['FIJO', 'ESENCIAL', 'DISCRECIONAL'];
        let renderedGroups = 0;
        order.forEach(natKey => {
            const groupItems = sortCategoriesByNature(categoriesMes, natKey);
            if (groupItems.length === 0) return;

            if (renderedGroups > 0) {
                rowsHTML += `<tr class="rag-group-spacer" aria-hidden="true"><td colspan="8"></td></tr>`;
            }
            renderedGroups++;

            const isExpanded = state.ragExpandedGroups.has(natKey);
            rowsHTML += buildAccuracyGroupHeaderHTML(natKey, groupItems, isExpanded, coverageMap);
            if (isExpanded) {
                groupItems.forEach(c => {
                    rowsHTML += buildAccuracyCategoryRowHTML(c, todayIso, false, coverageMap);
                });
            }
        });
    } else if (mode === 'SEMAFORO') {
        const sortedList = [...categoriesMes].sort((a, b) => {
            const sDiff = (severityRank[a.estado] ?? 2) - (severityRank[b.estado] ?? 2);
            if (sDiff !== 0) return sDiff;
            const rDiff = execRatio(b) - execRatio(a);
            if (Math.abs(rDiff) > 0.001) return rDiff;
            return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
        });
        sortedList.forEach(c => {
            rowsHTML += buildAccuracyCategoryRowHTML(c, todayIso, true, coverageMap);
        });
    } else {
        const sortedList = [...categoriesMes].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
        sortedList.forEach(c => {
            rowsHTML += buildAccuracyCategoryRowHTML(c, todayIso, true, coverageMap);
        });
    }

    tbody.innerHTML = rowsHTML;

    if (!tbody.dataset.eventsBound) {
        const toggleRagGroup = (natKey) => {
            if (!natKey) return;
            if (!(state.ragExpandedGroups instanceof Set)) {
                state.ragExpandedGroups = new Set();
            }
            if (state.ragExpandedGroups.has(natKey)) {
                state.ragExpandedGroups.delete(natKey);
            } else {
                state.ragExpandedGroups.add(natKey);
            }
            renderAccuracyTable(state.cachedCategoriesDataForChart);
        };

        tbody.addEventListener('keydown', (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
                const groupRow = e.target.closest('.rag-group-header-row');
                if (groupRow) {
                    e.preventDefault();
                    toggleRagGroup(groupRow.getAttribute('data-rag-group'));
                }
            }
        });

        tbody.addEventListener('click', (e) => {
            const groupRow = e.target.closest('.rag-group-header-row');
            if (groupRow) {
                toggleRagGroup(groupRow.getAttribute('data-rag-group'));
                return;
            }
            const editBtn = e.target.closest('.btn-edit-budget');
            if (editBtn) {
                const cat = editBtn.getAttribute('data-cat');
                const meta = parseFloat(editBtn.getAttribute('data-meta')) || 0;
                const fecha = editBtn.getAttribute('data-fecha') || '';
                const nat = editBtn.getAttribute('data-naturaleza') || '';
                window.UI.editBudgetDirect(cat, meta, fecha, nat);
                return;
            }
            const delBtn = e.target.closest('.btn-delete-budget');
            if (delBtn) {
                const cat = delBtn.getAttribute('data-cat');
                window.UI.deleteBudgetDirect(cat);
            }
        });
        tbody.addEventListener('mouseover', (e) => {
            const trigger = e.target.closest('.rag-popover-trigger');
            if (!trigger) return;
            const cat = trigger.getAttribute('data-rag-cat');
            if (cat) showRagCategoryPopover(cat, trigger);
        });

        tbody.addEventListener('mouseout', (e) => {
            const trigger = e.target.closest('.rag-popover-trigger');
            if (!trigger) return;
            const related = e.relatedTarget;
            if (related && (trigger.contains(related) || related.closest('#rag-category-popover'))) {
                return;
            }
            hideRagCategoryPopover(false);
        });

        tbody.addEventListener('click', (e) => {
            if (e.target.closest('.btn-edit-budget') || e.target.closest('.btn-delete-budget')) return;
            const trigger = e.target.closest('.rag-popover-trigger');
            if (!trigger) return;
            const cat = trigger.getAttribute('data-rag-cat');
            const pop = document.getElementById('rag-category-popover');
            if (pop && pop.classList.contains('is-visible') && ragPopoverActiveCategory === cat) {
                hideRagCategoryPopover(true);
            } else if (cat) {
                showRagCategoryPopover(cat, trigger);
            }
        });

        const popEl = document.getElementById('rag-category-popover');
        if (popEl && !popEl.dataset.eventsBound) {
            popEl.addEventListener('mouseenter', () => {
                if (ragPopoverHideTimer) {
                    clearTimeout(ragPopoverHideTimer);
                    ragPopoverHideTimer = null;
                }
            });
            popEl.addEventListener('mouseleave', () => {
                hideRagCategoryPopover(false);
            });
            popEl.dataset.eventsBound = 'true';
        }

        if (!document.body.dataset.ragPopoverGlobalBound) {
            document.addEventListener('click', (e) => {
                if (!e.target.closest('.rag-popover-trigger') && !e.target.closest('#rag-category-popover')) {
                    hideRagCategoryPopover(true);
                }
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') hideRagCategoryPopover(true);
            });
            document.body.dataset.ragPopoverGlobalBound = 'true';
        }

        tbody.dataset.eventsBound = 'true';
    }
}

function buildHistoricalChartData() {
    const selector = document.getElementById('global-month-selector');
    if (!selector) return;

    const options = Array.from(selector.options)
        .filter(opt => opt.value >= '2026-07' && opt.value <= selector.value)
        .sort((a, b) => a.value.localeCompare(b.value));

    let historicalList = [];
    options.forEach(opt => {
        let metaSum = 0; 
        let gastoSum = 0;

        state.allBudgetDataHistorico
            .filter(b => b.periodo === opt.value)
            .forEach(b => metaSum += parseFloat(b.presupuesto_mensual) || 0);

        state.globalTransData
            .filter(t => t.fecha && t.fecha.substring(0, 7) === opt.value && isComputableBudgetExpense(t))
            .forEach(t => {
                gastoSum += convertTransactionToARS(t);
            });

        historicalList.push({ mes: opt.text, metaTotal: metaSum, gastoTotal: gastoSum });
    });

    renderInteractiveHistoryChart(historicalList);
}

function renderTransactionHistoryTable(dataset) {
    const tbody = document.getElementById('table-body-real-movs');
    if (!tbody) return;
    const list = dataset || [];
    state.lastFilteredHistoryList = list;

    if (list.length === 0) { 
        tbody.innerHTML = `<tr><td colspan="7" style="text-align:center; color:var(--text-muted); padding:20px;">No se encontraron movimientos.</td></tr>`; 
        return; 
    }
    
    const limit = Math.max(150, parseInt(state.historyVisibleLimit, 10) || 150);
    const isTruncated = list.length > limit;
    const displayList = isTruncated ? list.slice(0, limit) : list;
    
    const rowsHtml = displayList.map(t => {
        const numMonto = parseFloat(t.monto) || 0;
        const isNegExpense = (t.tipo === 'gasto' && numMonto < 0);
        const isIngreso = (t.tipo === 'ingreso' || isNegExpense);
        const color = isIngreso ? 'var(--primary)' : 'var(--danger)';
        const sign = (numMonto < 0) ? '-' : (t.tipo === 'ingreso' ? '+' : '-');
        const sym = t.moneda === 'USD' ? 'u$d' : '$';
        const displayMonto = Math.abs(numMonto).toLocaleString('es-AR', { minimumFractionDigits: 2 });
        const author = t.autor ? (t.autor.includes('dante') ? 'Dante' : 'Lore') : 'Dante';
        const reintegroBadge = isNegExpense ? `<span style="font-size:9.5px; color:var(--primary); font-weight:700; margin-left:4px;">[Reintegro]</span>` : '';
        
        const hasDevengamiento = (t.tipo === 'ingreso' && typeof t.presupuestado === 'string' && t.presupuestado.startsWith('DEV:'));
        const devengamientoBadge = hasDevengamiento 
            ? `<span style="font-size:9.5px; color:var(--blue); font-weight:700; margin-left:6px; background:rgba(59,130,246,0.12); padding:2px 6px; border-radius:4px;">[Devengado: ${escapeHTML(t.presupuestado.substring(4, 11))}]</span>` 
            : '';

        const safeId = escapeHTML(t.id);

        return `<tr>
            <td>${escapeHTML(t.fecha)}</td>
            <td style="font-weight:500;">${escapeHTML(t.descripcion || '-')} ${reintegroBadge}${devengamientoBadge}</td>
            <td style="color:${color}; font-weight:700; white-space:nowrap !important;">${sign} ${sym} ${displayMonto}</td>
            <td>${escapeHTML(t.cuenta)}</td>
            <td><span style="font-size:11px; background:var(--bg-card); padding:3px 8px; border-radius:6px; border:1px solid var(--border-color);">${escapeHTML(t.categoria)}</span></td>
            <td>${escapeHTML(author)}</td>
            <td style="text-align:center;">
                <button type="button" class="btn-action btn-edit-tx" data-id="${safeId}" title="Editar Movimiento"><i class="fa-solid fa-pen-to-square"></i></button>
                <button type="button" class="btn-delete btn-delete-tx" data-id="${safeId}" title="Eliminar Movimiento"><i class="fa-solid fa-trash"></i></button>
            </td>
        </tr>`;
    });

    if (isTruncated) {
        rowsHtml.push(`<tr><td colspan="7" style="text-align:center; padding:12px;">
            <div class="history-load-more-bar">
                <span style="color:var(--text-muted); font-size:11.5px; font-weight:600;"><i class="fa-solid fa-circle-info"></i> Mostrando ${displayList.length} de ${list.length} movimientos en este período.</span>
                <button type="button" class="btn btn-sm btn-history-load-more" style="background:var(--bg-card); border:1px solid var(--border-color); color:#fff;">Cargar 150 más</button>
                <button type="button" class="btn btn-sm btn-history-show-all" style="background:var(--blue); color:#fff;">Ver todos (${list.length})</button>
            </div>
        </td></tr>`);
    }

    tbody.innerHTML = rowsHtml.join('');

    if (!tbody.dataset.eventsBound) {
        tbody.addEventListener('click', (e) => {
            const editBtn = e.target.closest('.btn-edit-tx');
            if (editBtn) {
                window.UI.openEditTransactionModal(editBtn.getAttribute('data-id'));
                return;
            }
            const delBtn = e.target.closest('.btn-delete-tx');
            if (delBtn) {
                window.UI.deleteTransaction(delBtn.getAttribute('data-id'));
                return;
            }
            if (e.target.closest('.btn-history-load-more')) {
                state.historyVisibleLimit = (parseInt(state.historyVisibleLimit, 10) || 150) + 150;
                renderTransactionHistoryTable(state.lastFilteredHistoryList);
                return;
            }
            if (e.target.closest('.btn-history-show-all')) {
                state.historyVisibleLimit = Math.max(150, (state.lastFilteredHistoryList || []).length);
                renderTransactionHistoryTable(state.lastFilteredHistoryList);
            }
        });
        tbody.dataset.eventsBound = 'true';
    }
}

const applyFilters = () => {
    state.historyVisibleLimit = 150;
    const selector = document.getElementById('global-month-selector');
    const activeMonth = selector ? selector.value : getLocalDateString().substring(0, 7);
    const badge = document.getElementById('historial-period-badge');
    if (badge && selector && selector.selectedIndex >= 0) badge.innerText = `Período: ${selector.options[selector.selectedIndex].text}`;
    const query = document.getElementById('filter-search')?.value.toLowerCase() || '';
    const fTipo = document.getElementById('filter-tipo')?.value || 'TODOS';
    const fCuenta = document.getElementById('filter-cuenta')?.value || 'TODOS';
    const fCat = document.getElementById('filter-categoria')?.value || 'TODOS';
    const fAutor = document.getElementById('filter-autor')?.value || 'TODOS';
    const filtrados = state.globalTransData.filter(t => {
        const matchCashMonth = (t.fecha && t.fecha.substring(0, 7) === activeMonth);
        const matchAccrualMonth = (t.tipo === 'ingreso' && typeof t.presupuestado === 'string' && t.presupuestado === `DEV:${activeMonth}`);
        const matchMonth = matchCashMonth || matchAccrualMonth;
        const matchQuery = (t.descripcion || '').toLowerCase().includes(query) || (t.categoria || '').toLowerCase().includes(query) || String(t.monto).includes(query);
        const matchTipo = (fTipo === 'TODOS') || (t.tipo === fTipo);
        const matchCuenta = (fCuenta === 'TODOS') || (t.cuenta === fCuenta);
        const matchCat = (fCat === 'TODOS') || (t.categoria === fCat);
        const matchAutor = (fAutor === 'TODOS') || (fAutor === 'dante' && (t.autor || '').includes('dante')) || (fAutor === 'lore' && (t.autor || '').includes('lore'));
        return matchMonth && matchQuery && matchTipo && matchCuenta && matchCat && matchAutor;
    });
    renderTransactionHistoryTable(filtrados);
};

function checkRemindersAndAlerts(catGastosMap = {}) {
    const today = getLocalDateString();
    const selector = document.getElementById('global-month-selector');
    const activeMonth = selector ? selector.value : getLocalDateString().substring(0, 7);

    const { upcomingOrDueAlerts, paidCommitments, statusMap } = evaluateCommitmentsAndAlerts({
        budgets: state.globalBudgetData,
        transactions: state.globalTransData,
        activeMonth,
        todayIso: today,
        creditCards: CUENTAS_TARJETAS,
        catGastosMap
    });

    state.currentMonthAlertsCache = upcomingOrDueAlerts;

    const badge = document.getElementById('global-bell-badge');
    const bellIcon = document.getElementById('global-bell-vector');
    const listContainer = document.getElementById('notifications-center-list-container');

    if (state.currentMonthAlertsCache.length > 0) {
        if (badge) {
            badge.style.display = 'flex';
            badge.innerText = state.currentMonthAlertsCache.length;
        }
        if (bellIcon) bellIcon.classList.add('fa-shake');
    } else {
        if (badge) badge.style.display = 'none';
        if (bellIcon) bellIcon.classList.remove('fa-shake');
    }

    if (listContainer) {
        listContainer.innerHTML = "";

        if (state.currentMonthAlertsCache.length === 0 && paidCommitments.length > 0) {
            listContainer.innerHTML = `
                <div style="text-align: center; padding: 20px 10px 15px 10px;">
                    <i class="fa-solid fa-circle-check" style="font-size: 38px; color: var(--primary); margin-bottom: 10px;"></i>
                    <h4 style="font-size: 15px; color: #fff; margin-bottom: 4px;">¡Todos los compromisos al día!</h4>
                    <p style="font-size: 12px; color: var(--text-muted);">No tenés vencimientos pendientes para este mes.</p>
                </div>
            `;
        } else if (state.currentMonthAlertsCache.length === 0 && paidCommitments.length === 0) {
            listContainer.innerHTML = `<p style="font-size:13px; color:var(--text-muted); text-align:center; padding:25px;">Sin compromisos planificados para este mes.</p>`;
        }

        if (state.currentMonthAlertsCache.length > 0) {
            state.currentMonthAlertsCache.forEach(a => {
                const safeCat = escapeHTML(a.categoria);
                listContainer.innerHTML += `
                    <div class="alert-item-row ${escapeHTML(a.status)}">
                        <div>
                            <div style="font-weight:700; font-size:13px; color:#fff;">${safeCat}</div>
                            <div style="font-size:11px; color:var(--text-muted);">Vencimiento: ${escapeHTML(a.fechaFormateada)}</div>
                        </div>
                        <div style="display:flex; align-items:center; gap:10px;">
                            <div style="font-weight:700; color:var(--warning); font-size:14px;">$${Number(a.monto).toLocaleString('es-AR')}</div>
                            <button type="button" class="btn btn-sm btn-pay-alert" data-cat="${safeCat}" data-monto="${a.monto}" style="background:var(--blue); padding:6px 12px; font-size:11px;">
                                <i class="fa-solid fa-arrow-right"></i> Pagar
                            </button>
                        </div>
                    </div>`;
            });
        }

        if (paidCommitments.length > 0) {
            let paidHTML = `
                <div style="margin-top: 15px; border-top: 1px solid var(--border-color); padding-top: 12px;">
                    <div style="font-size: 11px; font-weight: 700; color: var(--primary); text-transform: uppercase; margin-bottom: 10px; display: flex; align-items: center; gap: 6px; letter-spacing: 0.5px;">
                        <i class="fa-solid fa-circle-check"></i> Pagados este mes (${paidCommitments.length})
                    </div>
            `;
            paidCommitments.forEach(p => {
                const subText = p.fechaPago ? `Abonado el ${escapeHTML(p.fechaPago)}` : `Vencimiento cubierto (${escapeHTML(p.fechaVto)})`;
                paidHTML += `
                    <div class="alert-item-row paid">
                        <div>
                            <div style="font-weight:600; font-size:12.5px; color:#fff;">${escapeHTML(p.categoria)}</div>
                            <div style="font-size:10.5px; color:var(--text-muted);">${subText}</div>
                        </div>
                        <div style="display:flex; align-items:center; gap:8px;">
                            <div style="font-weight:700; color:var(--primary); font-size:13px;">$${Number(p.monto).toLocaleString('es-AR')}</div>
                            <span style="font-size:11px; color:var(--primary);"><i class="fa-solid fa-check"></i></span>
                        </div>
                    </div>
                `;
            });
            paidHTML += `</div>`;
            listContainer.innerHTML += paidHTML;
        }

        if (!listContainer.dataset.eventsBound) {
            listContainer.addEventListener('click', (e) => {
                const payBtn = e.target.closest('.btn-pay-alert');
                if (payBtn) {
                    const cat = payBtn.getAttribute('data-cat');
                    const monto = parseFloat(payBtn.getAttribute('data-monto')) || 0;
                    window.UI.payPendingAlert(cat, monto);
                }
            });
            listContainer.dataset.eventsBound = 'true';
        }
    }

    return statusMap;
}

async function fetchAllPaginatedRows(tableName, userId, orderColumns = []) {
    const PAGE_SIZE = 1000;
    let allRows = [];
    let from = 0;

    while (true) {
        let query = _supabase
            .from(tableName)
            .select('*')
            .eq('user_id', userId);

        orderColumns.forEach(col => {
            query = query.order(col.column, { ascending: col.ascending });
        });

        const { data, error } = await query.range(from, from + PAGE_SIZE - 1);
        if (error) throw error;

        const chunk = data || [];
        allRows = allRows.concat(chunk);

        if (chunk.length < PAGE_SIZE) {
            break;
        }
        from += PAGE_SIZE;
    }

    return allRows;
}

async function loadUserDataFromDatabase() {
    if (!state.currentUser) return;
    try {
        await fetchDynamicCategories();
        populateSelectOptions();
        const selector = document.getElementById('global-month-selector');
        const activeMonth = selector ? selector.value : getLocalDateString().substring(0, 7);
        const [allTrans, bMesRes, allBudgetsHist] = await Promise.all([
            fetchAllPaginatedRows('transacciones', state.currentUser.id, [
                { column: 'fecha', ascending: false },
                { column: 'id', ascending: false }
            ]),
            _supabase.from('categorias').select('*').eq('user_id', state.currentUser.id).eq('periodo', activeMonth),
            fetchAllPaginatedRows('categorias', state.currentUser.id, [
                { column: 'periodo', ascending: false },
                { column: 'id', ascending: false }
            ])
        ]);
        if (bMesRes.error) throw bMesRes.error;
        state.globalTransData = allTrans;
        state.globalBudgetData = bMesRes.data || [];
        state.allBudgetDataHistorico = allBudgetsHist;
        await loadFundingRulesFromSupabase();
        await loadMonthlyReconciliationFromSupabase(activeMonth);
        recalculateFinancialMetrics();
        applyFilters();
    } catch (err) {
        console.error("Error cargando datos:", err);
        window.UI.showToast(navigator.onLine ? `Error al sincronizar: ${err.message || "Error interno"}` : "Sin conexión a internet", true);
    }
}

function updateStagingTotals() {
    let count = 0; let totalARS = 0; let totalUSD = 0;
    parsedStatementItems.forEach(item => { 
        if (item.selected) { 
            count++; 
            const signedMonto = item.esCredito ? -item.monto : item.monto;
            if (item.moneda === 'USD') totalUSD += signedMonto; 
            else totalARS += signedMonto; 
        } 
    });
    const lbl = document.getElementById('import-totals-label');
    if (lbl) lbl.innerText = `${count} seleccionados | $${Math.round(totalARS).toLocaleString('es-AR')} ARS | ${formatUSD(totalUSD)} USD`;
}

function renderStagingTable() {
    const tbody = document.getElementById('import-staging-tbody');
    if (!tbody) return;
    tbody.innerHTML = "";
    if (parsedStatementItems.length === 0) { 
        tbody.innerHTML = `<tr><td colspan="6" style="text-align:center; padding:25px; color:var(--text-muted);">No hay consumos en la lista.</td></tr>`; 
        updateStagingTotals(); 
        return; 
    }

    parsedStatementItems.forEach((item, index) => {
        const tr = document.createElement('tr');
        tr.className = `staging-row ${item.isDuplicate ? 'is-duplicate' : ''}`;
        const sym = item.moneda === 'USD' ? 'u$d' : '$';
        const sign = item.esCredito ? '-' : '';
        const formattedMonto = `${sign}${sym} ${item.monto.toLocaleString('es-AR', { minimumFractionDigits: 2 })}`;
        
        let tags = '';
        if (item.isDuplicate) tags += `<span style="font-size:9.5px; font-weight:700; color:var(--warning); margin-left:6px;"><i class="fa-solid fa-triangle-exclamation"></i> Registrado</span>`;
        if (item.esCredito) tags += `<span style="font-size:9.5px; font-weight:700; color:var(--primary); margin-left:6px;">[Reintegro]</span>`;
        if (item.esPendiente) tags += `<span style="font-size:9.5px; font-weight:700; color:var(--text-muted); margin-left:6px;">[Pendiente]</span>`;

        let catOptions = state.misCategoriasUnificadas.map(c => `<option value="${escapeHTML(c)}" ${c === item.categoria ? 'selected' : ''}>${escapeHTML(c)}</option>`).join('');

        tr.innerHTML = `
            <td style="text-align:center; vertical-align:middle;">
                <input type="checkbox" class="staging-item-checkbox" data-index="${index}" ${item.selected ? 'checked' : ''} style="width:18px; height:18px; cursor:pointer; accent-color:var(--primary);">
            </td>
            <td style="white-space:nowrap; font-size:12px; vertical-align:middle;">${escapeHTML(item.fecha)}</td>
            <td style="white-space:nowrap; font-weight:700; color:${item.esCredito ? 'var(--primary)' : (item.moneda === 'USD' ? 'var(--primary)' : '#fff')}; font-size:13px; vertical-align:middle;">${formattedMonto}</td>
            <td style="vertical-align:middle;"><div style="font-weight:500; font-size:12.5px;">${escapeHTML(item.descripcion)} ${tags}</div></td>
            <td style="vertical-align:middle;"><select class="staging-category-select" data-index="${index}">${catOptions}</select></td>
            <td style="text-align:center; vertical-align:middle;"><button type="button" class="btn-staging-remove" data-index="${index}" title="Quitar consumo de la lista"><i class="fa-solid fa-xmark"></i></button></td>
        `;
        tbody.appendChild(tr);
    });

    tbody.querySelectorAll('.staging-item-checkbox').forEach(chk => { 
        chk.addEventListener('change', (e) => { 
            const idx = parseInt(e.target.getAttribute('data-index'), 10); 
            parsedStatementItems[idx].selected = e.target.checked; 
            updateStagingTotals(); 
        }); 
    });

    tbody.querySelectorAll('.staging-category-select').forEach(sel => { 
        sel.addEventListener('change', (e) => { 
            const idx = parseInt(e.target.getAttribute('data-index'), 10); 
            parsedStatementItems[idx].categoria = e.target.value; 
        }); 
    });

    tbody.querySelectorAll('.btn-staging-remove').forEach(btn => { 
        btn.addEventListener('click', (e) => { 
            const targetBtn = e.target.closest('.btn-staging-remove'); 
            const idx = parseInt(targetBtn.getAttribute('data-index'), 10); 
            parsedStatementItems.splice(idx, 1); 
            renderStagingTable(); 
        }); 
    });

    updateStagingTotals();
}

function processStatementFile(file) {
    const targetCard = document.getElementById('import-target-card').value;
    const targetPeriod = document.getElementById('import-target-period') ? document.getElementById('import-target-period').value : document.getElementById('global-month-selector').value;

    if (!targetCard) { 
        window.UI.showAppAlert("Atención", "Seleccioná primero la tarjeta de crédito."); 
        return; 
    }

    const reader = new FileReader();
    reader.onload = async (e) => {
        try {
            parsedStatementItems = await parseVisaStatement(e.target.result, targetCard, state.misCategoriasUnificadas, targetPeriod);
            document.getElementById('import-step-upload').style.display = 'none';
            document.getElementById('import-step-review').style.display = 'flex';
            renderStagingTable();
        } catch (err) { 
            window.UI.showAppAlert("Error de Lectura", err.message); 
        }
    };
    reader.readAsArrayBuffer(file);
}

document.addEventListener('DOMContentLoaded', () => {
    const headerVerEl = document.getElementById('header-app-version');
    if (headerVerEl) headerVerEl.textContent = `V${APP_VERSION}`;
    if ('serviceWorker' in navigator) navigator.serviceWorker.register(withAssetVersion('./sw.js')).then((reg) => reg.update());
    initMonthSelector(); fetchMarketData();
    setInterval(() => {
        if (!document.hidden && navigator.onLine) {
            fetchMarketData();
        }
    }, 300000);
    window.addEventListener('market-fx-updated', () => { if (state.currentUser) recalculateFinancialMetrics(); });
    
    window.addEventListener('online', () => {
        syncOfflineQueue(async () => {
            window.UI.showToast("Operaciones sincronizadas automáticamente");
            await loadUserDataFromDatabase();
        });
    });

    renderChangelogTable();

    _supabase.auth.getSession().then(({ data: { session } }) => {
        if (session) {
            state.currentUser = session.user; 
            document.getElementById('login-screen').style.display = 'none'; 
            document.getElementById('dashboard-screen').style.display = 'block';
            loadUserDataFromDatabase(); 
            
            syncOfflineQueue(async () => {
                window.UI.showToast("Operaciones offline sincronizadas");
                await loadUserDataFromDatabase();
            });
        }
    });

    document.getElementById('form-auth-login')?.addEventListener('submit', async (e) => {
        e.preventDefault(); const btn = document.getElementById('btn-login-submit'); btn.disabled = true; btn.innerText = "Ingresando...";
        const { data, error } = await _supabase.auth.signInWithPassword({ email: document.getElementById('email').value.trim(), password: document.getElementById('password').value });
        btn.disabled = false; btn.innerText = "Iniciar Sesión";
        if (error) window.UI.showAppAlert("Fallo", error.message); else { state.currentUser = data.user; document.getElementById('login-screen').style.display = 'none'; document.getElementById('dashboard-screen').style.display = 'block'; loadUserDataFromDatabase(); }
    });
    
    document.getElementById('btn-header-logout')?.addEventListener('click', () => window.UI.showAppConfirm("Salir", "¿Querés cerrar sesión?", async () => { await _supabase.auth.signOut(); window.location.reload(); }));
    document.getElementById('global-month-selector')?.addEventListener('change', () => {
        hideRagCategoryPopover(true);
        initMonthSelector();
        loadUserDataFromDatabase();
    });
    document.getElementById('btn-header-bell')?.addEventListener('click', () => window.UI.openModal('notifications-modal-center'));
    document.getElementById('btn-nav-inicio')?.addEventListener('click', () => switchView('view-inicio', 'btn-nav-inicio'));
    document.getElementById('btn-nav-inversiones')?.addEventListener('click', () => switchView('view-inversiones', 'btn-nav-inversiones'));
    document.getElementById('btn-nav-rapido')?.addEventListener('click', () => switchView('view-rapido', 'btn-nav-rapido'));
    document.getElementById('btn-nav-mas')?.addEventListener('click', () => switchView('view-mas', 'btn-nav-mas'));
    document.getElementById('btn-nav-config')?.addEventListener('click', () => switchView('view-config', 'btn-nav-config'));
    document.getElementById('subtab-btn-presupuestos')?.addEventListener('click', () => switchSubTab('subview-presupuestos', 'subtab-btn-presupuestos'));
    document.getElementById('subtab-btn-historial')?.addEventListener('click', () => switchSubTab('subview-historial', 'subtab-btn-historial'));
    document.getElementById('subtab-btn-graficos')?.addEventListener('click', () => switchSubTab('subview-graficos', 'subtab-btn-graficos'));
    document.getElementById('config-tab-btn-tarjetas')?.addEventListener('click', () => switchConfigSubTab('config-subview-tarjetas', 'config-tab-btn-tarjetas'));
    document.getElementById('config-tab-btn-ajustes')?.addEventListener('click', () => switchConfigSubTab('config-subview-ajustes', 'config-tab-btn-ajustes'));
    document.getElementById('config-tab-btn-categorias')?.addEventListener('click', () => switchConfigSubTab('config-subview-categorias', 'config-tab-btn-categorias'));
    document.getElementById('config-tab-btn-reglas')?.addEventListener('click', () => switchConfigSubTab('config-subview-reglas', 'config-tab-btn-reglas'));
    document.getElementById('config-tab-btn-historial')?.addEventListener('click', () => switchConfigSubTab('config-subview-historial', 'config-tab-btn-historial'));
    ['FIJO', 'ESENCIAL', 'DISCRECIONAL'].forEach(natKey => {
        const k = natKey.toLowerCase();
        document.getElementById(`btn-chart-scale-toggle-${k}`)?.addEventListener('click', () => toggleInteractiveScale(natKey));
        document.getElementById(`btn-chart-zoom-reset-${k}`)?.addEventListener('click', () => resetInteractiveZoom(natKey));
        document.getElementById(`btn-chart-zoom-in-x-${k}`)?.addEventListener('click', () => zoomPerformanceChart(natKey, 'x', 0.8));
        document.getElementById(`btn-chart-zoom-out-x-${k}`)?.addEventListener('click', () => zoomPerformanceChart(natKey, 'x', 1.25));
        document.getElementById(`btn-chart-zoom-in-y-${k}`)?.addEventListener('click', () => zoomPerformanceChart(natKey, 'y', 0.8));
        document.getElementById(`btn-chart-zoom-out-y-${k}`)?.addEventListener('click', () => zoomPerformanceChart(natKey, 'y', 1.25));
    });
    document.getElementById('btn-history-zoom-reset')?.addEventListener('click', resetInteractiveHistoryZoom);
    document.getElementById('btn-history-zoom-in')?.addEventListener('click', () => zoomHistoryChart(0.8));
    document.getElementById('btn-history-zoom-out')?.addEventListener('click', () => zoomHistoryChart(1.25));
    document.getElementById('btn-daily-flow-scale-toggle')?.addEventListener('click', toggleDailyFlowScale);
    document.getElementById('btn-daily-flow-zoom-reset')?.addEventListener('click', resetDailyFlowZoom);
    document.getElementById('btn-daily-flow-zoom-in')?.addEventListener('click', () => zoomDailyFlowChart(0.8));
    document.getElementById('btn-daily-flow-zoom-out')?.addEventListener('click', () => zoomDailyFlowChart(1.25));
    document.getElementById('btn-inv-returns-scale-toggle')?.addEventListener('click', toggleInvestmentReturnsScale);
    document.getElementById('btn-inv-returns-zoom-reset')?.addEventListener('click', resetInvestmentReturnsZoom);
    document.getElementById('btn-inv-returns-zoom-in')?.addEventListener('click', () => zoomInvestmentReturnsChart(0.8));
    document.getElementById('btn-inv-returns-zoom-out')?.addEventListener('click', () => zoomInvestmentReturnsChart(1.25));

    document.querySelectorAll('.btn-inv-range').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.btn-inv-range').forEach(b => b.classList.remove('active'));
            const targetBtn = e.target.closest('.btn-inv-range');
            targetBtn.classList.add('active');
            const range = parseInt(targetBtn.getAttribute('data-range'), 10) || 6;
            state.selectedInvestmentHistoryRange = range;
            renderInvestmentReturnsChart(range);
        });
    });

    // Eventos del Gráfico Histórico por Categoría
    document.getElementById('cat-history-category-select')?.addEventListener('change', (e) => {
        state.selectedCategoryHistoryName = e.target.value;
        renderCategoryHistoryChart(state.selectedCategoryHistoryName, state.selectedCategoryHistoryRange);
    });

    document.querySelectorAll('.btn-range-pill:not(.btn-rag-mode):not(.btn-inv-range)').forEach(btn => {
        btn.addEventListener('click', (e) => {
            document.querySelectorAll('.btn-range-pill:not(.btn-rag-mode):not(.btn-inv-range)').forEach(b => b.classList.remove('active'));
            const targetBtn = e.target.closest('.btn-range-pill');
            targetBtn.classList.add('active');
            const range = parseInt(targetBtn.getAttribute('data-range'), 10) || 6;
            state.selectedCategoryHistoryRange = range;
            renderCategoryHistoryChart(state.selectedCategoryHistoryName, state.selectedCategoryHistoryRange);
        });
    });

    document.querySelectorAll('.btn-rag-mode').forEach(btn => {
        btn.addEventListener('click', (e) => {
            const targetBtn = e.target.closest('.btn-rag-mode');
            const mode = targetBtn.getAttribute('data-rag-mode') || 'NATURALEZA';
            state.ragViewMode = mode;
            try { localStorage.setItem('sf_rag_view_mode', mode); } catch (err) {}
            renderAccuracyTable(state.cachedCategoriesDataForChart);
        });
    });

    const syncSuggestedPreNature = () => {
        const catVal = document.getElementById('pre-cat')?.value || '';
        const fechaVal = document.getElementById('pre-fecha')?.value || '';
        const natSel = document.getElementById('pre-naturaleza');
        if (natSel && catVal) {
            natSel.value = resolveCategoryNature(catVal, null, fechaVal);
        }
    };
    document.getElementById('pre-cat')?.addEventListener('change', syncSuggestedPreNature);
    document.getElementById('pre-fecha')?.addEventListener('change', syncSuggestedPreNature);

    document.getElementById('btn-trigger-report')?.addEventListener('click', () => {
        const audit = executeFinancialAuditEngine(); 
        const body = document.getElementById('audit-modal-body');
        const reconS = audit.reconciliationSummary;
        const reconLine = (reconS && reconS.opReconciledCount > 0)
            ? `✓ Conciliación de cierre: ${reconS.precisionPct.toFixed(2)}% precisión (${reconS.scoreDelta >= 0 ? '+' : ''}${reconS.scoreDelta} pts)`
            : `ℹ Conciliación de cierre: Sin saldos reales cargados en Ajustes técnicos`;
        if (body) body.innerHTML = `<div style="background:var(--bg-input); padding:16px; border-radius:10px; margin-bottom:12px; border-left:4px solid ${audit.ratingColor};"><div style="font-weight:700; font-size:15px; color:#fff;">Score Contable: ${audit.score}/100</div><div style="font-size:12px; color:var(--text-muted); margin-top:2px;">Dictamen: <strong>${escapeHTML(audit.ratingText)}</strong></div></div><ul style="font-size:12px; color:var(--text-muted); line-height:1.6; padding-left:18px;"><li>${audit.transferenciasHuerfanas.length === 0 ? "✓ Partida doble cuadrada" : `⚠ ${audit.transferenciasHuerfanas.length} transferencias desalineadas`}</li><li>${audit.cuentasEnRojo.length === 0 ? "✓ Cajas operativas en positivo" : `⚠ Cuentas en saldo negativo: ${escapeHTML(audit.cuentasEnRojo.join(', '))}`}</li><li>${audit.tarjetasConDeuda.length === 0 ? "✓ Tarjetas al día" : `💳 Deuda en tarjetas: ${escapeHTML(audit.tarjetasConDeuda.join(', '))}`}</li><li>${audit.posiblesDuplicados.length === 0 ? "✓ Sin consumos duplicados" : `⚠ ${audit.posiblesDuplicados.length} posibles consumos repetidos`}</li><li>${escapeHTML(reconLine)}</li></ul>`;
        window.UI.openModal('audit-preflight-modal');
    });
    document.getElementById('btn-confirm-export-pdf')?.addEventListener('click', () => { window.UI.closeModal('audit-preflight-modal'); exportAuditPDF(state.cachedAuditResult); });

    const updateUnifiedFormUI = () => {
        const uniTipo = document.getElementById('uni-tipo');
        const uniOrigen = document.getElementById('uni-origen');
        const t = uniTipo ? uniTipo.value : 'GASTO';
        const origenVal = uniOrigen ? uniOrigen.value : '';
        const esTarjeta = CUENTAS_TARJETAS.includes(origenVal);

        const boxDestino = document.getElementById('box-uni-destino');
        const elDestino = document.getElementById('uni-destino');
        const boxCat = document.getElementById('box-uni-categoria');
        const boxDevengamiento = document.getElementById('box-uni-devengamiento');
        const boxRendSigno = document.getElementById('box-uni-rend-signo');
        const elRendSigno = document.getElementById('uni-rend-signo');
        const boxPureza = document.getElementById('box-uni-pureza');
        const elPureza = document.getElementById('uni-pureza');
        const boxExcluir = document.getElementById('box-uni-excluir');
        const boxMontoDestino = document.getElementById('box-uni-monto-destino');
        const elMontoDestino = document.getElementById('uni-monto-destino');
        const elConcepto = document.getElementById('uni-concepto');
        const lblOrigen = document.getElementById('lbl-uni-origen');

        if (t === 'RENDIMIENTO' && uniOrigen && CUENTAS_TARJETAS.includes(uniOrigen.value) && CUENTAS_COMITENTES.length > 0) {
            uniOrigen.value = CUENTAS_COMITENTES[0];
        }

        const purezaVal = elPureza ? elPureza.value : 'REINVERSION';
        const needsDestino = (t === 'TRANSFERENCIA' || t === 'CAMBIO_DIVISAS' || (t === 'RENDIMIENTO' && purezaVal === 'EXTRACCION'));
        if (boxDestino) boxDestino.style.display = needsDestino ? 'block' : 'none';
        if (elDestino) elDestino.required = needsDestino;

        if (boxCat) boxCat.style.display = (t === 'GASTO') ? 'block' : 'none';
        if (boxDevengamiento) {
            boxDevengamiento.style.display = (t === 'INGRESO') ? 'block' : 'none';
            if (t === 'INGRESO') updateIncomeAccrualOptions();
        }
        if (boxRendSigno) boxRendSigno.style.display = (t === 'RENDIMIENTO') ? 'block' : 'none';
        if (elRendSigno) {
            if (t === 'RENDIMIENTO' && purezaVal === 'EXTRACCION') {
                elRendSigno.value = 'GANANCIA';
                elRendSigno.disabled = true;
            } else {
                elRendSigno.disabled = false;
            }
        }
        if (boxPureza) boxPureza.style.display = (t === 'RENDIMIENTO') ? 'block' : 'none';
        if (boxExcluir) boxExcluir.style.display = (t === 'GASTO' && !esTarjeta) ? 'block' : 'none';
        
        if (boxMontoDestino) boxMontoDestino.style.display = (t === 'CAMBIO_DIVISAS') ? 'block' : 'none';
        if (elMontoDestino) elMontoDestino.required = (t === 'CAMBIO_DIVISAS');

        if (elConcepto) {
            elConcepto.placeholder = (t === 'RENDIMIENTO')
                ? 'Ej: FCI diciembre, intereses MP, dividendos...'
                : 'Ej: Compra Coto, Nafta YPF, Pago resumen...';
        }
        
        if (lblOrigen) {
            const labelText = (t === 'INGRESO')
                ? 'Cuenta Receptora'
                : (t === 'RENDIMIENTO' ? 'Plataforma / Cuenta de Inversión' : 'Cuenta Débito / Origen');
            if (lblOrigen.tagName === 'LABEL') {
                lblOrigen.innerText = labelText;
            } else {
                const innerLabel = lblOrigen.querySelector('label');
                if (innerLabel) innerLabel.innerText = labelText;
            }
        }
    };
    window.updateUnifiedFormUI = updateUnifiedFormUI;
    document.getElementById('uni-origen')?.addEventListener('change', updateUnifiedFormUI);
    document.getElementById('uni-pureza')?.addEventListener('change', updateUnifiedFormUI);
    document.getElementById('uni-fecha')?.addEventListener('change', updateIncomeAccrualOptions);

    const hoyIso = getLocalDateString();
    if (document.getElementById('uni-fecha')) document.getElementById('uni-fecha').value = hoyIso;
    if (document.getElementById('audit-fecha')) document.getElementById('audit-fecha').value = hoyIso;
    if (document.getElementById('close-card-fecha')) document.getElementById('close-card-fecha').value = hoyIso;
    updateIncomeAccrualOptions();

    // REGISTRO DE MOVIMIENTOS CON VALIDACIÓN DURA Y DEVENGAMIENTO (AUD-03, AUD-08)
    document.getElementById('unified-engine-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btnSubmit = document.getElementById('btn-unified-submit');
        
        try {
            if (!state.currentUser) {
                const { data: { session } } = await _supabase.auth.getSession();
                if (session?.user) {
                    state.currentUser = session.user;
                } else {
                    window.UI.showAppAlert("Sesión Expirada", "Por favor, cerrá sesión y volvé a ingresar.");
                    return;
                }
            }

            const elTipo = document.getElementById('uni-tipo');
            const elFecha = document.getElementById('uni-fecha');
            const elMonto = document.getElementById('uni-monto');
            const elConcepto = document.getElementById('uni-concepto');
            const elOrigen = document.getElementById('uni-origen');
            const elDestino = document.getElementById('uni-destino');
            const elCat = document.getElementById('uni-categoria');
            const elMoneda = document.getElementById('uni-moneda');
            const elPureza = document.getElementById('uni-pureza');
            const elRendSigno = document.getElementById('uni-rend-signo');
            const elExcluir = document.getElementById('uni-excluir');
            const elMontoDestino = document.getElementById('uni-monto-destino');
            const elPeriodoImputacion = document.getElementById('uni-periodo-imputacion');

            const opType = elTipo ? elTipo.value : 'GASTO';
            const montoNum = parseFloat(elMonto ? elMonto.value : 0);
            const montoDestNum = parseFloat(elMontoDestino ? elMontoDestino.value : 0) || 0;
            const origenVal = elOrigen ? elOrigen.value : '';
            const destinoVal = elDestino ? elDestino.value : '';
            const periodoImputacionVal = (opType === 'INGRESO' && elPeriodoImputacion) ? elPeriodoImputacion.value : '';

            if (!origenVal) {
                window.UI.showAppAlert("Atención", "Por favor, seleccioná una cuenta de origen.");
                return;
            }

            if (!isFinite(montoNum) || montoNum <= 0) {
                window.UI.showAppAlert("Importe Inválido", "El importe debe ser mayor a cero.");
                return;
            }

            if (opType === 'TRANSFERENCIA' && origenVal === destinoVal) {
                window.UI.showAppAlert("Operación Inválida", "La cuenta de origen y la cuenta destino no pueden ser la misma.");
                return;
            }

            if (opType === 'RENDIMIENTO' && elPureza && elPureza.value === 'EXTRACCION' && origenVal === destinoVal) {
                window.UI.showAppAlert("Operación Inválida", "La cuenta origen y la cuenta destino del rendimiento no pueden ser la misma.");
                return;
            }

            if (opType === 'CAMBIO_DIVISAS' && (!isFinite(montoDestNum) || montoDestNum <= 0)) {
                window.UI.showAppAlert("Importe Destino Requerido", "Debés ingresar el importe equivalente recibido mayor a cero.");
                return;
            }

            if (btnSubmit) {
                btnSubmit.disabled = true;
                btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Procesando...`;
            }

            const rawBatch = buildUnifiedTransactionBatch({
                type: opType,
                fecha: elFecha ? elFecha.value : getLocalDateString(),
                monto: montoNum,
                concepto: elConcepto ? elConcepto.value.trim() : '',
                origen: origenVal,
                destino: destinoVal,
                categoria: elCat ? elCat.value : '',
                moneda: elMoneda ? elMoneda.value : 'ARS',
                pureza: elPureza ? elPureza.value : 'REINVERSION',
                rendimientoSigno: elRendSigno ? elRendSigno.value : 'GANANCIA',
                excluirGasto: elExcluir ? elExcluir.checked : false,
                montoDestino: montoDestNum,
                periodoImputacion: periodoImputacionVal
            });

            const batch = (Array.isArray(rawBatch) ? rawBatch : [rawBatch]).map(item => ({
                ...item,
                user_id: item.user_id || state.currentUser.id,
                autor: item.autor || state.currentUser.email
            }));

            if (!navigator.onLine) {
                saveOfflineQueue(batch);
                const optimisticRows = batch.map((row, idx) => ({
                    ...row,
                    id: `offline_${Date.now()}_${idx}`
                }));
                state.globalTransData = [...optimisticRows, ...state.globalTransData];
                recalculateFinancialMetrics();
                applyFilters();
                window.UI.showToast("Operación guardada localmente (se sincronizará al volver la red)");
                if (elMonto) { elMonto.value = ""; elMonto.focus(); }
                if (elConcepto) elConcepto.value = "";
                if (elMontoDestino) elMontoDestino.value = "";
                if (elPeriodoImputacion) elPeriodoImputacion.value = "";
                return;
            }

            const { error } = await _supabase.from('transacciones').insert(batch);

            if (error) {
                window.UI.showAppAlert("Error al Guardar", error.message);
            } else {
                const okMsg = periodoImputacionVal
                    ? `Ingreso devengado a ${periodoImputacionVal}`
                    : (opType === 'RENDIMIENTO' ? "Rendimiento registrado con éxito" : "Movimiento registrado con éxito");
                window.UI.showToast(okMsg);
                if (elMonto) { elMonto.value = ""; elMonto.focus(); }
                if (elConcepto) elConcepto.value = "";
                if (elMontoDestino) elMontoDestino.value = "";
                if (elPeriodoImputacion) elPeriodoImputacion.value = "";
                if (elRendSigno) elRendSigno.value = "GANANCIA";
                loadUserDataFromDatabase();
            }
        } catch (err) {
            console.error("Error en procesamiento de movimiento:", err);
            window.UI.showAppAlert("Error de Validación", err.message);
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = `<i class="fa-solid fa-check"></i> Procesar Movimiento`;
            }
        }
    });

    // GUARDAR PRESUPUESTO DESDE FORMULARIO INFERIOR
    document.getElementById('form-save-budget')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const selector = document.getElementById('global-month-selector');
        const periodo = selector ? selector.value : getLocalDateString().substring(0, 7);
        const cat = document.getElementById('pre-cat').value;
        const monto = parseFloat(document.getElementById('pre-mon').value);
        let vencimiento = document.getElementById('pre-fecha').value || null;
        const rawNat = document.getElementById('pre-naturaleza')?.value || '';
        const naturaleza = resolveCategoryNature(cat, rawNat, vencimiento);

        if (!isFinite(monto) || monto < 0) {
            window.UI.showAppAlert("Monto Inválido", "Ingresá un presupuesto numérico mayor o igual a cero.");
            return;
        }

        if (vencimiento) {
            const rawDay = vencimiento.split('-')[2] || '10';
            const [curY, curM] = periodo.split('-').map(Number);
            const maxDay = new Date(curY, curM, 0).getDate();
            const safeDay = Math.min(parseInt(rawDay, 10), maxDay);
            vencimiento = `${periodo}-${String(safeDay).padStart(2, '0')}`;
        }

        try {
            const { data: existing, error: selErr } = await _supabase.from('categorias')
                .select('id')
                .eq('user_id', state.currentUser.id)
                .eq('nombre', cat)
                .eq('periodo', periodo)
                .maybeSingle();

            if (selErr) throw selErr;

            if (existing) {
                const { error: updErr } = await _supabase.from('categorias')
                    .update({ presupuesto_mensual: monto, fecha_vencimiento: vencimiento, naturaleza })
                    .eq('id', existing.id);
                if (updErr) throw updErr;
            } else {
                const { error: insErr } = await _supabase.from('categorias')
                    .insert([{
                        user_id: state.currentUser.id,
                        nombre: cat,
                        presupuesto_mensual: monto,
                        periodo,
                        fecha_vencimiento: vencimiento,
                        naturaleza
                    }]);
                if (insErr) throw insErr;
            }

            window.UI.showToast("Planificación guardada");
            document.getElementById('pre-mon').value = "";
            document.getElementById('pre-fecha').value = "";
            loadUserDataFromDatabase();
        } catch (err) {
            window.UI.showAppAlert("Error al Guardar Presupuesto", err.message);
        }
    });

    // MODAL EDITAR PRESUPUESTO
    document.getElementById('form-modal-edit-budget')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const selector = document.getElementById('global-month-selector');
        const periodo = selector ? selector.value : getLocalDateString().substring(0, 7);
        const catName = document.getElementById('edit-budget-cat-name').value;
        const num = parseFloat(document.getElementById('edit-budget-amount').value);
        let fechaVenc = document.getElementById('edit-budget-date')?.value || null;
        const rawNat = document.getElementById('edit-budget-naturaleza')?.value || '';
        const naturaleza = resolveCategoryNature(catName, rawNat, fechaVenc);

        if (!isFinite(num) || num < 0) {
            window.UI.showAppAlert("Entrada inválida", "Ingresá un monto numérico positivo.");
            return;
        }

        if (fechaVenc) {
            const rawDay = fechaVenc.split('-')[2] || '10';
            const [curY, curM] = periodo.split('-').map(Number);
            const maxDay = new Date(curY, curM, 0).getDate();
            const safeDay = Math.min(parseInt(rawDay, 10), maxDay);
            fechaVenc = `${periodo}-${String(safeDay).padStart(2, '0')}`;
        }

        try {
            const { data: existing, error: selErr } = await _supabase.from('categorias')
                .select('id')
                .eq('user_id', state.currentUser.id)
                .eq('nombre', catName)
                .eq('periodo', periodo)
                .maybeSingle();

            if (selErr) throw selErr;

            if (existing) {
                const { error: updErr } = await _supabase.from('categorias')
                    .update({ 
                        presupuesto_mensual: num,
                        fecha_vencimiento: fechaVenc,
                        naturaleza
                    })
                    .eq('id', existing.id);
                if (updErr) throw updErr;
            } else {
                const { error: insErr } = await _supabase.from('categorias')
                    .insert([{
                        user_id: state.currentUser.id,
                        nombre: catName,
                        presupuesto_mensual: num,
                        fecha_vencimiento: fechaVenc,
                        naturaleza,
                        periodo
                    }]);
                if (insErr) throw insErr;
            }

            window.UI.closeModal('modal-edit-budget');
            window.UI.showToast(`Presupuesto de "${catName}" actualizado`);
            loadUserDataFromDatabase();
        } catch (err) {
            window.UI.showAppAlert("Error", err.message);
        }
    });

    // LIQUIDACIÓN DE TARJETA
    document.getElementById('form-card-closing')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btnClosing = document.getElementById('btn-card-closing-submit');
        const tarjeta = document.getElementById('close-card-select').value;
        const fecha = document.getElementById('close-card-fecha').value;
        const sellos = parseFloat(document.getElementById('close-card-sellos').value) || 0;
        const intereses = parseFloat(document.getElementById('close-card-intereses').value) || 0;
        const otros = parseFloat(document.getElementById('close-card-otros').value) || 0;
        const moneda = document.getElementById('close-card-moneda').value;

        if (sellos < 0 || intereses < 0 || otros < 0) {
            window.UI.showAppAlert("Valores Inválidos", "Los cargos de resumen no pueden ser negativos.");
            return;
        }

        if (sellos === 0 && intereses === 0 && otros === 0) {
            window.UI.showAppAlert("Atención", "Ingresá al menos un cargo en impuestos, intereses o renovación.");
            return;
        }

        const mesPeriodo = fecha.substring(0, 7);
        const existingClosing = state.globalTransData.filter(t => 
            t.cuenta === tarjeta && 
            t.fecha && t.fecha.substring(0, 7) === mesPeriodo &&
            (t.categoria === 'Impuestos cuentas bancarias' || t.categoria === 'Impuestos y Sellos' || t.categoria === 'Intereses Financieros' || t.categoria === 'Servicios Bancarios' || (t.descripcion || '').toLowerCase().includes('resumen'))
        );

        const executeClosingInsert = async () => {
            if (btnClosing) {
                btnClosing.disabled = true;
                btnClosing.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Liquidando...`;
            }

            try {
                const batch = buildCreditCardClosingBatch({
                    tarjeta,
                    fecha,
                    impuestosSellos: sellos,
                    intereses,
                    otrosCargos: otros,
                    moneda
                }).map(item => ({
                    ...item,
                    user_id: state.currentUser.id,
                    autor: state.currentUser.email
                }));

                const { error } = await _supabase.from('transacciones').insert(batch);
                if (error) throw error;

                window.UI.closeModal('modal-card-closing');
                window.UI.showToast(`Resumen liquidado en ${tarjeta} (+${batch.length} cargos)`);
                document.getElementById('close-card-sellos').value = "";
                document.getElementById('close-card-intereses').value = "";
                document.getElementById('close-card-otros').value = "";
                await loadUserDataFromDatabase();
            } catch (err) {
                console.error("Error al liquidar resumen:", err);
                window.UI.showAppAlert("Error al Liquidar", err.message);
            } finally {
                if (btnClosing) {
                    btnClosing.disabled = false;
                    btnClosing.innerHTML = `<i class="fa-solid fa-file-invoice-dollar"></i> Imputar Cargos`;
                }
            }
        };

        if (existingClosing.length > 0) {
            window.UI.showAppConfirm(
                "Posible Duplicado de Liquidación",
                `Ya se encontraron ${existingClosing.length} cargos de liquidación previos para ${tarjeta} en ${mesPeriodo}. ¿Estás seguro de que deseas imputarlos nuevamente?`,
                executeClosingInsert
            );
        } else {
            await executeClosingInsert();
        }
    });

    // DUPLICAR MES ANTERIOR
    document.getElementById('btn-clone-budget')?.addEventListener('click', async () => {
        const currentPeriodo = document.getElementById('global-month-selector') ? document.getElementById('global-month-selector').value : getLocalDateString().substring(0, 7);
        const prevPeriodo = getPreviousMonthStr(currentPeriodo);
        
        window.UI.showAppConfirm("Copiar Presupuesto", `¿Deseas duplicar la asignación de ${prevPeriodo} en ${currentPeriodo}?`, async () => {
            const btn = document.getElementById('btn-clone-budget');
            if (btn) btn.disabled = true;

            try {
                const { data: prevBudgets, error: prevErr } = await _supabase.from('categorias')
                    .select('*')
                    .eq('user_id', state.currentUser.id)
                    .eq('periodo', prevPeriodo);

                if (prevErr) throw prevErr;
                if (!prevBudgets || prevBudgets.length === 0) {
                    window.UI.showAppAlert("Sin Registros", `No hay presupuestos previos registrados en ${prevPeriodo} para duplicar.`);
                    return;
                }

                const { data: existingTarget, error: exErr } = await _supabase.from('categorias')
                    .select('id, nombre')
                    .eq('user_id', state.currentUser.id)
                    .eq('periodo', currentPeriodo);

                if (exErr) throw exErr;

                const [targetYear, targetMonth] = currentPeriodo.split('-').map(Number);
                const maxDaysInTargetMonth = new Date(targetYear, targetMonth, 0).getDate();

                const existingMap = new Map((existingTarget || []).map(item => [item.nombre, item.id]));
                const updatePromises = [];
                const insertBatch = [];

                prevBudgets.forEach(b => {
                    let adjustedDueDate = null;
                    if (b.fecha_vencimiento) {
                        try {
                            const [, , oldD] = b.fecha_vencimiento.split('-').map(Number);
                            const newDay = Math.min(oldD, maxDaysInTargetMonth);
                            adjustedDueDate = `${targetYear}-${String(targetMonth).padStart(2, '0')}-${String(newDay).padStart(2, '0')}`;
                        } catch (e) {
                            adjustedDueDate = null;
                        }
                    }

                    const clonedNat = resolveCategoryNature(b.nombre, b.naturaleza, adjustedDueDate);
                    const targetId = existingMap.get(b.nombre);
                    if (targetId) {
                        updatePromises.push(
                            _supabase.from('categorias')
                                .update({
                                    presupuesto_mensual: b.presupuesto_mensual,
                                    fecha_vencimiento: adjustedDueDate,
                                    naturaleza: clonedNat
                                })
                                .eq('id', targetId)
                        );
                    } else {
                        insertBatch.push({
                            user_id: state.currentUser.id,
                            nombre: b.nombre,
                            presupuesto_mensual: b.presupuesto_mensual,
                            periodo: currentPeriodo,
                            fecha_vencimiento: adjustedDueDate,
                            naturaleza: clonedNat
                        });
                    }
                });

                if (insertBatch.length > 0) {
                    const { error: insError } = await _supabase.from('categorias').insert(insertBatch);
                    if (insError) throw insError;
                }

                if (updatePromises.length > 0) {
                    await Promise.all(updatePromises);
                }

                window.UI.showToast(`Presupuesto de ${prevPeriodo} duplicado a ${currentPeriodo}`);
                await loadUserDataFromDatabase();
            } catch (err) {
                console.error("Error al duplicar presupuestos:", err);
                window.UI.showAppAlert("Error", "No se pudo duplicar el presupuesto: " + err.message);
            } finally {
                if (btn) btn.disabled = false;
            }
        });
    });

    // GUARDAR EDICIÓN DE MOVIMIENTO CON SINCRONIZACIÓN COMPLETA DE ASIENTO ESPEJO (AUD-09)
    document.getElementById('modal-edit-form')?.addEventListener('submit', async (e) => {
        e.preventDefault(); 
        if (!state.editingTransactionId) return;
        
        const btnSubmit = document.getElementById('btn-edit-transaction-submit');
        const t = state.globalTransData.find(item => item.id === state.editingTransactionId); 
        if (!t) return;

        let numMonto = parseFloat(document.getElementById('edit-form-importe').value) || 0;
        if (!isFinite(numMonto) || numMonto <= 0) {
            window.UI.showAppAlert("Importe Inválido", "El importe del movimiento debe ser mayor a cero.");
            return;
        }

        const esCredito = (document.getElementById('edit-form-es-credito')?.value === 'true');
        
        if (esCredito) {
            numMonto = -Math.abs(numMonto);
        } else {
            numMonto = Math.abs(numMonto);
        }

        const nuevaMoneda = document.getElementById('edit-form-moneda').value;
        let nuevoTipoCambio = parseFloat(t.tipo_cambio) || 1;
        
        if (nuevaMoneda === 'USD') {
            if (nuevoTipoCambio <= 1) {
                nuevoTipoCambio = TIPO_CAMBIO_PRESUPUESTO;
            }
        } else {
            nuevoTipoCambio = 1;
        }

        const elEditExcluir = document.getElementById('edit-form-excluir');
        const boxEditExcluirVis = document.getElementById('box-edit-excluir');
        let nuevoPresupuestado = document.getElementById('edit-form-presupuestado').value || 'NO';
        if (boxEditExcluirVis && boxEditExcluirVis.style.display !== 'none' && elEditExcluir) {
            if (elEditExcluir.checked) {
                nuevoPresupuestado = 'NO_COMPUTA';
            } else {
                const catElegida = document.getElementById('edit-form-categoria').value;
                nuevoPresupuestado = state.globalBudgetData.some(b => b.nombre === catElegida && parseFloat(b.presupuesto_mensual) > 0) ? 'SI' : 'NO';
            }
        }

        const payload = { 
            fecha: document.getElementById('edit-form-fecha').value, 
            monto: numMonto, 
            descripcion: document.getElementById('edit-form-concepto').value.trim(), 
            cuenta: document.getElementById('edit-form-metodo').value, 
            categoria: document.getElementById('edit-form-categoria').value, 
            presupuestado: nuevoPresupuestado, 
            moneda: nuevaMoneda,
            tipo_cambio: nuevoTipoCambio
        };

        const isGroup = !!t.transfer_group_id;
        
        // AUD-N07: Proteger partida doble en categorías de transferencias
        if (isGroup && t.categoria === 'Transferencia Interna' && payload.categoria !== 'Transferencia Interna') {
            window.UI.showAppAlert("Edición Bloqueada", "No podés cambiar la categoría de una transferencia vinculada.");
            return;
        }

        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Guardando...`;
        }

        try {
            const updates = [_supabase.from('transacciones').update(payload).eq('id', state.editingTransactionId)];

            if (isGroup) { 
                const peer = state.globalTransData.find(item => item.transfer_group_id === t.transfer_group_id && item.id !== t.id); 
                if (peer) {
                    if (t.categoria === 'Transferencia Interna' && payload.cuenta === peer.cuenta) {
                        window.UI.showAppAlert("Operación Inválida", "La cuenta de origen y destino de la transferencia no pueden coincidir.");
                        if (btnSubmit) {
                            btnSubmit.disabled = false;
                            btnSubmit.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Guardar Cambios`;
                        }
                        return;
                    }

                    const peerPayload = { fecha: payload.fecha }; 
                    if (t.categoria !== 'Compra/Venta Divisas') { 
                        peerPayload.monto = Math.abs(payload.monto); 
                        peerPayload.moneda = payload.moneda;
                        peerPayload.tipo_cambio = payload.tipo_cambio;
                    }
                    // Sincroniza glosas de ambos asientos si cambió la cuenta en una transferencia (AUD-09)
                    if (t.categoria === 'Transferencia Interna' && payload.cuenta !== t.cuenta) {
                        if (t.tipo === 'gasto') {
                            payload.descripcion = `Pase hacia ${peer.cuenta}`;
                            peerPayload.descripcion = `Pase desde ${payload.cuenta}`;
                        } else {
                            payload.descripcion = `Pase desde ${peer.cuenta}`;
                            peerPayload.descripcion = `Pase hacia ${payload.cuenta}`;
                        }
                        updates[0] = _supabase.from('transacciones').update(payload).eq('id', state.editingTransactionId);
                    }
                    updates.push(_supabase.from('transacciones').update(peerPayload).eq('id', peer.id)); 
                } 
            }

            const results = await Promise.all(updates);
            const err = results.find(r => r.error);

            if (err) throw err.error;
            
            window.UI.closeModal('edit-transaction-modal'); 
            window.UI.showToast(isGroup ? "Partida doble sincronizada con éxito" : "Registro actualizado correctamente"); 
            await loadUserDataFromDatabase();
        } catch (err) {
            console.error("Error al actualizar movimiento:", err);
            window.UI.showAppAlert("Error al Guardar", err.message);
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = `<i class="fa-solid fa-floppy-disk"></i> Guardar Cambios`;
            }
        }
    });

    // CONCILIACIÓN DE SALDOS DE CIERRE (v9.7)
    const collectReconciliationInputs = () => {
        const next = { ...(state.monthlyReconciliation || {}) };
        document.querySelectorAll('.recon-real-input[data-recon-key]').forEach(inp => {
            const key = inp.getAttribute('data-recon-key');
            const raw = inp.value.trim();
            if (raw === '') {
                delete next[key];
            } else if (isFinite(parseFloat(raw))) {
                next[key] = Number(parseFloat(raw).toFixed(2));
            }
        });
        return next;
    };

    document.getElementById('monthly-reconciliation-box')?.addEventListener('change', (e) => {
        if (e.target.classList.contains('recon-real-input')) {
            state.monthlyReconciliation = collectReconciliationInputs();
            renderMonthlyReconciliationUI();
        }
    });

    document.getElementById('btn-save-reconciliation')?.addEventListener('click', async () => {
        const data = collectReconciliationInputs();
        await saveMonthlyReconciliationToSupabase(data, true);
        renderMonthlyReconciliationUI();
    });

    document.getElementById('btn-apply-auto-reconciliation')?.addEventListener('click', async () => {
        const data = collectReconciliationInputs();
        await saveMonthlyReconciliationToSupabase(data, false);
        const activePeriod = getActivePeriodStr();
        const cutoffDate = getEndOfMonthDateStr(activePeriod);

        const summary = evaluateMonthlyReconciliation({
            reconData: state.monthlyReconciliation || {},
            balancesARS: state.currentAccountBalancesARS,
            balancesUSD: state.currentAccountBalancesUSD,
            operationalAccounts: CUENTAS_OPERATIVAS,
            investmentAccounts: CUENTAS_COMITENTES,
            totalGastosMes: state.currentMonthMetrics?.totalEgresosRealesMes || 0,
            fxRate: TIPO_CAMBIO_PRESUPUESTO,
            transactions: state.globalTransData || [],
            activeMonth: activePeriod
        });

        const batch = [];
        summary.operationalRows.forEach(r => {
            if (r.hasReal && Math.abs(r.pendingDiff) >= 0.01) {
                batch.push({
                    user_id: state.currentUser.id,
                    tipo: r.pendingDiff > 0 ? 'ingreso' : 'gasto',
                    monto: Math.abs(r.pendingDiff),
                    fecha: cutoffDate,
                    categoria: 'Ajuste Técnico Saldos',
                    cuenta: r.account,
                    descripcion: `Conciliación cierre ${activePeriod}`,
                    presupuestado: 'NO_COMPUTA',
                    moneda: r.currency,
                    tipo_cambio: r.currency === 'USD' ? TIPO_CAMBIO_PRESUPUESTO : 1,
                    autor: state.currentUser.email
                });
            }
        });

        summary.investmentRows.forEach(r => {
            if (r.hasReal && Math.abs(r.pendingDiff) >= 0.01) {
                batch.push({
                    user_id: state.currentUser.id,
                    tipo: r.pendingDiff > 0 ? 'ingreso' : 'gasto',
                    monto: Math.abs(r.pendingDiff),
                    fecha: cutoffDate,
                    categoria: 'Rendimiento Inversiones',
                    cuenta: r.account,
                    descripcion: `Rendimiento mensual cierre ${activePeriod}`,
                    presupuestado: 'NO_COMPUTA',
                    moneda: r.currency,
                    tipo_cambio: r.currency === 'USD' ? TIPO_CAMBIO_PRESUPUESTO : 1,
                    autor: state.currentUser.email
                });
            }
        });

        if (batch.length === 0) {
            window.UI.showAppAlert("Todo Cuadrado", "No hay diferencias pendientes para ajustar en las cuentas relevadas.");
            return;
        }

        window.UI.showAppConfirm(
            "Generar Ajustes Automáticos",
            `Se crearán ${batch.length} registros contables al ${cutoffDate} (Ajustes Técnicos para cuentas operativas y Rendimiento Inversiones para comitentes) para dejar las diferencias en $0. ¿Confirmás?`,
            async () => {
                try {
                    const { error } = await _supabase.from('transacciones').insert(batch);
                    if (error) throw error;
                    window.UI.showToast(`Se aplicaron ${batch.length} ajustes de conciliación`);
                    await loadUserDataFromDatabase();
                } catch (err) {
                    window.UI.showAppAlert("Error al Ajustar", err.message);
                }
            }
        );
    });

    // AJUSTE TÉCNICO DE SALDOS
    document.getElementById('form-audit-adjust')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const btnSubmit = document.getElementById('btn-audit-adjust-submit');
        const numMonto = parseFloat(document.getElementById('audit-monto').value);

        if (!isFinite(numMonto) || numMonto <= 0) {
            window.UI.showAppAlert("Importe Inválido", "El importe del ajuste técnico debe ser mayor a cero.");
            return;
        }

        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Aplicando...`;
        }

        try {
            const payload = { 
                user_id: state.currentUser.id, 
                tipo: document.getElementById('audit-tipo').value === 'AJUSTE_POSITIVO' ? 'ingreso' : 'gasto', 
                monto: Math.abs(numMonto), 
                fecha: document.getElementById('audit-fecha').value, 
                categoria: 'Ajuste Técnico Saldos', 
                cuenta: document.getElementById('audit-cuenta').value, 
                descripcion: `Reconciliación: ${document.getElementById('audit-concepto').value.trim()}`, 
                presupuestado: 'NO_COMPUTA', 
                moneda: document.getElementById('audit-moneda').value, 
                tipo_cambio: (document.getElementById('audit-moneda').value === 'USD') ? TIPO_CAMBIO_PRESUPUESTO : 1,
                autor: state.currentUser.email 
            };

            const { error } = await _supabase.from('transacciones').insert([payload]);
            if (error) throw error;

            window.UI.showToast("Ajuste aplicado correctamente"); 
            document.getElementById('audit-monto').value = ""; 
            document.getElementById('audit-concepto').value = ""; 
            await loadUserDataFromDatabase();
        } catch (err) {
            console.error("Error en ajuste técnico:", err);
            window.UI.showAppAlert("Error en Ajuste", err.message);
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = `Aplicar Ajuste Contable`;
            }
        }
    });

    // PRIORIDAD Y REGLAS DE ORIGEN DE FONDOS EN AJUSTES
    document.getElementById('funding-priority-list')?.addEventListener('click', (e) => {
        const upBtn = e.target.closest('.btn-prio-up');
        const downBtn = e.target.closest('.btn-prio-down');
        const btn = upBtn || downBtn;
        if (!btn) return;
        const idx = parseInt(btn.getAttribute('data-idx'), 10);
        const cfg = getEffectiveFundingConfig();
        const order = [...cfg.priorityOrder];
        const targetIdx = upBtn ? idx - 1 : idx + 1;
        if (idx < 0 || targetIdx < 0 || targetIdx >= order.length) return;
        const tmp = order[idx];
        order[idx] = order[targetIdx];
        order[targetIdx] = tmp;
        state.fundingRulesConfig = { ...cfg, priorityOrder: order };
        renderFundingRulesSettingsUI();
    });

    document.getElementById('btn-save-funding-rules')?.addEventListener('click', async () => {
        const cfg = getEffectiveFundingConfig();
        const updatedCatRules = { ...cfg.categoryRules };
        document.querySelectorAll('#funding-category-rules-tbody tr[data-cat-rule]').forEach(tr => {
            const cat = tr.getAttribute('data-cat-rule');
            const sel = tr.querySelector('.funding-cat-acc-select');
            const chk = tr.querySelector('.funding-cat-gal-check');
            if (cat && sel) {
                const assigned = sel.value || 'AUTO';
                const allowGal = Boolean(chk && chk.checked) || assigned === 'Galicia';
                updatedCatRules[cat] = {
                    assignedAccount: assigned,
                    allowGalicia: allowGal
                };
            }
        });
        await saveFundingRulesConfig({
            priorityOrder: cfg.priorityOrder,
            categoryRules: updatedCatRules,
            cardAccountMap: cfg.cardAccountMap
        }, true);
        recalculateFinancialMetrics();
    });

    ['uni-categoria', 'uni-monto', 'uni-moneda', 'uni-origen'].forEach(id => {
        document.getElementById(id)?.addEventListener('change', () => renderGastoFundingRecommendation());
        document.getElementById(id)?.addEventListener('input', () => renderGastoFundingRecommendation());
    });

    // CREACIÓN DE CATEGORÍA CON REGLA INICIAL
    document.getElementById('form-new-category')?.addEventListener('submit', async (e) => {
        e.preventDefault(); 
        const btnSubmit = document.getElementById('btn-new-cat-submit');
        const catName = document.getElementById('new-cat-name').value.trim(); 
        if (!catName) return;

        const initAssigned = document.getElementById('new-cat-assigned-account')?.value || 'AUTO';
        const initAllowGal = Boolean(document.getElementById('new-cat-allow-galicia')?.checked) || initAssigned === 'Galicia';

        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Creando...`;
        }

        try {
            const { error } = await _supabase.from('user_categories').insert([{ user_id: state.currentUser.id, nombre_categoria: catName }]);
            if (error) throw error;

            const cfg = getEffectiveFundingConfig();
            await saveFundingRulesConfig({
                ...cfg,
                categoryRules: {
                    ...cfg.categoryRules,
                    [catName]: {
                        assignedAccount: initAssigned,
                        allowGalicia: initAllowGal
                    }
                }
            }, false);

            window.UI.showToast(`Categoría "${catName}" añadida con su regla inicial`); 
            document.getElementById('new-cat-name').value = ""; 
            const galChk = document.getElementById('new-cat-allow-galicia');
            if (galChk) galChk.checked = false;
            await loadUserDataFromDatabase();
        } catch (err) {
            console.error("Error al crear categoría:", err);
            window.UI.showAppAlert("Error", err.message);
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.innerHTML = `<i class="fa-solid fa-plus"></i> Crear Categoría`;
            }
        }
    });

    document.getElementById('btn-open-statement-importer')?.addEventListener('click', () => {
        document.getElementById('import-step-upload').style.display = 'block'; 
        document.getElementById('import-step-review').style.display = 'none'; 
        document.getElementById('import-file-input').value = ""; 
        parsedStatementItems = []; 
        
        const currentSelectedMonth = document.getElementById('global-month-selector') ? document.getElementById('global-month-selector').value : '';
        const importMonthEl = document.getElementById('import-target-period');
        if (importMonthEl && currentSelectedMonth) {
            importMonthEl.value = currentSelectedMonth;
        }

        window.UI.openModal('modal-import-statement');
    });

    document.getElementById('import-dropzone')?.addEventListener('click', () => document.getElementById('import-file-input').click());
    document.getElementById('import-file-input')?.addEventListener('change', (e) => { if (e.target.files && e.target.files[0]) processStatementFile(e.target.files[0]); });
    document.getElementById('import-check-all')?.addEventListener('change', (e) => { parsedStatementItems.forEach(item => item.selected = e.target.checked); renderStagingTable(); });
    document.getElementById('btn-import-reset')?.addEventListener('click', () => { 
        document.getElementById('import-step-upload').style.display = 'block'; 
        document.getElementById('import-step-review').style.display = 'none'; 
        document.getElementById('import-file-input').value = ""; 
        parsedStatementItems = []; 
    });

    // INYECCIÓN DE CONSUMOS BANCARIOS
    document.getElementById('btn-confirm-import')?.addEventListener('click', async () => {
        const targetCard = document.getElementById('import-target-card').value; 
        const seleccionados = parsedStatementItems.filter(item => item.selected);

        if (seleccionados.length === 0) { 
            window.UI.showAppAlert("Atención", "No has seleccionado ningún consumo."); 
            return; 
        }

        const btn = document.getElementById('btn-confirm-import'); 
        btn.disabled = true; 
        btn.innerHTML = `<i class="fa-solid fa-spinner fa-spin"></i> Inyectando...`;

        try {
            const batch = seleccionados.map(item => ({ 
                user_id: state.currentUser.id, 
                fecha: item.fecha, 
                monto: item.esCredito ? -Math.abs(item.monto) : Math.abs(item.monto), 
                descripcion: item.descripcion, 
                cuenta: targetCard, 
                categoria: item.categoria, 
                tipo: 'gasto', 
                presupuestado: 'SI', 
                moneda: item.moneda, 
                tipo_cambio: item.tipo_cambio || (item.moneda === 'USD' ? TIPO_CAMBIO_PRESUPUESTO : 1),
                autor: state.currentUser.email 
            }));

            const { error } = await _supabase.from('transacciones').insert(batch);
            if (error) throw error;

            parsedStatementItems = [];
            const fileInput = document.getElementById('import-file-input');
            if (fileInput) fileInput.value = "";

            window.UI.closeModal('modal-import-statement'); 
            window.UI.showToast(`Se inyectaron ${batch.length} consumos a ${targetCard}`); 
            await loadUserDataFromDatabase();
        } catch (err) {
            console.error("Error al inyectar consumos:", err);
            window.UI.showAppAlert("Error", err.message);
        } finally {
            btn.disabled = false; 
            btn.innerHTML = `<i class="fa-solid fa-check-double"></i> Inyectar al Historial`;
        }
    });

    document.getElementById('filter-search')?.addEventListener('input', applyFilters); 
    document.getElementById('filter-tipo')?.addEventListener('change', applyFilters); 
    document.getElementById('filter-cuenta')?.addEventListener('change', applyFilters); 
    document.getElementById('filter-categoria')?.addEventListener('change', applyFilters); 
    document.getElementById('filter-autor')?.addEventListener('change', applyFilters);
});
