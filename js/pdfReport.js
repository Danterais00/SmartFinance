import { state, CUENTAS_OPERATIVAS, CUENTAS_COMITENTES, CUENTAS_COMITENTES_META, CUENTAS_TARJETAS, NATURALEZA_META, resolveCategoryNature, formatUSD, formatInvestmentReturnParts, getLocalDateString } from './state.js?v=9.24';
import { TIPO_CAMBIO_PRESUPUESTO } from './supabaseClient.js?v=9.24';
import { convertTransactionToARS, isComputableBudgetExpense, sortCategoriesByNature, sortExcessCategoriesByAmount, buildDailyBudgetFlowData, buildMonthlyInvestmentReturnsData } from './financeEngine.js?v=9.24';

/**
 * Renderiza un gráfico de Chart.js fuera de pantalla y devuelve su imagen PNG
 * en base64 de alta resolución para incrustar en el PDF.
 */
async function captureOffscreenChart(chartConfig, width = 900, height = 380) {
    return new Promise((resolve) => {
        const wrapper = document.createElement('div');
        wrapper.style.width = `${width}px`;
        wrapper.style.height = `${height}px`;
        wrapper.style.position = 'fixed';
        wrapper.style.left = '-10000px';
        wrapper.style.top = '0';
        wrapper.style.backgroundColor = '#14141f';
        wrapper.style.pointerEvents = 'none';
        document.body.appendChild(wrapper);

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.style.width = `${width}px`;
        canvas.style.height = `${height}px`;
        wrapper.appendChild(canvas);

        const config = {
            type: chartConfig.type,
            data: JSON.parse(JSON.stringify(chartConfig.data || {})),
            options: {
                ...(chartConfig.options || {}),
                animation: false,
                responsive: false,
                maintainAspectRatio: false,
                devicePixelRatio: 2
            }
        };

        let chart = null;
        try {
            chart = new window.Chart(canvas.getContext('2d'), config);
        } catch (e) {
            console.warn('Error al instanciar gráfico offscreen:', e);
            if (wrapper.parentNode) document.body.removeChild(wrapper);
            resolve(null);
            return;
        }

        setTimeout(() => {
            let imgData = null;
            try {
                imgData = canvas.toDataURL('image/png', 1.0);
            } catch (e) {
                console.warn('Error al exportar canvas offscreen:', e);
            }
            if (chart) chart.destroy();
            if (wrapper.parentNode) document.body.removeChild(wrapper);
            resolve(imgData);
        }, 300);
    });
}

export async function exportAuditPDF(auditResult) {
    if (!window.jspdf || !window.jspdf.jsPDF || !window.Chart) {
        if (window.UI && typeof window.UI.showAppAlert === 'function') {
            window.UI.showAppAlert("Cargando Librerías", "Aguardá unos segundos, las librerías de exportación aún se están cargando.");
        } else {
            alert("Aguardá unos segundos, las librerías de exportación aún se están cargando.");
        }
        return;
    }

    if (window.UI && typeof window.UI.showToast === 'function') {
        window.UI.showToast("Generando reporte con gráficos de alta resolución...");
    }

    try {
        const { jsPDF } = window.jspdf;
        const doc = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });

        const selector = document.getElementById('global-month-selector');
        const periodo = (selector && selector.selectedIndex >= 0)
            ? selector.options[selector.selectedIndex].text
            : getLocalDateString().substring(0, 7);
        const usuarioEmail = (state.currentUser && state.currentUser.email) ? state.currentUser.email : 'Usuario';
        const activePeriod = selector ? selector.value : getLocalDateString().substring(0, 7);

        // ==========================================
        // 0. ENCABEZADO INSTITUCIONAL
        // ==========================================
        doc.setFillColor(20, 20, 31);
        doc.rect(0, 0, 210, 36, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(20);
        doc.text("SmartFinance AI", 14, 18);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(10);
        doc.setTextColor(156, 163, 175);
        doc.text(`Informe Financiero y Auditoría de Cierre - ${periodo}`, 14, 26);
        doc.setFontSize(8);
        doc.text(`Emitido el: ${getLocalDateString()} | Usuario: ${usuarioEmail}`, 14, 32);

        let y = 46;

        // ==========================================
        // 1. RESUMEN PATRIMONIAL Y FLUJO DEL MES
        // ==========================================
        doc.setFontSize(13);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text("1. Resumen Patrimonial y Flujo del Mes", 14, y);

        const m = state.currentMonthMetrics || {};
        let totalActivos = m.totalActivos;
        let deudaTarjetas = m.deudaTarjetasTotal;
        let patrimonioNeto = m.patrimonioNeto;

        if (totalActivos === undefined) {
            const cuentasActivoUnicas = [...new Set([...CUENTAS_OPERATIVAS, ...CUENTAS_COMITENTES])];
            totalActivos = 0;
            cuentasActivoUnicas.forEach(acc => {
                totalActivos += (state.currentAccountBalancesARS[acc] || 0) + ((state.currentAccountBalancesUSD[acc] || 0) * TIPO_CAMBIO_PRESUPUESTO);
            });
            deudaTarjetas = 0;
            CUENTAS_TARJETAS.forEach(c => {
                deudaTarjetas += (state.creditCardDebtARS[c] || 0) + ((state.creditCardDebtUSD[c] || 0) * TIPO_CAMBIO_PRESUPUESTO);
            });
            patrimonioNeto = totalActivos - deudaTarjetas;
        }

        const rawCategories = state.cachedCategoriesDataForChart || [];
        let gastoComputado = 0;
        rawCategories.forEach(c => {
            gastoComputado += (parseFloat(c.gasto) || 0);
        });

        const metaMes = (m.totalPlanificadoMes !== undefined)
            ? m.totalPlanificadoMes
            : rawCategories.reduce((acc, c) => acc + (parseFloat(c.meta) || 0), 0);
        const ingresosMes = m.totalIngresosMes !== undefined ? m.totalIngresosMes : 0;
        const gastosRealesTotales = m.totalEgresosRealesMes !== undefined ? m.totalEgresosRealesMes : gastoComputado;
        const ahorroNetoReal = m.ahorroMes !== undefined ? m.ahorroMes : (ingresosMes - gastosRealesTotales);
        const disponiblePresupuestario = metaMes - gastoComputado;

        const summaryData = [
            ["Patrimonio Neto al Cierre del Período", `${patrimonioNeto < 0 ? '-' : ''}$${Math.round(Math.abs(patrimonioNeto)).toLocaleString('es-AR')}`],
            ["Activos Totales (Bancos + Inversiones)", `$${Math.round(totalActivos).toLocaleString('es-AR')}`],
            ["Pasivo Exigible (Tarjetas de Crédito)", deudaTarjetas > 0 ? `-$${Math.round(deudaTarjetas).toLocaleString('es-AR')}` : (deudaTarjetas < 0 ? `+$${Math.round(Math.abs(deudaTarjetas)).toLocaleString('es-AR')} (A favor)` : '$0')],
            ["Ingresos Reales del Período", `$${Math.round(ingresosMes).toLocaleString('es-AR')}`],
            ["Gastos Reales Totales del Período", `$${Math.round(gastosRealesTotales).toLocaleString('es-AR')} (Computado: $${Math.round(gastoComputado).toLocaleString('es-AR')})`],
            ["Presupuesto Meta Planificado", `$${Math.round(metaMes).toLocaleString('es-AR')}`],
            ["Ahorro Neto Real (Ingresos - Gastos Reales)", `${ahorroNetoReal >= 0 ? '+' : '-'}$${Math.round(Math.abs(ahorroNetoReal)).toLocaleString('es-AR')}`],
            ["Disponible / Desvío Presupuestario Global", `${disponiblePresupuestario >= 0 ? '+' : '-'}$${Math.round(Math.abs(disponiblePresupuestario)).toLocaleString('es-AR')}`]
        ];

        doc.autoTable({
            startY: y + 4,
            body: summaryData,
            theme: 'striped',
            styles: { font: 'helvetica', fontSize: 9.5, cellPadding: 3 },
            columnStyles: {
                0: { fontStyle: 'bold', textColor: [55, 65, 81], cellWidth: 110 },
                1: { halign: 'right', fontStyle: 'bold' }
            },
            didParseCell: function(data) {
                if (data.section === 'body' && data.column.index === 1) {
                    const text = String(data.cell.raw || '');
                    if (text === '$0' || text === '+$0' || text === '-$0') data.cell.styles.textColor = [107, 114, 128];
                    else if (text.startsWith('-$')) data.cell.styles.textColor = [239, 68, 68];
                    else data.cell.styles.textColor = [16, 185, 129];
                }
            }
        });

        // ==========================================
        // 1B. CUENTAS COMITENTES & PLATAFORMAS DE AHORRO
        // ==========================================
        y = doc.lastAutoTable.finalY + 9;
        if (y > 225) {
            doc.addPage();
            y = 20;
        }
        doc.setFontSize(11.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text("1B. Cuentas Comitentes & Plataformas de Ahorro", 14, y);

        let sumPlatARS = 0;
        let sumPlatUSD = 0;
        let sumPlatEquivARS = 0;
        let sumPlatRendARS = 0;
        let sumPlatRendUSD = 0;
        const platformRendTones = [];

        const platformsBody = CUENTAS_COMITENTES.map(b => {
            let saldoARS = state.currentAccountBalancesARS[b] || 0;
            let saldoUSD = state.currentAccountBalancesUSD[b] || 0;
            let rendARS = state.brokerEarningsARS[b] || 0;
            let rendUSD = state.brokerEarningsUSD[b] || 0;

            if (b === 'Balanz' && !saldoARS && !saldoUSD) {
                saldoARS = (state.currentAccountBalancesARS['Balanz Capital'] || 0) || saldoARS;
                saldoUSD = (state.currentAccountBalancesUSD['Balanz Capital'] || 0) || saldoUSD;
                rendARS = (state.brokerEarningsARS['Balanz Capital'] || 0) || rendARS;
                rendUSD = (state.brokerEarningsUSD['Balanz Capital'] || 0) || rendUSD;
            }

            const totalEquivARS = saldoARS + (saldoUSD * TIPO_CAMBIO_PRESUPUESTO);
            sumPlatARS += saldoARS;
            sumPlatUSD += saldoUSD;
            sumPlatEquivARS += totalEquivARS;
            sumPlatRendARS += rendARS;
            sumPlatRendUSD += rendUSD;

            const sub = CUENTAS_COMITENTES_META[b]?.subtitle;
            const displayLabel = sub ? `${b} (${sub})` : b;
            const rendInfo = formatInvestmentReturnParts(rendARS, rendUSD, TIPO_CAMBIO_PRESUPUESTO);
            platformRendTones.push(rendInfo.tone);

            return [
                displayLabel,
                `${saldoARS < 0 ? '-' : ''}$${Math.round(Math.abs(saldoARS)).toLocaleString('es-AR')}`,
                formatUSD(saldoUSD),
                `${totalEquivARS < 0 ? '-' : ''}$${Math.round(Math.abs(totalEquivARS)).toLocaleString('es-AR')}`,
                rendInfo.text
            ];
        });

        const totalRendInfo = formatInvestmentReturnParts(sumPlatRendARS, sumPlatRendUSD, TIPO_CAMBIO_PRESUPUESTO);
        platformRendTones.push(totalRendInfo.tone);
        platformsBody.push([
            'Total Plataformas (sin duplicar Patrimonio)',
            `${sumPlatARS < 0 ? '-' : ''}$${Math.round(Math.abs(sumPlatARS)).toLocaleString('es-AR')}`,
            formatUSD(sumPlatUSD),
            `${sumPlatEquivARS < 0 ? '-' : ''}$${Math.round(Math.abs(sumPlatEquivARS)).toLocaleString('es-AR')}`,
            totalRendInfo.text
        ]);

        doc.autoTable({
            startY: y + 3,
            head: [['Plataforma', 'Saldo ARS', 'Saldo USD', 'Total Equiv. ARS', 'Rendimiento Mes']],
            body: platformsBody,
            theme: 'grid',
            headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', fontSize: 8.5 },
            styles: { font: 'helvetica', fontSize: 8.2, cellPadding: 2.3 },
            columnStyles: {
                0: { cellWidth: 62 },
                1: { halign: 'right' },
                2: { halign: 'right' },
                3: { halign: 'right', fontStyle: 'bold' },
                4: { halign: 'right', fontStyle: 'bold' }
            },
            didParseCell: function(data) {
                if (data.section === 'body') {
                    const isTotalRow = data.row.index === platformsBody.length - 1;
                    if (isTotalRow) {
                        data.cell.styles.fillColor = [226, 232, 240];
                        data.cell.styles.textColor = [15, 23, 42];
                        data.cell.styles.fontStyle = 'bold';
                    }
                    if (data.column.index === 4) {
                        const tone = platformRendTones[data.row.index] || 'neutral';
                        if (tone === 'neutral') data.cell.styles.textColor = [107, 114, 128];
                        else if (tone === 'negative') data.cell.styles.textColor = [239, 68, 68];
                        else data.cell.styles.textColor = [16, 185, 129];
                    }
                }
            }
        });

        y = doc.lastAutoTable.finalY + 3.5;
        doc.setFont('helvetica', 'italic');
        doc.setFontSize(7.5);
        doc.setTextColor(107, 114, 128);
        doc.text("Nota: Mercado Pago Dante comparte saldo con Liquidez Operativa y se contabiliza una sola vez en el Patrimonio Neto.", 14, y);

        const invRange = parseInt(state.selectedInvestmentHistoryRange, 10) || 6;
        const invReturns = buildMonthlyInvestmentReturnsData({
            activePeriod,
            monthsCount: invRange,
            transactions: state.globalTransData || [],
            investmentAccounts: CUENTAS_COMITENTES
        });
        if (invReturns && invReturns.labels.length > 0) {
            y += 7;
            if (y > 205) {
                doc.addPage();
                y = 20;
            }
            const pdfInvColors = {
                'Inviu': { bg: 'rgba(59, 130, 246, 0.85)', border: '#3b82f6' },
                'Balanz': { bg: 'rgba(16, 185, 129, 0.85)', border: '#10b981' },
                'Bull Market Brokers': { bg: 'rgba(245, 158, 11, 0.85)', border: '#f59e0b' },
                'Mercado Pago Dante': { bg: 'rgba(168, 85, 247, 0.85)', border: '#a855f7' }
            };
            const invFallback = [
                { bg: 'rgba(59, 130, 246, 0.85)', border: '#3b82f6' },
                { bg: 'rgba(16, 185, 129, 0.85)', border: '#10b981' },
                { bg: 'rgba(245, 158, 11, 0.85)', border: '#f59e0b' },
                { bg: 'rgba(168, 85, 247, 0.85)', border: '#a855f7' }
            ];
            const chartInvCfg = {
                type: 'bar',
                data: {
                    labels: invReturns.labels,
                    datasets: invReturns.accounts.map((acc, idx) => {
                        const pal = pdfInvColors[acc] || invFallback[idx % invFallback.length];
                        return {
                            label: acc,
                            data: invReturns.seriesByAccount[acc] || [],
                            backgroundColor: pal.bg,
                            borderColor: pal.border,
                            borderWidth: 1,
                            borderRadius: 4,
                            barPercentage: 0.72,
                            categoryPercentage: 0.75,
                            maxBarThickness: 54
                        };
                    })
                },
                options: {
                    scales: {
                        x: {
                            stacked: true,
                            ticks: { color: '#9ca3af', font: { size: 10, weight: '600' } },
                            grid: { color: '#252538' }
                        },
                        y: {
                            stacked: true,
                            ...(!invReturns.hasNegative ? { min: 0 } : {}),
                            ticks: {
                                color: '#9ca3af',
                                font: { size: 10 },
                                callback: function(val) {
                                    return '$' + Number(val).toLocaleString('es-AR');
                                }
                            },
                            grid: { color: '#252538' }
                        }
                    },
                    plugins: {
                        legend: { labels: { color: '#ffffff', font: { size: 11 } } }
                    }
                }
            };
            const imgInv = await captureOffscreenChart(chartInvCfg, 960, 340);
            if (imgInv) {
                const fmtInvKpi = (v) => (Math.abs(v) < 0.5 ? '$0' : `${v > 0 ? '+' : '-'}$${Math.round(Math.abs(v)).toLocaleString('es-AR')}`);
                const curMonthTxt = invReturns.isFutureSelectedMonth
                    ? `${invReturns.currentMonthLabel} (mes futuro)`
                    : invReturns.currentMonthLabel;
                doc.setFontSize(9.5);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(75, 85, 99);
                doc.text(`Rendimientos Mensuales por Plataforma — Últimos ${invRange}M (ARS)`, 14, y);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(7.8);
                doc.setTextColor(107, 114, 128);
                doc.text(`Rendimiento del mes en curso (${curMonthTxt}): ${fmtInvKpi(invReturns.currentMonthReturn)}  |  Rendimiento Acumulado (12M, ${invReturns.range12Label}): ${fmtInvKpi(invReturns.accumulated12M)}`, 14, y + 4);
                doc.addImage(imgInv, 'PNG', 14, y + 6.5, 182, 64);
                y += 73;
            }
        }

        // ==========================================
        // 2. DESEMPEÑO PRESUPUESTARIO POR CATEGORÍA (RAG)
        // ==========================================
        y += 8;
        if (y > 225) {
            doc.addPage();
            y = 20;
        }
        doc.setFontSize(13);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text("2. Desempeño Presupuestario por Categoría (RAG)", 14, y);

        const ragMode = state.ragViewMode || 'NATURALEZA';
        const severityRank = { 'Fuera': 0, 'Riesgo': 1, 'Target': 2 };
        const execRatio = (c) => (c.meta > 0 ? (c.gasto / c.meta) : (c.gasto > 0 ? 999 : -1));
        const pdfGroupRowIndices = new Set();
        const categoriesData = [];

        if (rawCategories.length === 0) {
            categoriesData.push(['Sin categorías presupuestadas ni consumos registrados en este período.', '-', '-', '-', '-']);
        } else if (ragMode === 'NATURALEZA') {
            ['FIJO', 'ESENCIAL', 'DISCRECIONAL'].forEach(natKey => {
                const grpItems = sortCategoriesByNature(rawCategories, natKey);
                if (grpItems.length === 0) return;

                const grpMeta = grpItems.reduce((acc, c) => acc + (parseFloat(c.meta) || 0), 0);
                const grpGasto = grpItems.reduce((acc, c) => acc + (parseFloat(c.gasto) || 0), 0);
                const grpDif = grpMeta - grpGasto;
                const grpLabel = (NATURALEZA_META[natKey]?.label || natKey).toUpperCase();

                pdfGroupRowIndices.add(categoriesData.length);
                categoriesData.push([
                    `${grpLabel} (${grpItems.length})`,
                    `$${Math.round(grpMeta).toLocaleString('es-AR')}`,
                    `$${Math.round(grpGasto).toLocaleString('es-AR')}`,
                    `${grpDif >= 0 ? '+' : '-'}$${Math.round(Math.abs(grpDif)).toLocaleString('es-AR')}`,
                    grpMeta > 0 ? `${((grpGasto / grpMeta) * 100).toFixed(0)}%` : '-'
                ]);

                grpItems.forEach(c => {
                    categoriesData.push([
                        `   ${c.nombre}`,
                        `$${Math.round(c.meta).toLocaleString('es-AR')}`,
                        `$${Math.round(c.gasto).toLocaleString('es-AR')}`,
                        `${(c.meta - c.gasto) >= 0 ? '+' : '-'}$${Math.round(Math.abs(c.meta - c.gasto)).toLocaleString('es-AR')}`,
                        c.estado
                    ]);
                });
            });
        } else {
            const sortedCats = [...rawCategories].sort((a, b) => {
                if (ragMode === 'SEMAFORO') {
                    const sD = (severityRank[a.estado] ?? 2) - (severityRank[b.estado] ?? 2);
                    if (sD !== 0) return sD;
                    const rD = execRatio(b) - execRatio(a);
                    if (Math.abs(rD) > 0.001) return rD;
                }
                return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
            });
            sortedCats.forEach(c => {
                const natShort = NATURALEZA_META[resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc)]?.shortLabel || '';
                categoriesData.push([
                    natShort ? `${c.nombre} [${natShort}]` : c.nombre,
                    `$${Math.round(c.meta).toLocaleString('es-AR')}`,
                    `$${Math.round(c.gasto).toLocaleString('es-AR')}`,
                    `${(c.meta - c.gasto) >= 0 ? '+' : '-'}$${Math.round(Math.abs(c.meta - c.gasto)).toLocaleString('es-AR')}`,
                    c.estado
                ]);
            });
        }

        doc.autoTable({
            startY: y + 4,
            head: [['Categoría', 'Presupuesto', 'Gasto Real', 'Disponible / Desvío', 'Estado']],
            body: categoriesData,
            theme: 'grid',
            headStyles: { fillColor: [59, 130, 246], textColor: 255, fontStyle: 'bold', fontSize: 9 },
            styles: { font: 'helvetica', fontSize: 8.5, cellPadding: 2.5 },
            columnStyles: {
                1: { halign: 'right' },
                2: { halign: 'right' },
                3: { halign: 'right' },
                4: { halign: 'center', fontStyle: 'bold' }
            },
            didParseCell: function(data) {
                if (data.section === 'body') {
                    if (pdfGroupRowIndices.has(data.row.index)) {
                        data.cell.styles.fillColor = [226, 232, 240];
                        data.cell.styles.textColor = [15, 23, 42];
                        data.cell.styles.fontStyle = 'bold';
                    } else if (data.column.index === 4) {
                        if (data.cell.raw === 'Target') data.cell.styles.textColor = [16, 185, 129];
                        else if (data.cell.raw === 'Riesgo') data.cell.styles.textColor = [245, 158, 11];
                        else if (data.cell.raw === 'Fuera') data.cell.styles.textColor = [239, 68, 68];
                    }
                }
            }
        });

        // ==========================================
        // 3. ANÁLISIS GRÁFICO PRESUPUESTARIO E HISTÓRICO
        // ==========================================
        const hist = state.cachedHistoricalDataForChart || [];
        doc.addPage();
        y = 20;
        doc.setFontSize(13);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text("3. Análisis Gráfico Presupuestario e Histórico", 14, y);
        y += 8;

        const pdfNatureCharts = [
            { key: 'FIJO', title: `Desempeño Compromisos Fijos (${periodo})` },
            { key: 'ESENCIAL', title: `Desempeño Variables Esenciales (${periodo})` },
            { key: 'DISCRECIONAL', title: `Desempeño Variables Discrecionales (${periodo})` }
        ];

        for (const grpCfg of pdfNatureCharts) {
            const grpItems = rawCategories
                .filter(c => resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc) === grpCfg.key)
                .sort((a, b) => {
                    const gDiff = (parseFloat(b.gasto) || 0) - (parseFloat(a.gasto) || 0);
                    if (Math.abs(gDiff) > 0.001) return gDiff;
                    const mDiff = (parseFloat(b.meta) || 0) - (parseFloat(a.meta) || 0);
                    if (Math.abs(mDiff) > 0.001) return mDiff;
                    return a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' });
                });

            if (grpItems.length === 0) {
                if (y > 265) {
                    doc.addPage();
                    y = 20;
                }
                doc.setFontSize(10);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(75, 85, 99);
                doc.text(grpCfg.title, 14, y);
                doc.setFont('helvetica', 'italic');
                doc.setFontSize(8.8);
                doc.setTextColor(107, 114, 128);
                doc.text("Sin categorías activas en este grupo", 14, y + 5.5);
                y += 13;
                continue;
            }

            if (y > 205) {
                doc.addPage();
                y = 20;
            }

            const cLabels = grpItems.map(c => c.nombre);
            const cMeta = grpItems.map(c => Math.max(0, parseFloat(c.meta) || 0));
            const cGasto = grpItems.map(c => Math.max(0, parseFloat(c.gasto) || 0));

            const chartGroupCfg = {
                type: 'bar',
                data: {
                    labels: cLabels,
                    datasets: [
                        {
                            label: 'Presupuesto Meta ($)',
                            data: cMeta,
                            backgroundColor: '#3b82f6',
                            borderRadius: 4,
                            categoryPercentage: 0.72,
                            barPercentage: 0.78,
                            maxBarThickness: 36
                        },
                        {
                            label: 'Gasto Real ($)',
                            data: cGasto,
                            backgroundColor: '#ef4444',
                            borderRadius: 4,
                            categoryPercentage: 0.72,
                            barPercentage: 0.78,
                            maxBarThickness: 36
                        }
                    ]
                },
                options: {
                    scales: {
                        x: {
                            ticks: {
                                color: '#9ca3af',
                                font: { size: 9.5, weight: '600' },
                                autoSkip: false,
                                maxRotation: 45,
                                minRotation: 0
                            },
                            grid: { color: '#252538' }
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
                            grid: { color: '#252538' }
                        }
                    },
                    plugins: {
                        legend: {
                            labels: { color: '#ffffff', font: { size: 11 } }
                        }
                    }
                }
            };

            const imgGrp = await captureOffscreenChart(chartGroupCfg, 960, 380);
            if (imgGrp) {
                doc.setFontSize(10);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(75, 85, 99);
                doc.text(grpCfg.title, 14, y);
                doc.addImage(imgGrp, 'PNG', 14, y + 3, 182, 70);
                y += 79;
            }
        }

        if (hist.length > 0) {
            if (y > 205) {
                doc.addPage();
                y = 20;
            }
            const hLabels = hist.map(h => h.mes);
            const hGasto = hist.map(h => h.gastoTotal);
            const hMeta = hist.map(h => h.metaTotal);
            const chartB = {
                type: 'line',
                data: {
                    labels: hLabels,
                    datasets: [
                        { label: 'Gasto Total ($)', data: hGasto, borderColor: '#ef4444', backgroundColor: 'rgba(239, 68, 68, 0.12)', fill: true, tension: 0.25, pointRadius: 4, pointBackgroundColor: '#ef4444' },
                        { label: 'Presupuesto Total ($)', data: hMeta, borderColor: '#3b82f6', backgroundColor: 'rgba(59, 130, 246, 0.08)', fill: true, tension: 0.25, pointRadius: 4, pointBackgroundColor: '#3b82f6' }
                    ]
                },
                options: {
                    scales: {
                        x: { ticks: { color: '#9ca3af', font: { size: 10 } }, grid: { color: '#252538' } },
                        y: {
                            min: 0,
                            ticks: {
                                color: '#9ca3af',
                                font: { size: 10 },
                                callback: function(val) {
                                    return '$' + Number(val).toLocaleString('es-AR');
                                }
                            },
                            grid: { color: '#252538' }
                        }
                    },
                    plugins: { legend: { labels: { color: '#ffffff', font: { size: 11 } } } }
                }
            };
            const imgB = await captureOffscreenChart(chartB, 960, 360);
            if (imgB) {
                doc.setFontSize(10);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(75, 85, 99);
                doc.text("Tendencia Histórica Multimensual Consolidada", 14, y);
                doc.addImage(imgB, 'PNG', 14, y + 3, 182, 68);
                y += 78;
            }
        }

        const dailyFlow = buildDailyBudgetFlowData(activePeriod, state.globalTransData || [], state.globalBudgetData || []);
        if (dailyFlow && dailyFlow.labels.length > 0) {
            if (y > 205) {
                doc.addPage();
                y = 20;
            }
            const chartDailyCfg = {
                type: 'line',
                data: {
                    labels: dailyFlow.labels,
                    datasets: [
                        {
                            label: 'Presupuesto Remanente ($)',
                            data: dailyFlow.remainingBudget,
                            borderColor: '#3b82f6',
                            backgroundColor: 'rgba(59, 130, 246, 0.10)',
                            fill: true,
                            tension: 0.35,
                            borderWidth: 2.2,
                            pointRadius: 3,
                            pointBackgroundColor: '#3b82f6'
                        },
                        {
                            label: 'Gasto Diario ($)',
                            data: dailyFlow.dailySpend,
                            borderColor: '#ef4444',
                            backgroundColor: 'rgba(239, 68, 68, 0.15)',
                            fill: true,
                            tension: 0.35,
                            borderWidth: 2.2,
                            pointRadius: 3.5,
                            pointBackgroundColor: '#ef4444'
                        },
                        {
                            label: 'Ritmo Ideal Teórico ($)',
                            data: dailyFlow.idealPace,
                            borderColor: '#10b981',
                            backgroundColor: 'transparent',
                            fill: false,
                            tension: 0,
                            borderWidth: 1.8,
                            borderDash: [6, 6],
                            pointRadius: 0
                        }
                    ]
                },
                options: {
                    scales: {
                        x: {
                            ticks: { color: '#9ca3af', font: { size: 9, weight: '600' }, autoSkip: false, maxRotation: 0 },
                            grid: { color: '#252538' }
                        },
                        y: {
                            suggestedMin: 0,
                            ticks: {
                                color: '#9ca3af',
                                font: { size: 10 },
                                callback: function(val) {
                                    return '$' + Number(val).toLocaleString('es-AR');
                                }
                            },
                            grid: { color: '#252538' }
                        }
                    },
                    plugins: {
                        legend: { labels: { color: '#ffffff', font: { size: 11 } } }
                    }
                }
            };
            const imgDaily = await captureOffscreenChart(chartDailyCfg, 960, 360);
            if (imgDaily) {
                doc.setFontSize(10);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(75, 85, 99);
                doc.text(`Flujo de Gasto Diario y Consumo de Presupuesto (${periodo})`, 14, y);
                doc.addImage(imgDaily, 'PNG', 14, y + 3, 182, 68);
                y += 78;
            }
        }

        // ==========================================
        // 4. RESUMEN EJECUTIVO GLOBAL Y DESVÍOS
        // ==========================================
        if (y > 215) {
            doc.addPage();
            y = 20;
        }
        doc.setFontSize(13);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text("4. Resumen Ejecutivo Global y Desvíos", 14, y);
        y += 8;

        const inTarget = rawCategories.filter(c => c.estado === 'Target').length;
        const catFuera = rawCategories.filter(c => c.estado === 'Fuera');
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'normal');
        doc.setTextColor(31, 41, 55);

        const desvioPct = metaMes > 0 ? (((gastosRealesTotales - metaMes) / metaMes) * 100) : 0;
        const txtDesvio = desvioPct <= 0
            ? `SUPERÁVIT (${Math.abs(desvioPct).toFixed(1)}% bajo presupuesto)`
            : `DÉFICIT (+${desvioPct.toFixed(1)}% sobre presupuesto)`;

        const sumByNat = { FIJO: 0, ESENCIAL: 0, DISCRECIONAL: 0 };
        rawCategories.forEach(c => {
            const nk = resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc);
            sumByNat[nk] = (sumByNat[nk] || 0) + (parseFloat(c.gasto) || 0);
        });
        const totalNatGasto = sumByNat.FIJO + sumByNat.ESENCIAL + sumByNat.DISCRECIONAL;
        const pctFijo = totalNatGasto > 0 ? ((sumByNat.FIJO / totalNatGasto) * 100).toFixed(1) : '0.0';
        const pctEsencial = totalNatGasto > 0 ? ((sumByNat.ESENCIAL / totalNatGasto) * 100).toFixed(1) : '0.0';
        const pctDisc = totalNatGasto > 0 ? ((sumByNat.DISCRECIONAL / totalNatGasto) * 100).toFixed(1) : '0.0';

        doc.text(`Exactitud del Presupuesto: Meta $${Math.round(metaMes).toLocaleString('es-AR')} vs Gasto Real $${Math.round(gastosRealesTotales).toLocaleString('es-AR')}`, 14, y);
        doc.text(`Desvío Global: ${txtDesvio}`, 14, y + 5.5);
        doc.text(`Métrica de Eficiencia: Mantuviste ${inTarget} de ${rawCategories.length} categorías en Target seguro.`, 14, y + 11);
        doc.text(`Rigidez Presupuestaria: ${pctFijo}% Fijos ($${Math.round(sumByNat.FIJO).toLocaleString('es-AR')}) | ${pctEsencial}% Esenciales ($${Math.round(sumByNat.ESENCIAL).toLocaleString('es-AR')}) | ${pctDisc}% Discrecionales ($${Math.round(sumByNat.DISCRECIONAL).toLocaleString('es-AR')})`, 14, y + 16.5);
        y += 25.5;

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(10);
        doc.setTextColor(30, 41, 59);
        doc.text(`Detalle de Excesos en Categorías "Fuera" por Naturaleza del Gasto:`, 14, y);
        y += 6;

        const txsMesComputables = (state.globalTransData || []).filter(t =>
            t.fecha && t.fecha.startsWith(activePeriod) && isComputableBudgetExpense(t)
        );

        const natureAccentMap = {
            FIJO: [59, 130, 246],
            ESENCIAL: [16, 185, 129],
            DISCRECIONAL: [168, 85, 247]
        };

        ['FIJO', 'ESENCIAL', 'DISCRECIONAL'].forEach(natKey => {
            const grpLabel = NATURALEZA_META[natKey]?.label || natKey;
            const accentRgb = natureAccentMap[natKey] || [59, 130, 246];

            const catsFueraGrupo = sortExcessCategoriesByAmount(
                catFuera.filter(c => resolveCategoryNature(c.nombre, c.naturaleza, c.fechaVenc) === natKey)
            );

            if (y > 258) {
                doc.addPage();
                y = 20;
            }

            doc.setFillColor(241, 245, 249);
            doc.rect(14, y - 3.8, 182, 6.2, 'F');
            doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
            doc.rect(14, y - 3.8, 1.8, 6.2, 'F');

            doc.setFont('helvetica', 'bold');
            doc.setFontSize(9.2);
            doc.setTextColor(15, 23, 42);
            const grpSuffix = catsFueraGrupo.length > 0
                ? ` (${catsFueraGrupo.length} ${catsFueraGrupo.length === 1 ? 'categoría' : 'categorías'})`
                : '';
            doc.text(`${grpLabel}${grpSuffix}`, 18, y + 0.5);
            y += 6.5;

            if (catsFueraGrupo.length === 0) {
                doc.setFont('helvetica', 'italic');
                doc.setFontSize(8.6);
                doc.setTextColor(107, 114, 128);
                doc.text("Sin categorías en estado Fuera", 18, y);
                y += 6.5;
            } else {
                catsFueraGrupo.forEach(cf => {
                    const exceso = cf.gasto - cf.meta;
                    const pctExcStr = cf.meta > 0
                        ? `+${(((cf.gasto - cf.meta) / cf.meta) * 100).toFixed(1)}%`
                        : 'Sin meta';

                    const catTxs = txsMesComputables
                        .filter(t => t.categoria === cf.nombre)
                        .sort((a, b) => (a.fecha || '').localeCompare(b.fecha || ''));

                    const txRows = catTxs.map(t => {
                        const rawMonto = parseFloat(t.monto) || 0;
                        const equivARS = convertTransactionToARS(t);
                        const parts = (t.fecha || '').split('-');
                        const fechaFmt = (parts.length === 3) ? `${parts[2]}/${parts[1]}/${parts[0]}` : (t.fecha || '-');
                        const conceptoFmt = (t.descripcion || '').trim() || 'Sin detalle';
                        const signStr = equivARS < 0 ? '-' : '';
                        const usdNote = (t.moneda === 'USD')
                            ? ` (${rawMonto < 0 ? '-' : ''}u$d ${Math.abs(rawMonto).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`
                            : '';
                        const montoFmt = `${signStr}$${Math.round(Math.abs(equivARS)).toLocaleString('es-AR')}${usdNote}`;
                        return [fechaFmt, conceptoFmt, montoFmt];
                    });

                    if (txRows.length === 0) {
                        txRows.push(['-', 'Sin movimientos individuales detallados en el período', `$${Math.round(cf.gasto).toLocaleString('es-AR')}`]);
                    }

                    if (y > 246) {
                        doc.addPage();
                        y = 20;
                    }

                    doc.autoTable({
                        startY: y,
                        head: [
                            [
                                {
                                    content: `${cf.nombre}  |  Presupuesto: $${Math.round(cf.meta).toLocaleString('es-AR')}  |  Gasto Real: $${Math.round(cf.gasto).toLocaleString('es-AR')}  |  Exceso: +$${Math.round(exceso).toLocaleString('es-AR')} (${pctExcStr})`,
                                    colSpan: 3,
                                    styles: {
                                        fillColor: [254, 226, 226],
                                        textColor: [153, 27, 27],
                                        fontStyle: 'bold',
                                        fontSize: 8.3,
                                        halign: 'left'
                                    }
                                }
                            ],
                            [
                                { content: 'Fecha', styles: { cellWidth: 25 } },
                                { content: 'Concepto' },
                                { content: 'Monto', styles: { halign: 'right', cellWidth: 44 } }
                            ]
                        ],
                        body: txRows,
                        theme: 'grid',
                        headStyles: {
                            fillColor: [248, 250, 252],
                            textColor: [51, 65, 85],
                            fontStyle: 'bold',
                            fontSize: 7.8,
                            cellPadding: 1.8
                        },
                        styles: {
                            font: 'helvetica',
                            fontSize: 8,
                            cellPadding: 1.8,
                            textColor: [31, 41, 55]
                        },
                        columnStyles: {
                            0: { cellWidth: 25 },
                            2: { halign: 'right', fontStyle: 'bold', cellWidth: 44 }
                        },
                        didParseCell: function(data) {
                            if (data.section === 'body' && data.column.index === 2) {
                                const txt = String(data.cell.raw || '');
                                if (txt.startsWith('-$')) {
                                    data.cell.styles.textColor = [16, 185, 129];
                                }
                            }
                        }
                    });

                    y = doc.lastAutoTable.finalY + 4;
                });
            }
        });

        y += 3;
        if (y > 250) {
            doc.addPage();
            y = 20;
        }
        doc.setFontSize(9.5);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text(`Reconciliación y Ajustes Técnicos de Saldos:`, 14, y);
        y += 5.5;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.8);
        doc.setTextColor(55, 65, 81);

        const ajustes = (state.globalTransData || []).filter(t =>
            t.fecha && t.fecha.startsWith(activePeriod) &&
            t.categoria === 'Ajuste Técnico Saldos'
        );
        if (ajustes.length === 0) {
            doc.text("Sin ajustes técnicos ni descuadres de caja registrados en el período.", 14, y);
            y += 7;
        } else {
            const accAjustes = {};
            ajustes.forEach(a => {
                const cta = a.cuenta || 'Cuenta';
                if (!accAjustes[cta]) accAjustes[cta] = { neto: 0, desc: [] };
                const montoARS = convertTransactionToARS(a);
                accAjustes[cta].neto += (a.tipo === 'ingreso' ? montoARS : -montoARS);
                accAjustes[cta].desc.push(`"${a.descripcion || 'Ajuste'}"`);
            });

            Object.keys(accAjustes).forEach(cta => {
                const inf = accAjustes[cta];
                const tipo = inf.neto >= 0 ? 'Sobrante neto' : 'Faltante neto';
                const sLine = `• ${cta}: ${inf.neto >= 0 ? '+' : '-'}$${Math.round(Math.abs(inf.neto)).toLocaleString('es-AR')} (${tipo}) | Motivos: ${inf.desc.join(', ')}`;
                const splitS = doc.splitTextToSize(sLine, 180);
                if (y + (splitS.length * 4.5) > 275) {
                    doc.addPage();
                    y = 20;
                }
                doc.text(splitS, 14, y);
                y += (splitS.length * 4.5) + 2;
            });
        }

        // ==========================================
        // 5. DICTAMEN DE AUDITORÍA PRE-FLIGHT
        // ==========================================
        if (auditResult) {
            y += 4;
            if (y > 225) {
                doc.addPage();
                y = 20;
            }
            doc.setFontSize(13);
            doc.setFont('helvetica', 'bold');
            doc.setTextColor(30, 41, 59);
            doc.text("5. Dictamen de Auditoría Pre-Flight", 14, y);

            const vencimientosList = auditResult.vencimientosImpagos || [];
            const vencimientosText = vencimientosList.length === 0
                ? "Todos los vencimientos al día"
                : `${vencimientosList.length} pendientes (${vencimientosList.join(', ')})`;

            const reconSum = auditResult.reconciliationSummary;
            const reconAuditText = (reconSum && reconSum.opReconciledCount > 0)
                ? `${reconSum.precisionPct.toFixed(2)}% precisión (${reconSum.precisionLabel}) | Desvío abs: $${Math.round(reconSum.totalAbsDiffOperativeARS).toLocaleString('es-AR')} (${reconSum.scoreDelta >= 0 ? '+' : ''}${reconSum.scoreDelta} pts)`
                : "Sin saldos reales relevados en Ajustes técnicos";

            const auditData = [
                ["Score de Integridad", `${auditResult.score} / 100 (${auditResult.ratingText})`],
                ["Partida Doble en Transferencias", auditResult.transferenciasHuerfanas.length === 0 ? "Cuadrada (Sin desfasajes)" : `${auditResult.transferenciasHuerfanas.length} huérfanas`],
                ["Cajas Operativas en Rojo", auditResult.cuentasEnRojo.length === 0 ? "Todas en saldo positivo" : auditResult.cuentasEnRojo.join(', ')],
                ["Deudas en Tarjetas de Crédito", auditResult.tarjetasConDeuda.length === 0 ? "Sin saldo exigible pendiente" : auditResult.tarjetasConDeuda.join(', ')],
                ["Consumos Duplicados", auditResult.posiblesDuplicados.length === 0 ? "Sin duplicados detectados" : `${auditResult.posiblesDuplicados.length} alertas`],
                ["Compromisos y Vencimientos", vencimientosText],
                ["Conciliación Real vs. Sistema", reconAuditText]
            ];

            doc.autoTable({
                startY: y + 4,
                body: auditData,
                theme: 'plain',
                styles: { font: 'helvetica', fontSize: 9, cellPadding: 2.5 },
                columnStyles: {
                    0: { fontStyle: 'bold', textColor: [75, 85, 99], cellWidth: 80 },
                    1: { textColor: [31, 41, 55] }
                }
            });

            // ==========================================
            // 6. CONCILIACIÓN DE SALDOS DE CIERRE (REAL VS. SMARTFINANCE)
            // ==========================================
            if (reconSum && reconSum.hasData) {
                y = (doc.lastAutoTable ? doc.lastAutoTable.finalY : y + 50) + 10;
                if (y > 220) {
                    doc.addPage();
                    y = 20;
                }
                doc.setFontSize(13);
                doc.setFont('helvetica', 'bold');
                doc.setTextColor(30, 41, 59);
                doc.text("6. Conciliación de Saldos de Cierre (Real vs. SmartFinance)", 14, y);
                y += 5;

                const fmtCur = (val, cur) => {
                    const num = Number(val || 0);
                    if (cur === 'USD') return formatUSD(num);
                    return `${num < 0 ? '-' : ''}$${Math.abs(num).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
                };

                const opChecked = (reconSum.operationalRows || []).filter(r => r.hasReal);
                if (opChecked.length > 0) {
                    const opBody = opChecked.map(r => [
                        `${r.account} (${r.currency})`,
                        fmtCur(r.sfBalance, r.currency),
                        fmtCur(r.realBalance, r.currency),
                        `${r.diff > 0 ? '+' : ''}${fmtCur(r.diff, r.currency)}`,
                        r.status,
                        r.cierreStatus || '-'
                    ]);

                    doc.autoTable({
                        startY: y,
                        head: [['Cuenta Operativa', 'SmartFinance (Pre-Ajuste)', 'Saldo Real', 'Diferencia', 'Estado', 'Cierre']],
                        body: opBody,
                        theme: 'grid',
                        headStyles: { fillColor: [30, 41, 59], textColor: 255, fontSize: 8 },
                        styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.3 },
                        columnStyles: {
                            1: { halign: 'right' },
                            2: { halign: 'right' },
                            3: { halign: 'right', fontStyle: 'bold' },
                            4: { halign: 'center' },
                            5: { halign: 'center' }
                        }
                    });
                    y = doc.lastAutoTable.finalY + 8;
                }

                const invChecked = (reconSum.investmentRows || []).filter(r => r.hasReal);
                if (invChecked.length > 0) {
                    if (y > 235) {
                        doc.addPage();
                        y = 20;
                    }
                    const invBody = invChecked.map(r => {
                        const invSub = CUENTAS_COMITENTES_META[r.account]?.subtitle;
                        const invLabel = invSub ? `${r.account} - ${invSub} (${r.currency})` : `${r.account} (${r.currency})`;
                        return [
                        invLabel,
                        fmtCur(r.sfBalance, r.currency),
                        fmtCur(r.realBalance, r.currency),
                        `${r.diff > 0 ? '+' : ''}${fmtCur(r.diff, r.currency)}`,
                        r.status,
                        r.cierreStatus || '-'
                    ];
                    });

                    doc.autoTable({
                        startY: y,
                        head: [['Inversión / Comitente', 'SmartFinance (Pre-Ajuste)', 'Saldo Real', 'Rendimiento Mes', 'Resultado', 'Cierre']],
                        body: invBody,
                        theme: 'grid',
                        headStyles: { fillColor: [16, 185, 129], textColor: 255, fontSize: 8 },
                        styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.3 },
                        columnStyles: {
                            1: { halign: 'right' },
                            2: { halign: 'right' },
                            3: { halign: 'right', fontStyle: 'bold' },
                            4: { halign: 'center' },
                            5: { halign: 'center' }
                        }
                    });
                }
            }
        }

        // ==========================================
        // PIE DE PÁGINA INSTITUCIONAL
        // ==========================================
        const pageCount = doc.internal.getNumberOfPages();
        for (let i = 1; i <= pageCount; i++) {
            doc.setPage(i);
            doc.setFontSize(7.5);
            doc.setTextColor(120, 120, 130);
            doc.text(
                `Cotización referencial Dólar MEP aplicada: $${Number(TIPO_CAMBIO_PRESUPUESTO).toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} | Página ${i} de ${pageCount}`,
                14,
                290
            );
        }

        doc.save(`SmartFinance_Reporte_${periodo.replace(/\s+/g, '_')}.pdf`);
    } catch (err) {
        console.error("Error al generar el reporte PDF:", err);
        if (window.UI && typeof window.UI.showAppAlert === 'function') {
            window.UI.showAppAlert("Error al Generar Reporte", `No se pudo completar la exportación del PDF: ${err.message || "Error interno"}`);
        }
    }
}
