/**
         * Payroll App Core Engine
         * Handles routing, state, and UI rendering
         */

// --- State Management ---
window.addEventListener('error', function (e) {
    const contentArea = document.getElementById('content-area');
    if (contentArea) {
        contentArea.innerHTML = `<div style="padding: 20px; color: #ef4444; background: #fff; border: 1px solid #ef4444; border-radius: 8px; margin: 20px;">
                    <h3>Error Interno</h3>
                    <p>${e.message}</p>
                    <small>Línea: ${e.lineno}</small>
                </div>`;
    } else {
        alert("Error: " + e.message);
    }
});

const state = {
    currentSection: 'dashboard',
    departments: JSON.parse(localStorage.getItem('payroll_departments') || '[]'),
    operations: JSON.parse(localStorage.getItem('payroll_operations') || '[]'),
    activities: JSON.parse(localStorage.getItem('payroll_activities') || '[]'),
    employees: JSON.parse(localStorage.getItem('payroll_employees') || '[]'),
    periods: JSON.parse(localStorage.getItem('payroll_periods') || '[]'),
    banks: JSON.parse(localStorage.getItem('payroll_banks') || '[]'),
    activePayrolls: (() => {
        const stored = localStorage.getItem('payroll_active');
        if (!stored || stored === 'null') return [];
        try {
            const parsed = JSON.parse(stored);
            return Array.isArray(parsed) ? parsed : [parsed];
        } catch { return []; }
    })(),
    overtime: JSON.parse(localStorage.getItem('payroll_overtime') || '[]'),
    discounts: JSON.parse(localStorage.getItem('payroll_discounts') || '[]'),
    incentives: JSON.parse(localStorage.getItem('payroll_incentives') || '[]'),
    christmasSalary: JSON.parse(localStorage.getItem('payroll_christmas') || '[]'),
    payrollHistory: JSON.parse(localStorage.getItem('payroll_history') || '[]'),
    vacations: JSON.parse(localStorage.getItem('payroll_vacations') || '[]'),
    globalSearchQuery: '',
    settings: JSON.parse(localStorage.getItem('payroll_settings') || JSON.stringify({
        tss_rate: 0.05,
        payrollAccounts: {},
        isrThresholds: {
            exempt: 416220.00,
            mid: 624329.00,
            high: 867123.00,
            base1: 31216.00,
            base2: 79776.00
        }
    }))
};

window.globalState = state; // Allow firebase-backend to write directly to it
window.state = state; // Backup explicit reference

// --- Migration: Asignar 'Bisemanal' a empleados existentes ---
let employeesMigrated = false;
state.employees.forEach(emp => {
    if (!emp.payrollFrequency) {
        emp.payrollFrequency = 'Bisemanal';
        employeesMigrated = true;
    }
});
if (employeesMigrated) {
    localStorage.setItem('payroll_employees', JSON.stringify(state.employees));
}


// --- Universal Utilities ---
const removeAccents = (str) => (str || '').normalize("NFD").replace(/[\u0300-\u036f]/g, "");
window.removeAccents = removeAccents;

window.setPrintOrientation = (orientation) => {
    window.currentPrintOrientation = orientation;
    let style = document.getElementById('print-orientation-style');
    if (!style) {
        style = document.createElement('style');
        style.id = 'print-orientation-style';
        document.head.appendChild(style);
    }
    style.innerHTML = `@media print { @page { size: ${orientation === 'landscape' ? 'landscape' : 'portrait'}; } }`;
};
if (!window.currentPrintOrientation) window.setPrintOrientation('portrait');
const normalizeName = (name) => {
    return (name || '').normalize("NFD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, '')
        .trim();
};
window.normalizeName = normalizeName;

// --- Access Control Utilities ---
window.hasDepartmentAccess = (deptName) => {
    if (!window.globalState || !window.globalState.currentUser) return true;
    const user = window.globalState.currentUser;
    if (user.role === 'admin') return true;
    if (!user.allowedDepartments || user.allowedDepartments.length === 0) return true; // Default to all if nothing selected
    if (!deptName) return false;
    const normalizedDept = deptName.trim().toLowerCase();
    return user.allowedDepartments.some(d => d && d.trim().toLowerCase() === normalizedDept);
};

window.getVisibleEmployees = (targetPeriodType = null) => {
    let emps = state.employees.filter(emp => window.hasDepartmentAccess(emp.department));

    if (targetPeriodType) {
        const target = targetPeriodType.trim().toLowerCase();
        emps = emps.filter(emp => {
            const freq = (emp.payrollFrequency || '').trim().toLowerCase();
            if (target === 'bisemanal') {
                return freq === 'bisemanal' || freq === '';
            }
            return freq === target;
        });
    }

    if (state.globalSearchQuery && state.globalSearchQuery.trim() !== '') {
        const q = state.globalSearchQuery.toLowerCase().trim();
        emps = emps.filter(emp => {
            const fullName = `${emp.firstName} ${emp.lastName}`.toLowerCase();
            const idNumber = (emp.idNumber || '').toLowerCase();
            const regNumber = (emp.regNumber || '').toString();
            return fullName.includes(q) || idNumber.includes(q) || regNumber.includes(q);
        });
    }

    return emps;
};

// --- Migration & Utilities ---
window.assignSequentialNumbers = () => {
    const modules = [
        { key: 'departments', numKey: 'deptNumber' },
        { key: 'operations', numKey: 'opNumber' },
        { key: 'activities', numKey: 'actNumber' },
        { key: 'employees', numKey: 'regNumber' },
        { key: 'discounts', numKey: 'loanNumber' },
        { key: 'overtime', numKey: 'otNumber' },
        { key: 'incentives', numKey: 'incNumber' },
        { key: 'payrollHistory', numKey: 'payrollNumber' }
    ];

    modules.forEach(m => {
        if (!state[m.key]) return;
        let max = 0;
        let seenNums = new Set();
        state[m.key].forEach(item => {
            const num = parseInt(item[m.numKey]);
            if (!isNaN(num) && num > max) max = num;
            if (!isNaN(num)) seenNums.add(num);
        });

        state[m.key].forEach(item => {
            if (!item[m.numKey] || seenNums.has(item[m.numKey])) {
                max++;
                item[m.numKey] = max;
            }
            seenNums.add(item[m.numKey]);
            if (!item.createdBy) {
                item.createdBy = m.key === 'payrollHistory' ? 'Sistema (Cierre)' : 'Sistema';
            }
        });
    });

    // Migrate employees to have a default payment method
    if (state.employees) {
        state.employees.forEach(emp => {
            if (!emp.paymentMethod) {
                emp.paymentMethod = 'cash'; // Default to cash
            }
        });
    }

    // Handle nested daily logs in active payrolls
    if (state.activePayrolls) {
        state.activePayrolls.forEach(payroll => {
            if (payroll && payroll.dailyLogs) {
                let maxLog = 0;
                payroll.dailyLogs.forEach(log => {
                    const num = parseInt(log.logNumber);
                    if (!isNaN(num) && num > maxLog) maxLog = num;
                });
                payroll.dailyLogs.forEach(log => {
                    if (!log.logNumber) {
                        maxLog++;
                        log.logNumber = maxLog;
                    }
                    if (!log.createdBy) log.createdBy = 'Sistema';
                    if (!log.id) log.id = Date.now().toString(36) + Math.random().toString(36).substring(2);
                });
            }
        });
    }
};

// Initial run
window.assignSequentialNumbers();

window.getBestActivePayroll = () => {
    if (!state.activePayrolls || state.activePayrolls.length === 0) return null;
    // Prefer the one with most logs to avoid defaulting to empty ghosts
    const sorted = [...state.activePayrolls].sort((a, b) => (b.dailyLogs?.length || 0) - (a.dailyLogs?.length || 0));
    return sorted[0];
};

window.cleanupGhostPayrolls = () => {
    if (!confirm("Esto eliminará las nóminas abiertas que no tengan ningún registro (nóminas vacías). ¿Deseas continuar?")) return;
    const initialCount = state.activePayrolls.length;
    state.activePayrolls = state.activePayrolls.filter(p => p.dailyLogs && p.dailyLogs.length > 0);
    const finalCount = state.activePayrolls.length;
    saveState();
    renderSection(state.currentSection);
    alert(`Se eliminaron ${initialCount - finalCount} nóminas vacías.`);
};

window.forceMasterReload = () => {
    if (!confirm("⚠️ ATENCIÓN: Esto borrará la memoria de este navegador y descargará TODO de nuevo desde el servidor. Use esto solo si ve datos fantasmas que no se borran.\n\n¿Desea continuar?")) return;
    localStorage.clear();
    location.reload();
};

window.syncToLocalStorage = () => {
    localStorage.setItem('payroll_departments', JSON.stringify(state.departments || []));
    localStorage.setItem('payroll_operations', JSON.stringify(state.operations || []));
    localStorage.setItem('payroll_activities', JSON.stringify(state.activities || []));
    localStorage.setItem('payroll_employees', JSON.stringify(state.employees || []));
    localStorage.setItem('payroll_periods', JSON.stringify(state.periods || []));
    localStorage.setItem('payroll_active', JSON.stringify(state.activePayrolls || []));
    localStorage.setItem('payroll_discounts', JSON.stringify(state.discounts || []));
    localStorage.setItem('payroll_incentives', JSON.stringify(state.incentives || []));
    localStorage.setItem('payroll_overtime', JSON.stringify(state.overtime || []));
    localStorage.setItem('payroll_christmas', JSON.stringify(state.christmasSalary || []));
    localStorage.setItem('payroll_history', JSON.stringify(state.payrollHistory || []));
    localStorage.setItem('payroll_vacations', JSON.stringify(state.vacations || []));
    localStorage.setItem('payroll_settings', JSON.stringify(state.settings || {}));
};

const saveState = () => {
    // Local Storage Persistence (Always execute for safety and offline support)
    window.syncToLocalStorage();

    // Prevent attempting to save state before Firebase has loaded the actual production data
    if (window.isFirebaseStateLoaded === false) {
        console.warn("Carga inicial de la nube en proceso. Guardado prevenido para no borrar datos en Firebase, aunque se guardaron localmente.");
        return;
    }

    if (window.saveStateToFirebase) {
        window.saveStateToFirebase();
    } else {
        console.log("Saving state locally (pending firebase link)");
    }
};

const calculateLegislativeDays = (start, end) => {
    let current = new Date(start.getTime());
    let total = 0;
    // Ensure we are comparing dates only, reset time to 00:00:00
    current.setHours(0, 0, 0, 0);
    const endDate = new Date(end.getTime());
    endDate.setHours(0, 0, 0, 0);

    while (current <= endDate) {
        const day = current.getDay(); // 0: Sun, 1: Mon, ..., 6: Sat
        if (day >= 1 && day <= 5) {
            total += 1; // Mon-Fri
        } else if (day === 6) {
            total += 0.5; // Sat
        }
        // Sunday (0) is implicit 0
        current.setDate(current.getDate() + 1);
    }
    return total;
};

const getPayrollBounds = (payrollId) => {
    if (!state.activePayrolls || state.activePayrolls.length === 0) return null;
    let payroll = state.activePayrolls[0];
    if (payrollId) {
        const found = state.activePayrolls.find(p => p.id === payrollId || p.id == payrollId);
        if (found) payroll = found;
    }

    if (!payroll) return null;
    const startStr = payroll.startDate;
    const pType = (payroll.periodType || '').toLowerCase();
    const period = state.periods.find(p => p.name.toLowerCase() === pType || pType.includes(p.name.toLowerCase()));

    if (!period) {
        // Infer end date if period object is missing
        let inferredEnd = new Date(startStr + 'T00:00:00');
        if (pType.includes('bisemanal')) inferredEnd.setDate(inferredEnd.getDate() + 13);
        else if (pType.includes('quincenal')) inferredEnd.setDate(inferredEnd.getDate() + 14);
        else if (pType.includes('semanal')) inferredEnd.setDate(inferredEnd.getDate() + 6);
        else if (pType.includes('mensual')) {
            inferredEnd.setMonth(inferredEnd.getMonth() + 1);
            inferredEnd.setDate(0);
        } else {
            return { min: startStr, max: '' };
        }
        return { min: startStr, max: inferredEnd.toISOString().split('T')[0] };
    }

    const start = new Date(startStr + 'T00:00:00');
    let end = new Date(start);

    switch (period.frequency) {
        case 'Semanal': end.setDate(start.getDate() + 6); break;
        case 'Bisemanal': end.setDate(start.getDate() + 13); break;
        case 'Quincenal': end.setDate(start.getDate() + 14); break;
        case 'Mensual':
            end.setMonth(start.getMonth() + 1);
            end.setDate(0);
            break;
    }

    return {
        min: startStr,
        max: end.toISOString().split('T')[0]
    };
};

const calculateMonthlyISR = (monthlyTaxableIncome) => {
    const annualIncome = monthlyTaxableIncome * 12;
    const t = state.settings.isrThresholds;
    let annualISR = 0;

    if (annualIncome <= t.exempt) {
        annualISR = 0;
    } else if (annualIncome <= t.mid) {
        annualISR = (annualIncome - (t.exempt + 0.01)) * 0.15;
    } else if (annualIncome <= t.high) {
        annualISR = t.base1 + (annualIncome - (t.mid + 0.01)) * 0.20;
    } else {
        annualISR = t.base2 + (annualIncome - (t.high + 0.01)) * 0.25;
    }

    return annualISR / 12;
};

// --- Router ---
const initRouter = () => {
    const navItems = document.querySelectorAll('.nav-item');
    navItems.forEach(item => {
        item.addEventListener('click', () => {
            const section = item.getAttribute('data-section');
            if (section) {
                switchSection(section);
            }
        });
    });
};

window.switchSection = (sectionId) => {
    if (window._isClosingPayroll) {
        console.warn('[CLOSING] Navegación bloqueada mientras se completa el cierre de nómina.');
        return;
    }
    state.currentSection = sectionId;

    // Auto-clear search on critical views to avoid confusion
    if (state.globalSearchQuery && (sectionId === 'reports' || sectionId === 'dashboard' || sectionId === 'payroll-entry' || sectionId === 'closing')) {
        state.globalSearchQuery = '';
        const searchInput = document.getElementById('global-search');
        if (searchInput) searchInput.value = '';
    }

    // Update Sidebar
    document.querySelectorAll('.nav-item').forEach(item => {
        item.classList.toggle('active', item.getAttribute('data-section') === sectionId);
    });

    window.renderSection(sectionId);
};

// --- Rendering Logic ---
window.renderSection = (sectionId) => {
    const contentArea = document.getElementById('content-area');
    contentArea.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';

    // Small delay for smooth transition feel
    setTimeout(() => {
        contentArea.classList.remove('content-fade');
        void contentArea.offsetWidth; // Trigger reflow
        contentArea.classList.add('content-fade');

        switch (sectionId) {
            case 'dashboard': renderDashboard(contentArea); break;
            case 'users': renderUsers(contentArea); break;
            case 'departments': renderDepartments(contentArea); break;
            case 'operations': renderOperations(contentArea); break;
            case 'activities': renderActivities(contentArea); break;
            case 'employees': renderEmployees(contentArea); break;
            case 'banks': renderBanks(contentArea); break;
            case 'tss': renderTSS(contentArea); break;
            case 'periods': renderPeriods(contentArea); break;
            case 'discounts': renderDiscounts(contentArea); break;
            case 'discounts-report': renderDiscountsReport(contentArea); break;
            case 'overtime': renderOvertime(contentArea); break;
            case 'incentives': renderIncentives(contentArea); break;
            case 'christmas-salary': renderChristmasSalary(contentArea); break;
            case 'payroll-runs': renderPayrollRuns(contentArea); break;
            case 'daily-registration': renderDailyRegistration(contentArea); break;
            case 'closing': renderClosing(contentArea); break;
            case 'reports': renderReports(contentArea); break;
            case 'tss-report': renderTSSReport(contentArea); break;
            case 'payroll-comparison': renderPayrollComparison(contentArea); break;
            case 'employee-record': renderEmployeeRecord(contentArea); break;
            case 'payroll-entry': renderPayrollEntry(contentArea); break;
            case 'benefits': renderBenefits(contentArea); break;
            case 'vacations': renderVacations(contentArea); break;
            case 'isr': renderISR(contentArea); break;
            case 'cash-breakdown': renderCashBreakdownReport(contentArea); break;
            default:
                contentArea.innerHTML = `<h2>Módulo ${sectionId} en construcción</h2>`;
        }
    }, 150);
};

// --- Data Migration (Export / Import) ---
window.exportLocalData = () => {
    const dump = {
        departments: state.departments,
        operations: state.operations,
        activities: state.activities,
        employees: state.employees,
        periods: state.periods,
        banks: state.banks,
        activePayrolls: state.activePayrolls,
        discounts: state.discounts,
        incentives: state.incentives,
        overtime: state.overtime,
        christmasSalary: state.christmasSalary,
        payrollHistory: state.payrollHistory,
        settings: state.settings
    };
    const json = JSON.stringify(dump);
    navigator.clipboard.writeText(json).then(() => {
        alert("¡Tus datos locales han sido copiados! Ve a la versión de la nube (Netlify), dale a 'Importar' y pégalos.");
    }).catch(err => {
        prompt("Hubo un error al copiar automáticamente. Copia el siguiente texto manualmente:", json);
    });
};

window.importLocalData = () => {
    const json = prompt("Pega aquí los datos que exportaste de tu PC:");
    if (!json) return;
    try {
        const dump = JSON.parse(json);
        state.departments = dump.departments || [];
        state.operations = dump.operations || [];
        state.activities = dump.activities || [];
        state.employees = dump.employees || [];
        state.periods = dump.periods || [];
        state.banks = dump.banks || [];
        state.activePayrolls = dump.activePayrolls || (dump.activePayroll ? [dump.activePayroll] : []);
        state.discounts = dump.discounts || [];
        state.incentives = dump.incentives || [];
        state.overtime = dump.overtime || [];
        state.christmasSalary = dump.christmasSalary || [];
        state.payrollHistory = dump.payrollHistory || [];
        state.settings = dump.settings || {};

        saveState(); // Trigger a Firebase save
        alert("¡Datos importados y subidos a la nube exitosamente! La página se recargará.");
        setTimeout(() => window.location.reload(), 1000);
    } catch (e) {
        alert("Código inválido. Asegúrate de pegar el texto exacto.");
    }
};

// --- Global Data Helpers ---
window.findEmployeeRobust = (id, fullName) => {
    const rName = window.normalizeName(fullName || '');
    const rId = String(id || '').trim();
    let regPart = null;
    if (fullName && fullName.includes('[') && fullName.includes(']')) {
        const match = fullName.match(/\[(\d+)\]/);
        if (match) regPart = match[1];
    }
    return state.employees.find(e => {
        const eId = String(e.idNumber || '').trim();
        const eReg = String(e.regNumber || '').trim();
        const eFullName = window.normalizeName(`${e.firstName} ${e.lastName}`);
        if (regPart && eReg === regPart) return true;
        if (rId !== '' && rId === eReg) return true;
        if (rId !== '' && rId === eId) return true;
        return rName !== '' && rName === eFullName;
    });
};

window.getPayrollOpStats = (payroll) => {
    const opStats = {};
    const activityExpenses = {};
    const processCost = (opName, actName, amount) => {
        if (!amount || amount <= 0) return;
        const op = opName || 'Sin Operación';
        const act = actName || 'Sin Actividad';
        if (!opStats[op]) opStats[op] = { total: 0, activities: {} };
        if (!opStats[op].activities[act]) opStats[op].activities[act] = 0;
        opStats[op].total += amount;
        opStats[op].activities[act] += amount;
        if (!activityExpenses[act]) activityExpenses[act] = 0;
        activityExpenses[act] += amount;
    };

    const hasLogs = payroll.dailyLogs && payroll.dailyLogs.length > 0;
    if (payroll.dailyLogs) {
        payroll.dailyLogs.forEach(log => {
            if (log.status === 'anulado') return;
            const emp = window.findEmployeeRobust('', log.employee);
            if (emp && !window.hasDepartmentAccess(emp.department)) return;
            const amount = parseFloat(log.amount) || 0;
            const actName = (log.act && log.act.trim()) ? log.act.trim() : (emp ? emp.activity : 'Sin Actividad');
            const opName = (log.op && log.op.trim()) ? log.op.trim() : (emp ? emp.operation : 'Sin Operación');
            processCost(opName, actName, amount);
        });
    }

    if (payroll.results) {
        payroll.results.forEach(res => {
            if (hasLogs && res.type === 'mobile') return;
            let actName = res.activity;
            let opName = res.operation;
            if (!actName || !opName) {
                const emp = window.findEmployeeRobust(res.idNumber, res.fullName);
                if (emp && !window.hasDepartmentAccess(emp.department)) return;
                if (!actName) actName = emp ? emp.activity : 'Sin Actividad';
                if (!opName) opName = emp ? emp.operation : 'Sin Operación';
            }
            processCost(opName, actName, parseFloat(res.brute) || 0);
        });
    } else if (payroll.startDate) {
        window.getVisibleEmployees().filter(e => e.active !== false && e.type !== 'mobile').forEach(emp => {
            const res = calculateEmployeePayrollData(emp, payroll);
            const totalBrute = parseFloat(res.brute) || 0;
            if (totalBrute > 0.01) {
                processCost(emp.operation, emp.activity, totalBrute);
            }
        });
    }
    return { opStats, activityExpenses };
};

// --- Module: Dashboard ---
const renderDashboard = (container) => {
    // --- Data Extraction for Charts ---
    const monthlyExpenses = {};
    state.payrollHistory.forEach(run => {
        if (!run.periodStart || run.periodStart.length < 7) return;
        const monthKey = String(run.periodStart).substring(0, 7);
        const runTotalBrute = (run.results || []).reduce((sum, res) => sum + (parseFloat(res.brute) || 0), 0);
        if (!monthlyExpenses[monthKey]) monthlyExpenses[monthKey] = 0;
        monthlyExpenses[monthKey] += runTotalBrute;
    });

    const sortedMonths = Object.keys(monthlyExpenses).sort();
    const monthlyLabels = sortedMonths.map(m => {
        const [year, month] = m.split('-');
        const date = new Date(year, parseInt(month) - 1, 1);
        return date.toLocaleDateString('es-DO', { month: 'short', year: 'numeric' });
    });
    const monthlyData = sortedMonths.map(m => monthlyExpenses[m]);
    const activityExpenses = {};
    const opStats = {};
    const mergeStats = (stats) => {
        Object.keys(stats.opStats).forEach(op => {
            if (!opStats[op]) opStats[op] = { total: 0, activities: {} };
            opStats[op].total += stats.opStats[op].total;
            Object.keys(stats.opStats[op].activities).forEach(act => {
                if (!opStats[op].activities[act]) opStats[op].activities[act] = 0;
                opStats[op].activities[act] += stats.opStats[op].activities[act];
            });
        });
        Object.keys(stats.activityExpenses).forEach(act => {
            if (!activityExpenses[act]) activityExpenses[act] = 0;
            activityExpenses[act] += stats.activityExpenses[act];
        });
    };

    if (window.dashboardPayrollFilter === undefined) {
        const best = window.getBestActivePayroll();
        window.dashboardPayrollFilter = best ? 'active_' + best.id : 'all';
    }
    const selectedPayrollValue = window.dashboardPayrollFilter;

    if (selectedPayrollValue === 'all') {
        (state.activePayrolls || []).forEach(p => mergeStats(window.getPayrollOpStats(p)));
    } else if (selectedPayrollValue.startsWith('active_')) {
        const pid = selectedPayrollValue.replace('active_', '');
        const p = (state.activePayrolls || []).find(x => String(x.id) === pid);
        if (p) mergeStats(window.getPayrollOpStats(p));
    } else if (selectedPayrollValue.startsWith('history_')) {
        const hIdx = parseInt(selectedPayrollValue.replace('history_', ''));
        const run = state.payrollHistory[hIdx];
        if (run) mergeStats(window.getPayrollOpStats(run));
    }

    const sortedActivities = Object.keys(activityExpenses).sort((a, b) => activityExpenses[b] - activityExpenses[a]);
    const topActivitiesCount = 5;
    const activityLabels = sortedActivities.slice(0, topActivitiesCount);
    const activityDataSeries = activityLabels.map(a => activityExpenses[a]);

    window.dashboardOpStats = opStats;
    let reportHtml = '';
    if (Object.keys(opStats).length > 0) {
        reportHtml = '<div class="card mt-4 print-area" id="op-comparison-card"></div>';
    }

    // Prepare filter options
    const activeOptions = (state.activePayrolls || []).map(p =>
        `<option value="active_${p.id}" ${selectedPayrollValue === 'active_' + p.id ? 'selected' : ''}>[Abierta] ${p.name}</option>`
    ).join('');

    const historyOptions = (state.payrollHistory || []).slice().reverse().map((run, i) => {
        const realIdx = state.payrollHistory.length - 1 - i;
        const name = run.payrollName || run.name || `Histórica #${realIdx + 1}`;
        return `<option value="history_${realIdx}" ${selectedPayrollValue === 'history_' + realIdx ? 'selected' : ''}>[Cerrada] ${name} (${run.periodEnd})</option>`;
    }).join('');

    container.innerHTML = `
        <div class="dashboard-grid">
            <div class="header-action mb-4" style="background: var(--glass-bg); padding: 15px; border-radius: var(--radius-md); border: 1px solid var(--border-color); flex-wrap: wrap; gap: 15px;">
                <h1 style="margin:0; font-size: 1.5rem;"><i class="fas fa-chart-line text-accent"></i> Resumen de Nómina</h1>
                <div style="display: flex; gap: 10px; align-items: center;" class="no-print">
                    <label style="font-size: 0.9rem; font-weight: 600; color: var(--text-secondary);">Periodo:</label>
                    <select class="form-control" style="width: auto; min-width: 250px; background: var(--bg-color);" onchange="window.dashboardPayrollFilter = this.value; renderSection('dashboard')">
                        <option value="all" ${selectedPayrollValue === 'all' ? 'selected' : ''}>Resumen General (Nóminas Abiertas)</option>
                        <optgroup label="Nóminas en Curso">
                            ${activeOptions}
                        </optgroup>
                        <optgroup label="Historial de Nóminas">
                            ${historyOptions}
                        </optgroup>
                    </select>
                </div>
            </div>
            
            <div class="stats-row">
                <div class="card stat-card">
                    <div class="stat-label">Total Empleados</div>
                    <div class="stat-value">
                        ${window.getVisibleEmployees().filter(e => e.active !== false).length} 
                        <span style="font-size: 0.9rem; opacity: 0.7;">/ ${window.getVisibleEmployees().length}</span>
                    </div>
                </div>
                <div class="card stat-card" style="display: flex; flex-direction: column; justify-content: center;">
                    <div class="stat-label" style="margin-bottom: 5px;">Por Género (Activos)</div>
                    <div class="stat-value" style="font-size: 1.3rem; display: flex; justify-content: space-around; width: 100%;">
                        <span title="Masculino" style="color: #60a5fa;"><i class="fas fa-mars"></i> ${window.getVisibleEmployees().filter(e => e.active !== false && e.gender === 'M').length}</span>
                        <span title="Femenino" style="color: #f472b6;"><i class="fas fa-venus"></i> ${window.getVisibleEmployees().filter(e => e.active !== false && e.gender === 'F').length}</span>
                    </div>
                </div>
                <div class="card stat-card">
                    <div class="stat-label">Departamentos</div>
                    <div class="stat-value">${state.departments.length}</div>
                </div>
                <div class="card stat-card">
                    <div class="stat-label">Nóminas Abiertas</div>
                    <div class="stat-value ${(state.activePayrolls && state.activePayrolls.length > 0) ? 'text-success' : 'text-danger'}" id="dash-active-payroll">
                        ${(state.activePayrolls && state.activePayrolls.length > 0) ? state.activePayrolls.length : 'NO'}
                    </div>
                </div>
                <div class="card stat-card" style="display: flex; flex-direction: column; justify-content: center; align-items: stretch; gap: 8px;">
                    <button class="btn btn-secondary w-100" onclick="exportLocalData()" title="Copiar datos de esta PC" style="font-size: 0.85rem; padding: 6px;">
                        <i class="fas fa-file-export"></i> Exportar Datos (Local)
                    </button>
                    <button class="btn btn-secondary w-100" onclick="importLocalData()" title="Pegar datos de otra PC aquí" style="font-size: 0.85rem; padding: 6px;">
                        <i class="fas fa-file-import"></i> Importar Datos
                    </button>
                </div>
            </div>
            
            <div class="charts-row mt-4" style="display: grid; grid-template-columns: repeat(auto-fit, minmax(400px, 1fr)); gap: 20px;">
                <div class="card">
                    <h3 class="mb-3" style="font-size: 1.1rem; color: var(--gray);">Gasto de Nómina por Mes (Histórico)</h3>
                    ${sortedMonths.length > 0 ? `<div style="position: relative; height:300px; width:100%"><canvas id="monthlyChart"></canvas></div>` : '<p class="text-gray" style="text-align: center; padding: 40px 0;">No hay datos históricos suficientes.</p>'}
                </div>
                <div class="card">
                    <h3 class="mb-3" style="font-size: 1.1rem; color: var(--gray);">Top ${topActivitiesCount} Actividades con Mayor Gasto</h3>
                    ${activityLabels.length > 0 ? `<div style="position: relative; height:300px; width:100%"><canvas id="activityChart"></canvas></div>` : '<p class="text-gray" style="text-align: center; padding: 40px 0;">No hay datos de actividades suficientes.</p>'}
                </div>
            </div>
            
            ${reportHtml}
            
            ${state.currentUser && state.currentUser.role === 'admin' ? `
                <div class="card mt-4 no-print" style="border: 1px dashed var(--warning); background: rgba(245, 158, 11, 0.05); grid-column: 1 / -1;">
                    <h3 style="color: var(--warning); margin-bottom: 15px;"><i class="fas fa-tools"></i> Mantenimiento de Datos</h3>
                    <p style="margin-bottom: 15px; font-size: 0.9rem;">Si nota duplicados o faltantes causados por errores de sincronización previos, utilice estas herramientas:</p>
                    <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                        <button class="btn" style="background: var(--warning); color: white;" onclick="window.cleanupGhostPayrolls()">
                            <i class="fas fa-broom"></i> Eliminar Nóminas Abiertas Vacías
                        </button>
                        <button class="btn" style="background: var(--danger); color: white;" onclick="window.forceMasterReload()">
                            <i class="fas fa-sync-alt"></i> Reiniciar desde la Nube (Limpieza Profunda)
                        </button>
                    </div>
                </div>
            ` : ''}
        </div>
    `;

    window.renderOpComparison = () => {
        const card = document.getElementById('op-comparison-card');
        if (!card) return;

        // Use dashboard filter as default if not overridden in this section
        if (!window.dashboardComparisonP1) window.comparisonP1 = window.dashboardPayrollFilter;
        else window.comparisonP1 = window.dashboardComparisonP1;

        if (!window.dashboardComparisonP2) window.comparisonP2 = window.dashboardPayrollFilter;
        else window.comparisonP2 = window.dashboardComparisonP2;

        const getPayrollFromVal = (val) => {
            if (val.startsWith('active_')) return state.activePayrolls.find(p => 'active_'+p.id === val);
            if (val.startsWith('history_')) return state.payrollHistory[parseInt(val.replace('history_', ''))];
            return null;
        };

        const p1 = getPayrollFromVal(window.comparisonP1);
        const p2 = getPayrollFromVal(window.comparisonP2);

        // Calculate stats for both (or use pre-merged if both are the same and match dashboard filter)
        let stats1, stats2;
        if (window.comparisonP1 === window.dashboardPayrollFilter) stats1 = window.dashboardOpStats;
        else if (p1) stats1 = window.getPayrollOpStats(p1).opStats;
        else stats1 = {};

        if (window.comparisonP2 === window.dashboardPayrollFilter) stats2 = window.dashboardOpStats;
        else if (p2) stats2 = window.getPayrollOpStats(p2).opStats;
        else stats2 = {};

        const ops1 = Object.keys(stats1).sort();
        const ops2 = Object.keys(stats2).sort();

        // Operation selections
        if (!window.dashboardOp1 && ops1.length > 0) window.dashboardOp1 = ops1[0];
        if (!window.dashboardOp2 && ops2.length > 0) window.dashboardOp2 = ops1.includes(window.dashboardOp1) && ops2.includes(window.dashboardOp1) ? window.dashboardOp1 : (ops2.length > 1 ? ops2[1] : ops2[0]);

        let op1 = window.dashboardOp1;
        let op2 = window.dashboardOp2;

        const actMap = {};
        if (stats1[op1]) Object.keys(stats1[op1].activities).forEach(act => actMap[act] = true);
        if (stats2[op2]) Object.keys(stats2[op2].activities).forEach(act => actMap[act] = true);
        const allActs = Object.keys(actMap).sort();

        // Prepare payroll options HTML
        const payrollOptions = (val) => {
            const activeOptions = (state.activePayrolls || []).map(p => `<option value="active_${p.id}" ${val === 'active_'+p.id ? 'selected' : ''}>[Abierta] ${p.name}</option>`).join('');
            const historyOptions = (state.payrollHistory || []).map((p, idx) => `<option value="history_${idx}" ${val === 'history_'+idx ? 'selected' : ''}>[Cerrada] ${p.payrollName || p.name} (${p.periodEnd || p.date})</option>`).join('');
            return `<option value="all">Todas las Abiertas</option>${activeOptions}${historyOptions}`;
        };

        let html = `
                    <div class="header-action mb-3" style="border:none; flex-wrap: wrap; gap: 20px;">
                        <h3 style="font-size: 1.1rem; color: var(--gray); margin: 0;">Comparativa Multi-Nómina</h3>
                        
                        <div style="display: flex; gap: 10px; align-items: center; background: rgba(255,255,255,0.03); padding: 10px; border-radius: 8px;" class="no-print">
                            <div style="display: flex; flex-direction: column; gap: 5px;">
                                <small style="color: var(--primary);">Nómina 1</small>
                                <select class="form-control" style="width: 200px; font-size: 0.85rem;" onchange="window.dashboardComparisonP1 = this.value; window.renderOpComparison()">
                                    ${payrollOptions(window.comparisonP1)}
                                </select>
                                <select class="form-control" style="width: 200px; font-size: 0.85rem; font-weight: bold;" onchange="window.dashboardOp1 = this.value; window.renderOpComparison()">
                                    ${ops1.map(o => `<option value="${o}" ${o === op1 ? 'selected' : ''}>${o}</option>`).join('')}
                                </select>
                            </div>

                            <span style="font-weight: bold; color: var(--gray); margin-top: 20px;">VS</span>

                            <div style="display: flex; flex-direction: column; gap: 5px;">
                                <small style="color: var(--accent-color);">Nómina 2</small>
                                <select class="form-control" style="width: 200px; font-size: 0.85rem;" onchange="window.dashboardComparisonP2 = this.value; window.renderOpComparison()">
                                    ${payrollOptions(window.comparisonP2)}
                                </select>
                                <select class="form-control" style="width: 200px; font-size: 0.85rem; font-weight: bold;" onchange="window.dashboardOp2 = this.value; window.renderOpComparison()">
                                    ${ops2.map(o => `<option value="${o}" ${o === op2 ? 'selected' : ''}>${o}</option>`).join('')}
                                </select>
                            </div>
                            
                            <button class="btn btn-secondary" onclick="window.print()" style="align-self: flex-end;"><i class="fas fa-print"></i></button>
                        </div>
                    </div>
                    
                    <div style="overflow-x: auto;">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th>Actividad</th>
                                    <th class="text-right" style="color: var(--primary);"><small>${p1 ? (p1.payrollName || p1.name) : 'Nómina 1'}</small><br>${op1}</th>
                                    <th class="text-right" style="color: var(--accent-color);"><small>${p2 ? (p2.payrollName || p2.name) : 'Nómina 2'}</small><br>${op2}</th>
                                    <th class="text-right">Diferencia</th>
                                </tr>
                            </thead>
                            <tbody>
                `;

        let tot1 = 0, tot2 = 0, totDiff = 0;
        allActs.forEach(act => {
            const val1 = (stats1[op1] && stats1[op1].activities[act]) ? stats1[op1].activities[act] : 0;
            const val2 = (stats2[op2] && stats2[op2].activities[act]) ? stats2[op2].activities[act] : 0;
            const diff = val1 - val2;
            tot1 += val1; tot2 += val2; totDiff += diff;

            html += `
                        <tr>
                            <td>${act}</td>
                            <td class="td-numeric" style="font-weight: bold;">$${val1.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="font-weight: bold;">$${val2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="color: ${diff > 0 ? 'var(--danger)' : (diff < 0 ? 'var(--success)' : 'inherit')}; font-weight: ${Math.abs(diff) > 0 ? 'bold' : 'normal'}">
                                $${diff.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                        </tr>
                    `;
        });

        html += `
                            </tbody>
                            <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #333;">
                                <tr>
                                    <td class="text-right">TOTALES:</td>
                                    <td class="td-numeric" style="font-size: 1.1rem; color: var(--primary);">$${tot1.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="font-size: 1.1rem; color: var(--accent-color);">$${tot2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="font-size: 1.1rem; color: ${totDiff > 0 ? 'var(--danger)' : (totDiff < 0 ? 'var(--success)' : 'inherit')};">
                                        $${totDiff.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                                    </td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                `;
        card.innerHTML = html;
    };

    if (window.dashboardChartTimeout) clearTimeout(window.dashboardChartTimeout);
    
    window.dashboardChartTimeout = setTimeout(() => {
        try {
            window.renderOpComparison();
            const currencyTooltip = {
                callbacks: {
                    label: function (context) {
                        let label = context.dataset.label || '';
                        if (label) label += ': ';
                        if (context.parsed.y !== null) {
                            label += new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(context.parsed.y).replace('$', 'RD$');
                        }
                        return label;
                    }
                }
            };
            const chartCommonOptions = {
                responsive: true, maintainAspectRatio: false,
                plugins: { legend: { labels: { color: 'rgba(255, 255, 255, 0.7)' } }, tooltip: currencyTooltip },
                scales: {
                    x: { ticks: { color: 'rgba(255, 255, 255, 0.5)' }, grid: { color: 'rgba(255, 255, 255, 0.05)' } },
                    y: {
                        ticks: {
                            color: 'rgba(255, 255, 255, 0.5)',
                            callback: function (value) { return value >= 1000 ? 'RD$' + (value / 1000) + 'k' : 'RD$' + value; }
                        },
                        grid: { color: 'rgba(255, 255, 255, 0.1)' }
                    }
                }
            };

            const monthlyCanvas = document.getElementById('monthlyChart');
            if (monthlyCanvas && monthlyData.length > 0) {
                if (window.myMonthlyChart) {
                    window.myMonthlyChart.destroy();
                }
                window.myMonthlyChart = new Chart(monthlyCanvas, {
                    type: 'line',
                    data: {
                        labels: monthlyLabels,
                        datasets: [{
                            label: 'Gasto Total Bruto', data: monthlyData,
                            borderColor: '#60a5fa', backgroundColor: 'rgba(96, 165, 250, 0.2)',
                            borderWidth: 2, tension: 0.3, fill: true, pointBackgroundColor: '#3b82f6',
                        }]
                    },
                    options: chartCommonOptions
                });
            }

            const activityCanvas = document.getElementById('activityChart');
            if (activityCanvas && activityDataSeries.length > 0) {
                if (window.myActivityChart) {
                    window.myActivityChart.destroy();
                }
                window.myActivityChart = new Chart(activityCanvas, {
                    type: 'bar',
                    data: {
                        labels: activityLabels,
                        datasets: [{
                            label: 'Gasto Generado (Aprox. Bruto)', data: activityDataSeries,
                            backgroundColor: ['rgba(248, 113, 113, 0.8)', 'rgba(52, 211, 153, 0.8)', 'rgba(251, 191, 36, 0.8)', 'rgba(167, 139, 250, 0.8)', 'rgba(56, 189, 248, 0.8)'],
                            borderWidth: 0, borderRadius: 4
                        }]
                    },
                    options: chartCommonOptions
                });
            }
        } catch (chartError) {
            console.error("Error al inicializar gráficos:", chartError);
            const container = document.querySelector('.dashboard-grid');
            if (container) {
                const errDiv = document.createElement('div');
                errDiv.className = 'card mt-4';
                errDiv.style.border = '1px solid var(--danger)';
                errDiv.innerHTML = `<p style="color: var(--danger);"><i class="fas fa-exclamation-triangle"></i> Error al cargar gráficos: ${chartError.message}. Recargue la página si el error persiste.</p>`;
                container.appendChild(errDiv);
            }
        }
    }, 100);
};

// --- Module: Usuarios ---
const renderUsers = (container) => {
    const users = state.users || [];
    container.innerHTML = `
                <div class="header-actions">
                    <h2>Gestión de Usuarios</h2>
                    <button class="btn btn-primary admin-only" onclick="showAddUserModal()">
                        <i class="fas fa-plus"></i> Nuevo Usuario
                    </button>
                </div>
                <div class="card mt-4">
                    <table class="table">
                        <thead>
                            <tr>
                                <th>Nombre</th>
                                <th>Usuario</th>
                                <th>Rol / Permisos</th>
                                <th style="width: 100px;">Acciones</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${users.length === 0 ? '<tr><td colspan="4" class="text-center text-gray">No hay usuarios adicionales (Solo Admin Base).</td></tr>' : ''}
                            ${users.map((u, index) => `
                                <tr>
                                    <td style="font-weight: 500;">${u.name}</td>
                                    <td>${u.email}</td>
                                    <td>
                                        <span class="badge ${u.role === 'admin' ? 'bg-primary' : (u.role === 'editor' ? 'bg-success' : 'bg-gray')}">
                                            ${u.role.toUpperCase()}
                                        </span>
                                    </td>
                                    <td>
                                        <div class="action-buttons">
                                            <button class="btn-icon edit admin-only" onclick="showEditUserModal('${u.uid}')" title="Editar Usuario">
                                                <i class="fas fa-edit"></i>
                                            </button>
                                            <button class="btn-icon delete admin-only" onclick="deleteUser('${u.uid}')" title="Eliminar Acceso">
                                                <i class="fas fa-trash"></i>
                                            </button>
                                        </div>
                                    </td>
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            `;
};

// --- User Module Logic ---
window.showEditUserModal = (uid) => {
    const user = state.users.find(u => u.uid === uid);
    if (!user) return;

    showModal('Editar Usuario', `
                <div class="form-group">
                    <label>Nombre Completo</label>
                    <input type="text" id="edit-user-name" class="form-control" value="${user.name || ''}" placeholder="Ej. Juan Pérez">
                </div>
                <div class="form-group">
                    <label>Nombre de Usuario</label>
                    <input type="text" id="edit-user-email" class="form-control" value="${user.email || user.username || ''}" placeholder="Ej. jperez">
                </div>
                <div class="form-group">
                    <label>Nueva Contraseña (Opcional)</label>
                    <input type="password" id="edit-user-password" class="form-control" placeholder="Dejar en blanco para no cambiar">
                </div>
                <div class="form-group">
                    <label>Rol / Nivel de Acceso</label>
                    <select id="edit-user-role" class="form-control">
                        <option value="viewer" ${user.role === 'viewer' ? 'selected' : ''}>Lector (Solo ver reportes)</option>
                        <option value="editor" ${user.role === 'editor' ? 'selected' : ''}>Editor (Registrar nómina, sin borrar)</option>
                        <option value="admin" ${user.role === 'admin' ? 'selected' : ''}>Administrador (Acceso total)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Módulos Autorizados</label>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 5px; max-height: 200px; overflow-y: auto; padding: 10px; border: 1px solid #444; border-radius: 4px;">
                        ${[
            { id: 'dashboard', name: 'Dashboard' },
            { id: 'users', name: 'Usuarios' },
            { id: 'departments', name: 'Departamentos' },
            { id: 'operations', name: 'Operaciones' },
            { id: 'activities', name: 'Actividades' },
            { id: 'tss', name: 'TSS / Seguros' },
            { id: 'employees', name: 'Empleados' },
            { id: 'employee-record', name: 'Récord de Empleado' },
            { id: 'discounts', name: 'Descuentos' },
            { id: 'overtime', name: 'Horas Extras' },
            { id: 'incentives', name: 'Incentivos' },
            { id: 'christmas-salary', name: 'Salario Navidad' },
            { id: 'benefits', name: 'Prestaciones' },
            { id: 'vacations', name: 'Vacaciones' },
            { id: 'periods', name: 'Periodos' },
            { id: 'payroll-runs', name: 'Abrir Nómina' },
            { id: 'daily-registration', name: 'Registro Diario' },
            { id: 'closing', name: 'Cierre Nómina' },
            { id: 'reports', name: 'Reportes' },
            { id: 'tss-report', name: 'Reporte TSS' },
            { id: 'payroll-entry', name: 'Entrada de Nómina' }
        ].map(m => `
                            <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer; font-size: 0.85rem;">
                                <input type="checkbox" class="user-module-check" value="${m.id}" ${(!user.allowedModules || user.allowedModules.includes(m.id)) ? 'checked' : ''}> ${m.name}
                            </label>
                        `).join('')}
                    </div>
                </div>
                <div class="form-group">
                    <label>Departamentos Permitidos</label>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 5px; max-height: 200px; overflow-y: auto; padding: 10px; border: 1px solid #444; border-radius: 4px;">
                        ${state.departments.map(d => `
                            <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer; font-size: 0.85rem;">
                                <input type="checkbox" class="user-dept-check" value="${d.name}" ${(!user.allowedDepartments || user.allowedDepartments.includes(d.name)) ? 'checked' : ''}> ${d.name}
                            </label>
                        `).join('')}
                    </div>
                </div>
                <div class="form-group" style="margin-top: 15px; border-top: 1px solid #444; padding-top: 10px;">
                    <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                        <input type="checkbox" id="edit-user-can-create-emp" ${user.canCreateEmployees ? 'checked' : ''}> Permitir Crear Empleados
                    </label>
                </div>
            `, () => {
        const name = document.getElementById('edit-user-name').value;
        const email = document.getElementById('edit-user-email').value;
        const password = document.getElementById('edit-user-password').value;
        const role = document.getElementById('edit-user-role').value;
        const allowedModules = Array.from(document.querySelectorAll('.user-module-check:checked')).map(cb => cb.value);
        const allowedDepartments = Array.from(document.querySelectorAll('.user-dept-check:checked')).map(cb => cb.value);
        const canCreateEmployees = document.getElementById('edit-user-can-create-emp').checked;

        if (name && email) {
            if (window.updateUserAccess) {
                const updatedData = { name, email, role, allowedModules, allowedDepartments, canCreateEmployees };
                if (password.length >= 6) {
                    updatedData.password = password;
                } else if (password.length > 0) {
                    alert("La contraseña debe tener al menos 6 caracteres.");
                    return;
                }

                window.updateUserAccess(uid, updatedData);
                hideModal();
            } else {
                alert("Error: Script de Firebase Backend no responde.");
            }
        } else {
            alert("El nombre y el usuario no pueden estar vacíos.");
        }
    });
};

window.showAddUserModal = () => {
    showModal('Crear Nuevo Usuario', `
                <div class="form-group">
                    <label>Nombre Completo</label>
                    <input type="text" id="new-user-name" class="form-control" placeholder="Ej. Juan Pérez">
                </div>
                <div class="form-group">
                    <label>Nombre de Usuario</label>
                    <input type="text" id="new-user-email" class="form-control" placeholder="Ej. jperez">
                </div>
                <div class="form-group">
                    <label>Contraseña Provisional</label>
                    <input type="password" id="new-user-password" class="form-control" placeholder="Mínimo 6 caracteres">
                </div>
                <div class="form-group">
                    <label>Rol / Nivel de Acceso</label>
                    <select id="new-user-role" class="form-control">
                        <option value="viewer">Lector (Solo ver reportes)</option>
                        <option value="editor">Editor (Registrar nómina, sin borrar)</option>
                        <option value="admin">Administrador (Acceso total)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Módulos Autorizados</label>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 5px; max-height: 200px; overflow-y: auto; padding: 10px; border: 1px solid #444; border-radius: 4px;">
                        ${[
            { id: 'dashboard', name: 'Dashboard' },
            { id: 'users', name: 'Usuarios' },
            { id: 'departments', name: 'Departamentos' },
            { id: 'operations', name: 'Operaciones' },
            { id: 'activities', name: 'Actividades' },
            { id: 'tss', name: 'TSS / Seguros' },
            { id: 'employees', name: 'Empleados' },
            { id: 'employee-record', name: 'Récord de Empleado' },
            { id: 'discounts', name: 'Descuentos' },
            { id: 'overtime', name: 'Horas Extras' },
            { id: 'incentives', name: 'Incentivos' },
            { id: 'christmas-salary', name: 'Salario Navidad' },
            { id: 'benefits', name: 'Prestaciones' },
            { id: 'vacations', name: 'Vacaciones' },
            { id: 'periods', name: 'Periodos' },
            { id: 'payroll-runs', name: 'Abrir Nómina' },
            { id: 'daily-registration', name: 'Registro Diario' },
            { id: 'closing', name: 'Cierre Nómina' },
            { id: 'reports', name: 'Reportes' },
            { id: 'tss-report', name: 'Reporte TSS' },
            { id: 'payroll-entry', name: 'Entrada de Nómina' }
        ].map(m => `
                            <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer; font-size: 0.85rem;">
                                <input type="checkbox" class="user-module-check" value="${m.id}" checked> ${m.name}
                            </label>
                        `).join('')}
                    </div>
                </div>
                <div class="form-group">
                    <label>Departamentos Permitidos</label>
                    <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 8px; margin-top: 5px; max-height: 200px; overflow-y: auto; padding: 10px; border: 1px solid #444; border-radius: 4px;">
                        ${state.departments.map(d => `
                            <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer; font-size: 0.85rem;">
                                <input type="checkbox" class="user-dept-check" value="${d.name}" checked> ${d.name}
                            </label>
                        `).join('')}
                    </div>
                </div>
                <div class="form-group" style="margin-top: 15px; border-top: 1px solid #444; padding-top: 10px;">
                    <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                        <input type="checkbox" id="new-user-can-create-emp"> Permitir Crear Empleados
                    </label>
                </div>
            `, () => {
        const name = document.getElementById('new-user-name').value;
        const email = document.getElementById('new-user-email').value;
        const password = document.getElementById('new-user-password').value;
        const role = document.getElementById('new-user-role').value;
        const allowedModules = Array.from(document.querySelectorAll('.user-module-check:checked')).map(cb => cb.value);
        const allowedDepartments = Array.from(document.querySelectorAll('.user-dept-check:checked')).map(cb => cb.value);
        const canCreateEmployees = document.getElementById('new-user-can-create-emp').checked;

        if (name && email && password.length >= 6) {
            if (window.registerSecondaryUser) {
                window.registerSecondaryUser(email, password, name, role, allowedModules, allowedDepartments, canCreateEmployees);
                hideModal();
            } else {
                alert("Error: Script de Firebase Backend no responde.");
            }
        } else {
            alert("Complete todos los campos. La contraseña debe tener al menos 6 caracteres.");
        }
    });
};

window.deleteUser = (uid) => {
    if (confirm('¿Está seguro de revocar el acceso a este usuario?')) {
        if (window.removeUserAccess) {
            window.removeUserAccess(uid);
        }
    }
};

// --- Module: Banks ---
const renderBanks = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Bancos</h1>
            <button class="btn btn-primary admin-only" id="add-bank-btn">
                <i class="fas fa-plus"></i> Nuevo Banco
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Nombre</th>
                        <th>Registrado por</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody id="bank-table-body">
                    ${state.banks.map((bank, index) => `
                        <tr>
                            <td>B-${bank.bankNumber || (index + 1)}</td>
                            <td>${bank.name}</td>
                            <td><small>${bank.createdBy || 'Sistema'}</small></td>
                            <td>
                                <button class="btn-icon delete admin-only" onclick="deleteItem('banks', ${index})">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${state.banks.length === 0 ? '<tr><td colspan="4" style="text-align:center">No hay bancos registrados</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-bank-btn').onclick = () => {
        showModal('Nuevo Banco', `
            <div class="form-group">
                <label>Nombre del Banco</label>
                <input type="text" id="bank-name" class="form-control" placeholder="Ej: Banco Popular">
            </div>
        `, () => {
            const name = document.getElementById('bank-name').value;
            if (name) {
                const nextNum = state.banks.length > 0 ? Math.max(0, ...state.banks.map(b => parseInt(b.bankNumber) || 0)) + 1 : 1;
                state.banks.push({
                    id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                    name,
                    bankNumber: nextNum,
                    createdBy: window.globalState.currentUser?.name || 'Desconocido'
                });
                saveState();
                renderSection('banks');
                hideModal();
            }
        });
    };
};

// --- Module: Departments ---
const renderDepartments = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Departamentos</h1>
            <button class="btn btn-primary admin-only" id="add-dept-btn">
                <i class="fas fa-plus"></i> Nuevo Departamento
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Nombre</th>
                        <th>Registrado por</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody id="dept-table-body">
                    ${state.departments.map((dept, index) => `
                        <tr>
                            <td>D-${dept.deptNumber || (index + 1)}</td>
                            <td>${dept.name}</td>
                            <td><small>${dept.createdBy || 'Sistema'}</small></td>
                            <td>
                                <button class="btn-icon delete admin-only" onclick="deleteItem('departments', ${index})">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${state.departments.length === 0 ? '<tr><td colspan="2" style="text-align:center">No hay departamentos registrados</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-dept-btn').onclick = () => {
        showModal('Nuevo Departamento', `
            <div class="form-group">
                <label>Nombre del Departamento</label>
                <input type="text" id="dept-name" class="form-control" placeholder="Ej: Producción">
            </div>
        `, () => {
            const name = document.getElementById('dept-name').value;
            if (name) {
                const nextNum = state.departments.length > 0 ? Math.max(0, ...state.departments.map(d => parseInt(d.deptNumber) || 0)) + 1 : 1;
                state.departments.push({
                    id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                    name,
                    deptNumber: nextNum,
                    createdBy: window.globalState.currentUser?.name || 'Desconocido'
                });
                saveState();
                renderSection('departments');
                hideModal();
            }
        });
    };
};
// --- Module: Operations ---

window.toggleOperationStatus = (index) => {
    if (state.operations[index]) {
        state.operations[index].active = state.operations[index].active === false ? true : false;
        saveState();
        renderSection('operations');
    }
};

const renderOperations = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Operaciones</h1>
            <button class="btn btn-primary" id="add-op-btn">
                <i class="fas fa-plus"></i> Nueva Operación
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Nombre</th>
                        <th>Cuenta Contable</th>
                        <th>Propósito</th>
                        <th>Registrado por</th>
                        <th>Estado</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${state.operations.map((op, index) => `
                        <tr>
                            <td>OP-${op.opNumber || (index + 1)}</td>
                            <td>${op.name}</td>
                            <td>${op.account}</td>
                            <td>
                                <div style="display: flex; gap: 5px; flex-wrap: wrap;">
                                    ${(op.useInAccounting === undefined || op.useInAccounting) ? '<span class="status-badge fixed" style="font-size: 0.6rem">Contabilidad</span>' : ''}
                                    ${(op.useInLabor === undefined || op.useInLabor) ? '<span class="status-badge mobile" style="font-size: 0.6rem">Fijos/Móviles</span>' : ''}
                                </div>
                            </td>
                            <td><small>${op.createdBy || 'Sistema'}</small></td>
                            <td>${op.active === false ? '<span class="status-badge mobile" style="background:#ef4444;">Inactiva</span>' : '<span class="status-badge fixed" style="background:#22c55e;">Activa</span>'}</td>
                            <td>
                                <button class="btn-icon" onclick="window.toggleOperationStatus(${index})" title="Activar/Desactivar">
                                    <i class="fas fa-power-off" style="color: ${op.active === false ? '#9ca3af' : '#22c55e'};"></i>
                                </button>
                                <button class="btn-icon edit" onclick="editOperation(${index})">
                                    <i class="fas fa-edit"></i>
                                </button>
                                <button class="btn-icon delete admin-only" onclick="deleteItem('operations', ${index})">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${state.operations.length === 0 ? '<tr><td colspan="7" style="text-align:center">No hay operaciones registradas</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-op-btn').onclick = () => {
        showModal('Nueva Operación', `
            <div class="form-group">
                <label>Nombre de la Operación</label>
                <input type="text" id="op-name" class="form-control" placeholder="Ej: Cosecha">
            </div>
            <div class="form-group">
                <label>Número de Cuenta Contable</label>
                <input type="text" id="op-account" class="form-control" placeholder="Ej: 6010101">
            </div>
            <div class="form-group">
                <label>Propósitos de la Operación:</label>
                <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 5px;">
                    <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                        <input type="checkbox" id="op-use-acc" checked> Utilizar en contabilidad
                    </label>
                    <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                        <input type="checkbox" id="op-use-labor" checked> Utilizar en empleados fijos y móviles
                    </label>
                </div>
            </div>
        `, () => {
            const name = document.getElementById('op-name').value;
            const account = document.getElementById('op-account').value;
            const useInAccounting = document.getElementById('op-use-acc').checked;
            const useInLabor = document.getElementById('op-use-labor').checked;
            if (name && account) {
                const nextNum = state.operations.length > 0 ? Math.max(0, ...state.operations.map(o => parseInt(o.opNumber) || 0)) + 1 : 1;
                state.operations.push({
                    id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                    name,
                    account,
                    useInAccounting,
                    useInLabor,
                    opNumber: nextNum,
                    createdBy: window.globalState.currentUser?.name || 'Desconocido'
                });
                saveState();
                renderSection('operations');
                hideModal();
            }
        });
    };
};

// --- Module: Activities ---
const renderActivities = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Actividades</h1>
            <button class="btn btn-primary" id="add-act-btn">
                <i class="fas fa-plus"></i> Nueva Actividad
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Nombre</th>
                        <th>Valor/Número</th>
                        <th>Salario Diario</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${state.activities.map((act, index) => `
                        <tr>
                            <td>ACT-${act.actNumber || (index + 1)}</td>
                            <td>${act.name}</td>
                            <td>$${parseFloat(act.value || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td>$${parseFloat(act.dailySalary || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td><small>${act.createdBy || 'Sistema'}</small></td>
                            <td>
                                <button class="btn-icon edit" onclick="editActivity(${index})">
                                    <i class="fas fa-edit"></i>
                                </button>
                                <button class="btn-icon delete admin-only" onclick="deleteItem('activities', ${index})">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${state.activities.length === 0 ? '<tr><td colspan="5" style="text-align:center">No hay actividades registradas</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-act-btn').onclick = () => {
        showModal('Nueva Actividad', `
            <div class="form-group">
                <label>Nombre de la Actividad</label>
                <input type="text" id="act-name" class="form-control" placeholder="Ej: Limpieza">
            </div>
            <div class="form-group">
                <label>Valor / Número (Otro objetivo)</label>
                <input type="number" id="act-value" class="form-control" placeholder="Ej: 50.00">
            </div>
            <div class="form-group">
                <label>Salario Diario (Para Registro Diario)</label>
                <input type="number" id="act-daily-salary" class="form-control" placeholder="Ej: 800.00">
            </div>
        `, () => {
            const name = document.getElementById('act-name').value;
            const value = document.getElementById('act-value').value;
            const dailySalary = document.getElementById('act-daily-salary').value;
            if (name) {
                const nextNum = state.activities.length > 0 ? Math.max(0, ...state.activities.map(a => parseInt(a.actNumber) || 0)) + 1 : 1;
                state.activities.push({
                    id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                    name,
                    value: parseFloat(value) || 0,
                    dailySalary: parseFloat(dailySalary) || 0,
                    actNumber: nextNum,
                    createdBy: window.globalState.currentUser?.name || 'Desconocido'
                });
                saveState();
                renderSection('activities');
                hideModal();
            }
        });
    };
};

// --- Module: Employees ---
const renderEmployees = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Empleados</h1>
            <button class="btn btn-primary" id="add-emp-btn" style="${window.globalState?.currentUser?.role === 'admin' || window.globalState?.currentUser?.canCreateEmployees ? '' : 'display: none;'}">
                <i class="fas fa-user-plus"></i> Nuevo Empleado
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Nº Reg.</th>
                        <th>Nombre Completo</th>
                        <th>Cédula/Pasaporte</th>
                        <th>Género</th>
                        <th>Tipo</th>
                        <th>Estado</th>
                        <th>Departamento</th>
                        <th>Registrado por</th>
                        <th style="width: 120px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${window.getVisibleEmployees().map((emp) => {
        const index = state.employees.indexOf(emp);
        return `
                        <tr>
                            <td>${emp.regNumber || '-'}</td>
                            <td>${emp.firstName} ${emp.lastName}</td>
                            <td>${emp.idNumber}</td>
                            <td>${emp.gender === 'M' ? 'Masculino' : (emp.gender === 'F' ? 'Femenino' : '-')}</td>
                            <td><span class="status-badge ${emp.type}">${emp.type === 'fixed' ? 'Fijo' : 'Móvil'}</span></td>
                            <td>
                                <span class="status-badge ${emp.active !== false ? 'success' : 'gray'}" style="cursor: pointer" onclick="window.toggleEmployeeStatus(${index})">
                                    ${emp.active !== false ? 'Activo' : 'Inactivo'}
                                </span>
                            </td>
                            <td>${emp.department || '-'}</td>
                                <td><small>${emp.createdBy || 'Sistema'}</small></td>
                            <td>
                                    ${emp.active === false ? `
                                    <button class="btn-icon" style="color: var(--success);" onclick="window.rehireEmployee(${index})" title="Reingresar Empleado">
                                        <i class="fas fa-user-plus"></i>
                                    </button>` : ''}
                                    <button class="btn-icon" onclick="quickAddIncentive('[${emp.regNumber}] ${emp.firstName} ${emp.lastName}')" title="Aplicar Incentivo">
                                        <i class="fas fa-gift"></i>
                                    </button>
                                    <button class="btn-icon" onclick="quickAddOvertime('[${emp.regNumber}] ${emp.firstName} ${emp.lastName}')" title="Horas Extras">
                                        <i class="fas fa-clock"></i>
                                    </button>
                                    <button class="btn-icon" onclick="quickAddDiscount('[${emp.regNumber}] ${emp.firstName} ${emp.lastName}')" title="Registrar Descuento">
                                        <i class="fas fa-money-bill-wave-alt"></i>
                                    </button>
                                    <button class="btn-icon" onclick="quickAddChristmasSalary('[${emp.regNumber}] ${emp.firstName} ${emp.lastName}')" title="Salario Navidad">
                                        <i class="fas fa-tree"></i>
                                    </button>
                                    <button class="btn-icon" onclick="window.printEmployeeRecord(${index})" title="Imprimir Récord">
                                        <i class="fas fa-print"></i>
                                    </button>
                                    <button class="btn-icon edit" onclick="editEmployee(${index})" title="Editar">
                                        <i class="fas fa-edit"></i>
                                    </button>
                                    <button class="btn-icon delete admin-only" onclick="deleteItem('employees', ${index})" title="Eliminar">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </div>
                            </td>
                        </tr>
                    `}).join('')}
                    ${window.getVisibleEmployees().length === 0 ? '<tr><td colspan="9" style="text-align:center">No hay empleados registrados para su visualización</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-emp-btn').onclick = () => {
        const nextRegNum = state.employees.length > 0 ? Math.max(0, ...state.employees.map(e => parseInt(e.regNumber) || 0)) + 1 : 1;
        showModal('Nuevo Empleado', `
            <div class="form-row">
                <div class="form-group">
                    <label>Nº de Registro</label>
                    <input type="number" id="emp-reg" class="form-control" value="${nextRegNum}">
                </div>
                <div class="form-group">
                    <label>Género</label>
                    <select id="emp-gender" class="form-control">
                        <option value="">Seleccionar...</option>
                        <option value="M">Masculino</option>
                        <option value="F">Femenino</option>
                    </select>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Nombres</label>
                    <input type="text" id="emp-fn" class="form-control">
                </div>
                <div class="form-group">
                    <label>Apellidos</label>
                    <input type="text" id="emp-ln" class="form-control">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Cédula o Pasaporte</label>
                    <input type="text" id="emp-id" class="form-control">
                </div>
                <div class="form-group">
                    <label>Tipo de Empleado</label>
                    <select id="emp-type" class="form-control">
                        <option value="fixed">Fijo</option>
                        <option value="mobile">Móvil</option>
                    </select>
                </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Teléfono</label>
                    <input type="text" id="emp-phone" class="form-control" placeholder="Ej: 809-555-5555">
                </div>
                <div class="form-group">
                    <label>Frecuencia de Nómina</label>
                    <select id="emp-frequency" class="form-control">
                        <option value="">Todas (Cualquier Nómina)</option>
                        <option value="Semanal">Semanal</option>
                        <option value="Bisemanal">Bisemanal</option>
                        <option value="Quincenal">Quincenal</option>
                        <option value="Mensual">Mensual</option>
                        ${state.periods.filter(p => !['Semanal', 'Bisemanal', 'Quincenal', 'Mensual'].includes(p.name)).map(p => `<option value="${p.name}">${p.name}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-group" id="emp-tss-calc-group">
                <label>Cálculo de TSS</label>
                <select id="emp-calc-tss" class="form-control">
                    <option value="auto">Automático</option>
                    <option value="manual">No calcular (Manual)</option>
                </select>
            </div>
            <div class="form-group">
                <label>Salario a Ganar</label>
                <input type="number" id="emp-salary" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Dirección</label>
                <input type="text" id="emp-address" class="form-control">
            </div>
            <div class="form-group">
                <label>Fecha de Ingreso</label>
                <input type="date" id="emp-hire-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Departamento</label>
                    <select id="emp-dept" class="form-control">
                        <option value="">Seleccionar...</option>
                        ${state.departments.map(d => `<option value="${d.name}">${d.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Operación Defecto</label>
                    <select id="emp-op" class="form-control">
                        <option value="">Seleccionar...</option>
                        ${state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => `<option value="${o.name}">${o.name}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Actividad Defecto</label>
                    <select id="emp-act" class="form-control">
                        <option value="">Seleccionar...</option>
                        ${state.activities.map(a => `<option value="${a.name}">${a.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Método de Pago</label>
                    <select id="emp-payment-method" class="form-control">
                        <option value="cash">Efectivo</option>
                        <option value="transfer">Transferencia</option>
                    </select>
                </div>
            </div>
            <div class="form-row" id="bank-info-row" style="display: none;">
                <div class="form-group">
                    <label>Banco</label>
                    <select id="emp-bank" class="form-control">
                        <option value="">Seleccionar...</option>
                        ${state.banks.map(b => `<option value="${b.name}">${b.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Número de Cuenta</label>
                    <input type="text" id="emp-account-number" class="form-control">
                </div>
            </div>
            <div class="form-group">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                    <input type="checkbox" id="emp-active" checked> Empleado Activo (Aparece en Nómina)
                </label>
            </div>
            <div class="form-group">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                    <input type="checkbox" id="emp-isr" checked> Aplicar Retención de ISR (Impuesto Sobre la Renta)
                </label>
            </div>
            <div class="form-group" id="emp-fixed-isr-group" style="display: none; margin-left: 20px;">
                <label>Monto Fijo de ISR a Retener (Dejar en blanco para no retener nada)</label>
                <input type="number" id="emp-fixed-isr" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Descuento Fijo Adicional (Opcional)</label>
                <input type="number" id="emp-fixed-discount" class="form-control" placeholder="0.00">
            </div>
        `, () => {
            const emp = {
                id: 'emp_' + Date.now().toString(36) + Math.random().toString(36).substring(2, 5),
                regNumber: document.getElementById('emp-reg').value,
                gender: document.getElementById('emp-gender').value,
                firstName: document.getElementById('emp-fn').value,
                lastName: document.getElementById('emp-ln').value,
                idNumber: document.getElementById('emp-id').value,
                type: document.getElementById('emp-type').value,
                payrollFrequency: document.getElementById('emp-frequency') ? document.getElementById('emp-frequency').value : '',
                phone: document.getElementById('emp-phone') ? document.getElementById('emp-phone').value : '',
                salary: document.getElementById('emp-salary').value,
                address: document.getElementById('emp-address').value,
                hireDate: document.getElementById('emp-hire-date').value,
                department: document.getElementById('emp-dept').value,
                operation: document.getElementById('emp-op').value,
                activity: document.getElementById('emp-act').value,
                paymentMethod: document.getElementById('emp-payment-method').value,
                bankName: document.getElementById('emp-bank').value,
                accountNumber: document.getElementById('emp-account-number').value,
                active: document.getElementById('emp-active').checked,
                applyISR: document.getElementById('emp-isr').checked,
                calcTSS: document.getElementById('emp-calc-tss') ? document.getElementById('emp-calc-tss').value === 'auto' : true,
                fixedISR: (document.getElementById('emp-fixed-isr') && document.getElementById('emp-fixed-isr').value !== '') ? parseFloat(String(document.getElementById('emp-fixed-isr').value).replace(',', '.')) : null,
                fixedDiscount: (document.getElementById('emp-fixed-discount') && document.getElementById('emp-fixed-discount').value !== '') ? parseFloat(String(document.getElementById('emp-fixed-discount').value).replace(',', '.')) : null,
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            };

            if (emp.firstName && emp.idNumber) {
                emp.id = Date.now().toString(36) + Math.random().toString(36).substring(2);
                state.employees.push(emp);
                saveState();
                renderSection('employees');
                hideModal();
            }
        });

        // Conditional payment method logic
        const pMethodSelect = document.getElementById('emp-payment-method');
        const bankInfoRow = document.getElementById('bank-info-row');
        pMethodSelect.addEventListener('change', () => {
            bankInfoRow.style.display = pMethodSelect.value === 'transfer' ? 'flex' : 'none';
        });

        // Conditional salary field logic
        const typeSelect = document.getElementById('emp-type');
        const salaryInput = document.getElementById('emp-salary');
        const isrCheckbox = document.getElementById('emp-isr');
        const fixedIsrGroup = document.getElementById('emp-fixed-isr-group');
        if (isrCheckbox && fixedIsrGroup) {
            isrCheckbox.onchange = () => {
                fixedIsrGroup.style.display = isrCheckbox.checked ? 'none' : 'block';
            };
            isrCheckbox.onchange(); // trigger initially
        }

        const tssCalcGroup = document.getElementById('emp-tss-calc-group');
        typeSelect.onchange = () => {
            salaryInput.disabled = (typeSelect.value === 'mobile');
            if (salaryInput.disabled) salaryInput.value = '';
            if (tssCalcGroup) tssCalcGroup.style.display = typeSelect.value === 'fixed' ? 'block' : 'none';
        };
        typeSelect.onchange(); // trigger initially
    };
};

// --- Module: TSS ---
const renderTSS = (container) => {
    container.innerHTML = `
                <h1>Configuración General y Contable</h1>
                <div class="card mt-4">
                    <div style="max-width: 500px">
                        <div class="form-group">
                            <label>Nombre de la Empresa</label>
                            <input type="text" id="company-name" class="form-control" value="${state.settings.companyName || 'NóminaApp'}">
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label>Seguro Familiar de Salud (SFS) (%)</label>
                                <input type="number" id="sfs-rate" class="form-control" value="${parseFloat(((state.settings.sfs_rate || 0.0304) * 100).toFixed(2))}" step="0.01">
                            </div>
                            <div class="form-group">
                                <label>Fondo de Pensiones (AFP) (%)</label>
                                <input type="number" id="afp-rate" class="form-control" value="${parseFloat(((state.settings.afp_rate || 0.0287) * 100).toFixed(2))}" step="0.01">
                            </div>
                        </div>
                        
                        <h3 class="mt-4 mb-2">Aportes del Empleador (TSS e INFOTEP)</h3>
                        <div class="form-row">
                            <div class="form-group">
                                <label>SFS Empleador (%)</label>
                                <input type="number" id="emp-sfs-rate" class="form-control" value="${parseFloat(((state.settings.employer_sfs_rate || 0.0709) * 100).toFixed(2))}" step="0.01">
                            </div>
                            <div class="form-group">
                                <label>AFP Empleador (%)</label>
                                <input type="number" id="emp-afp-rate" class="form-control" value="${parseFloat(((state.settings.employer_afp_rate || 0.0710) * 100).toFixed(2))}" step="0.01">
                            </div>
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label>Riesgos Laborales (SRL) (%)</label>
                                <input type="number" id="emp-srl-rate" class="form-control" value="${parseFloat(((state.settings.employer_srl_rate || 0.0120) * 100).toFixed(2))}" step="0.01">
                            </div>
                            <div class="form-group">
                                <label>INFOTEP Empleador (%)</label>
                                <input type="number" id="emp-infotep-rate" class="form-control" value="${parseFloat(((state.settings.employer_infotep_rate || 0.01) * 100).toFixed(2))}" step="0.01">
                            </div>
                        </div>
                        
                        <h3 class="mt-4 mb-2">Cuentas Contables por Defecto</h3>
                        <p class="text-sm text-gray mb-4">Seleccione la cuenta (Operación) que se asociará automáticamente a cada rubro de nómina.</p>
                        
                        <div class="form-group">
                            <label>Cuenta para Cuadre de Incentivos</label>
                            <select id="acc-inc" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.incentives === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Horas Extras</label>
                            <select id="acc-ot" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.overtime === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Descuentos / Cuentas por Cobrar</label>
                            <select id="acc-disc" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.discounts === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Descuento Fijo Adicional</label>
                            <select id="acc-fixed-disc" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.fixedDiscount === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Salario de Navidad</label>
                            <select id="acc-chr" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.christmas === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Retención SFS (Crédito)</label>
                            <select id="acc-sfs" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.sfs === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Retención AFP (Crédito)</label>
                            <select id="acc-afp" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.afp === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Retención ISR (Crédito)</label>
                            <select id="acc-isr" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.isr === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group">
                            <label>Cuenta para Nómina por Pagar (Neto - Crédito)</label>
                            <select id="acc-payable" class="form-control">
                                <option value="">Seleccionar...</option>
                                ${state.operations.filter(o => o.active !== false && (o.useInAccounting === undefined || o.useInAccounting)).map(op => `<option value="${op.name}" ${state.settings.payrollAccounts?.payable === op.name ? 'selected' : ''}>${op.name}</option>`).join('')}
                            </select>
                        </div>
                        
                        <h3 class="mt-4 mb-2">Escalas de ISR (Escala Anual)</h3>
                        <p class="text-sm text-gray mb-4">Configure los límites anuales para el cálculo del Impuesto Sobre la Renta.</p>
                        
                        <div class="form-group">
                            <label>Límite Exento Anual (RD$)</label>
                            <input type="number" id="isr-exempt" class="form-control" value="${state.settings.isrThresholds.exempt}">
                        </div>
                        <div class="form-group">
                            <label>Límite Tramo 15% (RD$)</label>
                            <input type="number" id="isr-mid" class="form-control" value="${state.settings.isrThresholds.mid}">
                        </div>
                        <div class="form-group">
                            <label>Límite Tramo 20% (RD$)</label>
                            <input type="number" id="isr-high" class="form-control" value="${state.settings.isrThresholds.high}">
                        </div>
                        <div class="form-row">
                            <div class="form-group">
                                <label>Base Fija Tramo 2 (RD$)</label>
                                <input type="number" id="isr-base1" class="form-control" value="${state.settings.isrThresholds.base1}">
                            </div>
                            <div class="form-group">
                                <label>Base Fija Tramo 3 (RD$)</label>
                                <input type="number" id="isr-base2" class="form-control" value="${state.settings.isrThresholds.base2}">
                            </div>
                        </div>
                        
                        <button class="btn btn-primary mt-4" id="save-settings">Guardar Todas las Configuraciones</button>
                    </div>
                </div>
            `;

    document.getElementById('save-settings').onclick = () => {
        state.settings.companyName = document.getElementById('company-name').value;
        const sfsRate = parseFloat(document.getElementById('sfs-rate').value) / 100;
        const afpRate = parseFloat(document.getElementById('afp-rate').value) / 100;
        state.settings.sfs_rate = sfsRate;
        state.settings.afp_rate = afpRate;
        state.settings.tss_rate = sfsRate + afpRate; // Keep for backward compatibility
        
        state.settings.employer_sfs_rate = parseFloat(document.getElementById('emp-sfs-rate').value) / 100;
        state.settings.employer_afp_rate = parseFloat(document.getElementById('emp-afp-rate').value) / 100;
        state.settings.employer_srl_rate = parseFloat(document.getElementById('emp-srl-rate').value) / 100;
        state.settings.employer_infotep_rate = parseFloat(document.getElementById('emp-infotep-rate').value) / 100;
        
        state.settings.payrollAccounts = {
            incentives: document.getElementById('acc-inc').value,
            overtime: document.getElementById('acc-ot').value,
            discounts: document.getElementById('acc-disc').value,
            fixedDiscount: document.getElementById('acc-fixed-disc') ? document.getElementById('acc-fixed-disc').value : '',
            christmas: document.getElementById('acc-chr').value,
            tss: document.getElementById('acc-sfs').value, // Fallback
            sfs: document.getElementById('acc-sfs').value,
            afp: document.getElementById('acc-afp').value,
            isr: document.getElementById('acc-isr').value,
            payable: document.getElementById('acc-payable').value
        };
        state.settings.isrThresholds = {
            exempt: parseFloat(document.getElementById('isr-exempt').value),
            mid: parseFloat(document.getElementById('isr-mid').value),
            high: parseFloat(document.getElementById('isr-high').value),
            base1: parseFloat(document.getElementById('isr-base1').value),
            base2: parseFloat(document.getElementById('isr-base2').value)
        };
        saveState();
        alert('Configuración guardada correctamente.');
    };
};

// --- Module: Periods ---
const renderPeriods = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Definición de Periodos</h1>
            <button class="btn btn-primary" id="add-period-btn">
                <i class="fas fa-plus"></i> Nuevo Tipo de Periodo
            </button>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Nombre</th>
                        <th>Frecuencia</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${state.periods.map((p, index) => `
                        <tr>
                            <td>${p.name}</td>
                            <td>${p.frequency}</td>
                            <td>
                                <button class="btn-icon delete admin-only" onclick="deleteItem('periods', ${index})">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${state.periods.length === 0 ? '<tr><td colspan="3" style="text-align:center">No hay periodos definidos</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    document.getElementById('add-period-btn').onclick = () => {
        showModal('Nuevo Periodo', `
            <div class="form-group">
                <label>Nombre del Periodo</label>
                <input type="text" id="p-name" class="form-control" placeholder="Ej: Quincena 1 - Marzo">
            </div>
            <div class="form-group">
                <label>Frecuencia</label>
                <select id="p-freq" class="form-control">
                    <option value="Semanal">Semanal</option>
                    <option value="Bisemanal">Bisemanal</option>
                    <option value="Quincenal">Quincenal</option>
                    <option value="Mensual">Mensual</option>
                </select>
            </div>
        `, () => {
            const name = document.getElementById('p-name').value;
            const frequency = document.getElementById('p-freq').value;
            if (name) {
                state.periods.push({ id: Date.now().toString(36) + Math.random().toString(36).substring(2), name, frequency });
                saveState();
                renderSection('periods');
                hideModal();
            }
        });
    };
};

// --- Module: Discounts ---
const renderDiscounts = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Descuentos (Cuentas por Cobrar)</h1>
            <div style="display: flex; gap: 10px;">
                <button class="btn btn-secondary" onclick="renderSection('discounts-report')">
                    <i class="fas fa-print"></i> Reporte
                </button>
                <button class="btn btn-primary" id="add-disc-btn">
                    <i class="fas fa-plus"></i> Crear Descuento
                </button>
            </div>
        </div>
        <div class="card mt-4">
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Empleado</th>
                        <th class="text-right">Deuda Total</th>
                        <th class="text-right">Cuota</th>
                        <th class="text-right">Balance Pendiente</th>
                        <th>Concepto</th>
                        <th>Registrado por</th>
                        <th style="width: 80px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${(state.discounts || []).map((d, index) => {
        if (!d.id) d.id = Date.now() + Math.random().toString(36).substr(2, 9);
        const originalAmount = parseFloat(d.totalAmount || d.amount || 0);
        const currentBalance = parseFloat(d.remainingBalance ?? originalAmount);
        const hasPaid = currentBalance < originalAmount;

        return `
                        <tr>
                            <td>L-${d.loanNumber || (index + 1)}</td>
                            <td>${d.employeeName}</td>
                            <td class="td-numeric">$${originalAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${parseFloat(d.installment || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="font-weight: 600; color: ${currentBalance > 0 ? 'var(--danger)' : 'var(--success)'}">
                                $${currentBalance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td>${d.reason}</td>
                            <td><small>${d.createdBy || 'Sistema'}</small></td>
                            <td style="display: flex; gap: 5px;">
                                <button class="btn-icon" onclick="viewLoanHistory('${d.id}')" title="Ver Historial de Cobros">
                                    <i class="fas fa-history"></i>
                                </button>
                                <button class="btn-icon edit admin-only" onclick="showEditDiscountModal('${d.id}')" title="Editar Descuento">
                                    <i class="fas fa-edit"></i>
                                </button>
                                ${!hasPaid ? `
                                <button class="btn-icon delete admin-only" onclick="deleteItem('discounts', ${index})" title="Eliminar Descuento (Sin Cobros)">
                                    <i class="fas fa-trash"></i>
                                </button>
                                ` : `
                                <button class="btn-icon delete admin-only" style="opacity: 0.3; cursor: not-allowed;" title="No se puede borrar porque ya tiene pagos registrados. Use Editar." disabled>
                                    <i class="fas fa-trash"></i>
                                </button>
                                `}
                            </td>
                        </tr>
                    `;
    }).join('')}
                    ${(!state.discounts || state.discounts.length === 0) ? '<tr><td colspan="8" style="text-align:center">No hay préstamos o descuentos registrados</td></tr>' : ''}
                </tbody>
            </table>
        </div>
    `;

    window.viewLoanHistory = (loanId) => {
        const loan = state.discounts.find(d => d.id === loanId);
        if (!loan) return;

        let history = [];
        state.payrollHistory.forEach(run => {
            run.results.forEach(res => {
                if (res.loanDeductions) {
                    const ded = res.loanDeductions.find(ld => ld.loanId === loanId);
                    if (ded) {
                        history.push({
                            payrollName: run.payrollName || run.name,
                            date: run.closedAt,
                            amount: ded.amount
                        });
                    }
                }
            });
        });

        showModal(`Historial de Cobros: ${loan.reason}`, `
                    <p class="mb-4">Empleado: <strong>${loan.employeeName}</strong></p>
                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Nómina</th>
                                <th>Fecha</th>
                                <th class="text-right">Monto Cobrado</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${history.map(h => `
                                <tr>
                                    <td>${h.payrollName}</td>
                                    <td>${new Date(h.date).toLocaleDateString()}</td>
                                    <td class="text-right" style="font-weight: bold">$${parseFloat(h.amount).toFixed(2)}</td>
                                </tr>
                            `).join('')}
                            ${history.length === 0 ? '<tr><td colspan="3" style="text-align:center">No se han registrado cobros aún para este préstamo.</td></tr>' : ''}
                        </tbody>
                    </table>
                `, () => hideModal());
    };

    document.getElementById('add-disc-btn').onclick = () => {
        showModal('Crear Descuento', `
            <div class="form-group">
                <label>Empleado</label>
                <select id="disc-emp" class="form-control">
                    ${window.getVisibleEmployees().filter(e => e.active !== false).map(e => `<option value="${e.firstName} ${e.lastName}">${e.firstName} ${e.lastName}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Monto Deuda Total</label>
                <input type="number" id="disc-total" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Cuota a Descontar por Nómina</label>
                <input type="number" id="disc-installment" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Concepto / Motivo</label>
                <input type="text" id="disc-reason" class="form-control" placeholder="Ej: Préstamo personal">
            </div>
        `, () => {
            const empName = document.getElementById('disc-emp').value;
            const employee = state.employees.find(e => `${e.firstName} ${e.lastName}` === empName);
            const d = {
                id: Date.now() + Math.random().toString(36).substr(2, 9),
                employeeName: empName,
                empReg: employee ? employee.regNumber : null,
                totalAmount: document.getElementById('disc-total').value,
                installment: document.getElementById('disc-installment').value,
                remainingBalance: document.getElementById('disc-total').value,
                reason: document.getElementById('disc-reason').value,
                operation: state.settings.payrollAccounts?.discounts || '',
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            };
            if (d.employeeName && d.totalAmount && d.installment) {
                if (!state.discounts) state.discounts = [];
                const nextNum = state.discounts.length > 0 ? Math.max(0, ...state.discounts.map(x => parseInt(x.loanNumber) || 0)) + 1 : 1;
                d.loanNumber = nextNum;
                state.discounts.push(d);
                saveState();
                renderSection('discounts');
                hideModal();
            } else {
                alert('Por favor complete el monto total y la cuota.');
            }
        });
    };
    window.showEditDiscountModal = (loanId) => {
        const d = state.discounts.find(x => x.id === loanId);
        if (!d) return;

        const originalAmount = parseFloat(d.amount || d.totalAmount || 0);
        const currentBalance = parseFloat(d.remainingBalance ?? originalAmount);
        const paidAmount = originalAmount - currentBalance;

        showModal('Editar Descuento', `
                    <div class="form-group">
                        <label>Empleado</label>
                        <input type="text" class="form-control" value="${d.employeeName}" disabled>
                    </div>
                    <div class="form-group">
                        <label>Monto Ya Descontado (Histórico)</label>
                        <input type="text" class="form-control text-success" value="$${paidAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}" disabled>
                        <small class="text-gray">El nuevo Monto Deuda Total no puede ser menor a esto.</small>
                    </div>
                    <div class="form-group mt-3">
                        <label>Nuevo Monto Deuda Total</label>
                        <input type="number" id="edit-disc-total" class="form-control" value="${originalAmount}" step="0.01">
                    </div>
                    <div class="form-group">
                        <label>Nueva Cuota por Nómina</label>
                        <input type="number" id="edit-disc-installment" class="form-control" value="${d.installment}" step="0.01">
                    </div>
                    <div class="form-group">
                        <label>Concepto / Motivo</label>
                        <input type="text" id="edit-disc-reason" class="form-control" value="${d.reason}">
                    </div>
                `, () => {
            const newTotalStr = document.getElementById('edit-disc-total').value;
            const newInstallmentStr = document.getElementById('edit-disc-installment').value;
            const newReason = document.getElementById('edit-disc-reason').value;

            if (!newTotalStr || !newInstallmentStr) {
                alert('Complete el monto total y la cuota.');
                return;
            }

            const newTotal = parseFloat(newTotalStr);
            const newInstallment = parseFloat(newInstallmentStr);

            if (newTotal < paidAmount) {
                alert(`Transacción denegada. El empleado ya ha pagado $${paidAmount.toFixed(2)}. La deuda total no puede ser menor a lo que ya se cobró.`);
                return;
            }

            d.totalAmount = newTotal;
            d.amount = newTotal; // Legacy support
            d.installment = newInstallment;
            d.remainingBalance = newTotal - paidAmount;
            d.reason = newReason;

            saveState();
            renderSection('discounts');
            hideModal();
        });
    };
};

const renderDiscountsReport = (container) => {
    if (!window.discountReportDate) {
        window.discountReportDate = new Date().toISOString().split('T')[0];
    }
    const filterDateStr = window.discountReportDate;
    const filterDateObj = new Date(filterDateStr + 'T23:59:59');

    let totalOwed = 0;
    const rows = [];

    (state.discounts || []).forEach(d => {
        let creationDate = 0;
        if (d.id) {
            const possibleTs = parseInt(d.id.toString().substring(0, 13));
            if (!isNaN(possibleTs) && possibleTs > 1000000000000) {
                creationDate = possibleTs;
            }
        }
        
        if (creationDate > filterDateObj.getTime()) {
            return;
        }

        const originalAmount = parseFloat(d.totalAmount || d.amount || 0);
        let currentBalance = parseFloat(d.remainingBalance ?? originalAmount);

        state.payrollHistory.forEach(run => {
            const closedAt = new Date(run.closedAt).getTime();
            if (closedAt > filterDateObj.getTime()) {
                run.results.forEach(res => {
                    if (res.loanDeductions) {
                        const ded = res.loanDeductions.find(ld => ld.loanId === d.id);
                        if (ded) {
                            currentBalance += parseFloat(ded.amount || 0);
                        }
                    }
                });
            }
        });

        if (currentBalance > 0) {
            totalOwed += currentBalance;
            rows.push({
                name: d.employeeName,
                reason: d.reason || '-',
                balance: currentBalance,
                installment: parseFloat(d.installment) || 0
            });
        }
    });

    rows.sort((a, b) => a.name.localeCompare(b.name));

    container.innerHTML = `
        <div class="header-action no-print">
            <h1>Reporte de Empleados con Deudas</h1>
            <div style="display: flex; gap: 10px; align-items: flex-end;">
                <div>
                    <label style="font-size: 0.8rem; display: block; margin-bottom: 5px;">Fecha de Corte</label>
                    <input type="date" class="form-control" value="${filterDateStr}" style="cursor: pointer;" onclick="this.showPicker()" onchange="window.discountReportDate = this.value; renderSection('discounts-report')">
                </div>
                <button class="btn btn-secondary" onclick="renderSection('discounts')">
                    <i class="fas fa-arrow-left"></i> Volver
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir
                </button>
            </div>
        </div>

        <div class="card mt-4 print-area">
            <div style="text-align: center; margin-bottom: 25px;">
                <h2 style="margin: 0; color: var(--primary);">REPORTE DE PRESTAMOS Y DESCUENTOS</h2>
                <p style="margin: 5px 0; font-weight: 600;">Fecha de Corte: ${new Date(filterDateStr + 'T12:00:00').toLocaleDateString()}</p>
            </div>
            
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Empleado</th>
                        <th>Concepto / Motivo</th>
                        <th class="money-col">Cuota</th>
                        <th class="money-col">Balance Pendiente</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(r => `
                        <tr>
                            <td>${r.name}</td>
                            <td>${r.reason}</td>
                            <td class="money-col">$${r.installment.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="money-col">$${r.balance.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    `).join('')}
                    ${rows.length === 0 ? '<tr><td colspan="4" style="text-align:center">No hay deudas pendientes en esta fecha</td></tr>' : ''}
                </tbody>
                <tfoot>
                    <tr style="background-color: var(--background); font-weight: bold;">
                        <td colspan="3" style="text-align: right;">TOTAL DEUDAS PENDIENTES:</td>
                        <td class="money-col" style="color: var(--danger);">$${totalOwed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                </tfoot>
            </table>
        </div>
    `;
};

// --- Module: Overtime ---
const renderOvertime = (container) => {
    container.innerHTML = `
                            < div class= "header-action" >
                            <h1>Gestión de Horas Extras</h1>
        </div >
        
        <div class="card mt-4">
            <div class="form-row">
                <div class="form-group">
                    <label>Fecha</label>
                    <input type="date" id="ot-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
                </div>
                <div class="form-group">
                    <label>Empleado</label>
                    <select id="ot-emp" class="form-control">
                        ${window.getVisibleEmployees().filter(e => e.type === 'fixed' && e.active !== false).map(e => `<option value="${e.firstName} ${e.lastName}" data-salary="${e.salary}">${e.firstName} ${e.lastName}</option>`).join('')}
                    </select>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Cant. Horas</label>
                    <input type="number" id="ot-hours" class="form-control" placeholder="0">
                </div>
                <div class="form-group">
                    <label>Factor Mult. (Ej: 1.35 o 2.0)</label>
                    <input type="number" id="ot-factor" class="form-control" value="1.35" step="0.01">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group" style="display: flex; align-items: center; margin-top: 15px;">
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: bold;">
                        <input type="checkbox" id="ot-apply-tss"> Calcular retención de TSS
                    </label>
                </div>
            </div>
            <div id="ot-result" class="mt-4 p-4 glass-bg rounded-md hidden">
                <h3 style="margin-bottom: 5px;">Cálculo Estimado: <span id="ot-pay-value" class="text-accent"></span></h3>
                <small id="ot-formula-info" class="text-gray"></small>
            </div>
            <button class="btn btn-primary mt-4" id="save-ot-btn">
                <i class="fas fa-save"></i> Calcular y Registrar
            </button>
        </div>

        <div class="card mt-4">
            <h3>Registros del Periodo Actual</h3>
            <table class="data-table mt-2">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Fecha</th>
                        <th>Empleado</th>
                        <th>Horas</th>
                        <th>Factor</th>
                        <th class="text-right">Monto</th>
                        <th>TSS</th>
                        <th>Registrado por</th>
                        <th style="width: 80px">Acciones</th>
                    </tr>
                </thead>
                <tbody>
                    ${(() => {
            const bounds = getPayrollBounds();
            const filtered = (state.overtime || []).map((ot, idx) => ({ ...ot, idx })).filter(ot => {
                if (!bounds) return false;
                return ot.date >= bounds.min && ot.date <= bounds.max;
            });

            return filtered.map(ot => `
                            <tr>
                                <td>OT-${ot.otNumber || (ot.idx + 1)}</td>
                                <td>${ot.date}</td>
                                <td>${ot.employeeName}</td>
                                <td>${ot.hours}</td>
                                <td>${ot.factor}</td>
                                <td class="td-numeric">$${parseFloat(ot.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td>${ot.applyTSS ? '<span class="status-badge fixed">Sí</span>' : '<span class="status-badge mobile">No</span>'}</td>
                                <td><small>${ot.createdBy || 'Sistema'}</small></td>
                                <td>
                                    <button class="btn-icon delete admin-only" onclick="deleteItem('overtime', ${ot.idx})">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </td>
                            </tr>
                        `).join('');
        })()}
                        ${(() => {
            const bounds = getPayrollBounds();
            const count = (state.overtime || []).filter(ot => bounds && ot.date >= bounds.min && ot.date <= bounds.max).length;
            return count === 0 ? '<tr><td colspan="9" style="text-align:center">No hay horas extras en este periodo</td></tr>' : '';
        })()}
                </tbody>
            </table>
        </div>
        `;

    document.getElementById('save-ot-btn').onclick = () => {
        const empSelect = document.getElementById('ot-emp');
        const empName = empSelect.value;
        const salary = parseFloat(empSelect.selectedOptions[0].dataset.salary);
        const hours = parseFloat(document.getElementById('ot-hours').value);
        const factor = parseFloat(document.getElementById('ot-factor').value);
        const date = document.getElementById('ot-date').value;
        const applyTSS = document.getElementById('ot-apply-tss') ? document.getElementById('ot-apply-tss').checked : false;

        if (salary && hours && date) {
            const bounds = getPayrollBounds();
            if (bounds && (date < bounds.min || date > bounds.max)) {
                alert(`La fecha debe estar dentro del rango de la nómina(${bounds.min} a ${bounds.max})`);
                return;
            }

            const dailyRate = salary / 23.83;
            const hourlyRate = dailyRate / 8;
            const extraPay = hourlyRate * hours * factor;

            const employee = state.employees.find(e => `${e.firstName} ${e.lastName}` === empName);
            state.overtime.push({
                id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                otNumber: state.overtime.length > 0 ? Math.max(0, ...state.overtime.map(x => parseInt(x.otNumber) || 0)) + 1 : 1,
                date,
                employeeName: empName,
                empReg: employee ? employee.regNumber : null,
                hours,
                factor,
                amount: extraPay.toFixed(2),
                applyTSS,
                operation: state.settings.payrollAccounts?.overtime || '',
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            });

            saveState();
            renderSection('overtime');
            alert('Horas extras registradas correctamente.');
        } else {
            alert('Por favor complete todos los campos.');
        }
    };

    // Real-time calculation preview
    const updatePreview = () => {
        const empSelect = document.getElementById('ot-emp');
        const salary = parseFloat(empSelect.selectedOptions[0].dataset.salary);
        const hours = parseFloat(document.getElementById('ot-hours').value) || 0;
        const factor = parseFloat(document.getElementById('ot-factor').value) || 1.35;
        const applyTSS = document.getElementById('ot-apply-tss') ? document.getElementById('ot-apply-tss').checked : false;

        if (salary && hours > 0) {
            const dailyRate = salary / 23.83;
            const hourlyRate = dailyRate / 8;
            const extraPay = hourlyRate * hours * factor;
            
            let tssDeduction = 0;
            if (applyTSS) {
                tssDeduction = extraPay * (state.settings.tss_rate || 0);
            }

            let previewHTML = `$${extraPay.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
            if (applyTSS && tssDeduction > 0) {
                previewHTML += `<br><span style="font-size: 0.85em; color: #d32f2f;">Retención TSS Estimada: -$${tssDeduction.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>`;
            }

            document.getElementById('ot-pay-value').innerHTML = previewHTML;
            document.getElementById('ot-formula-info').innerText = `Formula: ($${salary.toFixed(2)} / 23.83 / 8) * ${hours} * ${factor} `;
            document.getElementById('ot-result').classList.remove('hidden');
        } else {
            document.getElementById('ot-result').classList.add('hidden');
        }
    };

    document.getElementById('ot-hours').oninput = updatePreview;
    document.getElementById('ot-factor').oninput = updatePreview;
    document.getElementById('ot-emp').onchange = updatePreview;
    if (document.getElementById('ot-apply-tss')) {
        document.getElementById('ot-apply-tss').onchange = updatePreview;
    }
};

// --- Module: Incentives ---
const renderIncentives = (container) => {
    container.innerHTML = `
            <div class="header-action">
            <h1>Incentivos</h1>
            <button class="btn btn-primary" id="add-inc-btn">
                <i class="fas fa-plus"></i> Aplicar Incentivo
            </button>
        </div >
            <div class="card mt-4">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th style="width: 50px">Nº</th>
                            <th>Fecha</th>
                            <th>Empleado</th>
                            <th>Monto</th>
                            <th>Motivo</th>
                            <th>Registrado por</th>
                            <th style="width: 100px">Acciones</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${(() => {
            const bounds = getPayrollBounds();
            const filtered = (state.incentives || []).map((inc, idx) => ({ ...inc, idx })).filter(inc => {
                if (!bounds) return false;
                return inc.date >= bounds.min && inc.date <= bounds.max;
            });

            return filtered.map(inc => `
                            <tr>
                                <td>INC-${inc.incNumber || (inc.idx + 1)}</td>
                                <td>${inc.date}</td>
                                <td>${inc.employeeName}</td>
                                <td>$${parseFloat(inc.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td>${inc.reason}</td>
                                <td><small>${inc.createdBy || 'Sistema'}</small></td>
                                <td>
                                    <button class="btn-icon delete admin-only" onclick="deleteItem('incentives', ${inc.idx})">
                                        <i class="fas fa-trash"></i>
                                    </button>
                                </td>
                            </tr>
                        `).join('');
        })()}
                        ${(() => {
            const bounds = getPayrollBounds();
            const count = (state.incentives || []).filter(inc => bounds && inc.date >= bounds.min && inc.date <= bounds.max).length;
            return count === 0 ? '<tr><td colspan="7" style="text-align:center">No hay incentivos en este periodo</td></tr>' : '';
        })()}
                    </tbody>
                </table>
            </div>
        `;

    document.getElementById('add-inc-btn').onclick = () => {
        showModal('Aplicar Incentivo', `
            < div class="form-group" >
                <label>Fecha</label>
                <input type="date" id="inc-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
                <label>Empleado</label>
                <select id="inc-emp" class="form-control">
                    ${window.getVisibleEmployees().filter(e => e.active !== false).map(e => `<option value="${e.firstName} ${e.lastName}">${e.firstName} ${e.lastName}</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Monto</label>
                <input type="number" id="inc-amount" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Motivo</label>
                <input type="text" id="inc-reason" class="form-control" placeholder="Ej: Bono por meta">
            </div>
        `, () => {
            const empName = document.getElementById('inc-emp').value;
            const employee = state.employees.find(e => `${e.firstName} ${e.lastName}` === empName);
            const inc = {
                date: document.getElementById('inc-date').value,
                employeeName: empName,
                empReg: employee ? employee.regNumber : null,
                amount: document.getElementById('inc-amount').value,
                reason: document.getElementById('inc-reason').value,
                operation: state.settings.payrollAccounts?.incentives || '',
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            };
            if (inc.employeeName && inc.amount && inc.date) {
                const bounds = getPayrollBounds();
                if (bounds && (inc.date < bounds.min || inc.date > bounds.max)) {
                    alert(`La fecha debe estar dentro del rango de la nómina(${bounds.min} a ${bounds.max})`);
                    return;
                }

                if (!state.incentives) state.incentives = [];
                const nextNum = state.incentives.length > 0 ? Math.max(0, ...state.incentives.map(x => parseInt(x.incNumber) || 0)) + 1 : 1;
                inc.incNumber = nextNum;
                inc.id = Date.now().toString(36) + Math.random().toString(36).substring(2);
                state.incentives.push(inc);
                saveState();
                renderSection('incentives');
                hideModal();
            }
        });
    };
};

const getNextDateSuggestion = (periodName) => {
    // Priority 1: Check if there's an active payroll of this type
    const activePayrolls = state.activePayrolls || [];
    const sameTypeActive = activePayrolls
        .filter(p => p.periodType === periodName && p.startDate)
        .sort((a, b) => new Date(b.startDate) - new Date(a.startDate)); // Sort descending by start date

    if (sameTypeActive.length > 0) {
        // Calculate the end date of this active payroll
        const latestActive = sameTypeActive[0];
        const bounds = getPayrollBounds(latestActive.id);

        if (bounds && bounds.max) {
            const lastEnd = new Date(bounds.max + 'T00:00:00');
            lastEnd.setDate(lastEnd.getDate() + 1);
            return lastEnd.toISOString().split('T')[0];
        }
    }

    // Priority 2: Check history of closed payrolls
    const history = state.payrollHistory || [];
    const sameTypeHistory = history
        .filter(h => h.periodType === periodName && h.periodEnd)
        .sort((a, b) => new Date(b.periodEnd) - new Date(a.periodEnd)); // Sort descending by end date

    if (sameTypeHistory.length > 0) {
        const lastEnd = new Date(sameTypeHistory[0].periodEnd + 'T00:00:00');
        lastEnd.setDate(lastEnd.getDate() + 1);
        return lastEnd.toISOString().split('T')[0];
    }

    // Priority 3: Return today
    return new Date().toISOString().split('T')[0];
};

window.openPrintManualModal = (payrollId) => {
    const departments = window.globalState?.departments || state.departments || [];
    showModal('Imprimir Planilla Manual', `
        <div class="form-group">
            <label>Seleccione el Departamento a Imprimir</label>
            <select id="print-dept-select" class="form-control">
                <option value="all">Todos los Departamentos (Por Separado)</option>
                ${departments.map(d => `<option value="${d.name}">${d.name}</option>`).join('')}
            </select>
        </div>
    `, () => {
        const dept = document.getElementById('print-dept-select').value;
        window.printManualSheet(payrollId, dept);
        hideModal();
    });
};

window.printManualSheet = (payrollId, deptFilter = 'all') => {
    const run = (state.activePayrolls || []).find(p => p.id === payrollId);
    if (!run) return;

    const bounds = getPayrollBounds(payrollId);
    
    let columns = [];
    const dayNames = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    
    if (bounds && bounds.min && bounds.max) {
        let current = new Date(bounds.min + 'T00:00:00');
        const end = new Date(bounds.max + 'T00:00:00');
        const numDays = Math.round((end - current) / (1000 * 60 * 60 * 24)) + 1;
        
        for (let i = 0; i < numDays; i++) {
            columns.push(dayNames[current.getDay()] + ' ' + current.getDate());
            current.setDate(current.getDate() + 1);
        }
    } else {
        columns = ["Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado", "Domingo"];
    }
    columns.push("Total");

    const thHtml = columns.map(c => `<th style="text-align:center; border: 1px solid #ccc; padding: 5px; font-size: 0.8rem;">${c}</th>`).join('');

    let allEmployees = window.getVisibleEmployees().filter(e => e.active !== false);
    if (deptFilter !== 'all') {
        allEmployees = allEmployees.filter(e => e.department === deptFilter);
    }

    // Generate Legend for Operations
    const operations = (window.globalState?.operations || state.operations || []).filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor));
    const legendItems = operations.map((op, idx) => `<b>OP${idx + 1}</b> = ${op.name}`);
    const legendHtml = operations.length > 0 ? `
        <div style="margin-top: 15px; font-size: 0.75rem; border: 1px solid #ddd; padding: 8px; background: #fdfdfd; border-radius: 4px; color: black; page-break-inside: avoid;">
            <strong>Abreviaturas de Operaciones (Op):</strong><br>
            <div style="display: flex; flex-wrap: wrap; gap: 10px; margin-top: 5px;">
                ${legendItems.map(item => `<span>${item}</span>`).join('<span style="color:#ccc;">|</span>')}
            </div>
        </div>
    ` : '';

    // Group by department
    const grouped = {};
    allEmployees.forEach(emp => {
        const dept = emp.department || 'Sin Departamento';
        if (!grouped[dept]) grouped[dept] = [];
        grouped[dept].push(emp);
    });

    const deptNames = Object.keys(grouped).sort();

    let contentHtml = '';

    deptNames.forEach((dept, deptIndex) => {
        const employees = grouped[dept];
        // Sort by type (mobile first) then by name
        employees.sort((a, b) => {
            if (a.type !== b.type) return a.type === 'mobile' ? -1 : 1;
            return a.firstName.localeCompare(b.firstName);
        });

        const rowsHtml = employees.map((emp, i) => {
            let tdHtml = columns.map(c => {
                if (c === 'Total') {
                    return `<td style="border: 1px solid #ccc; padding: 10px;"></td>`;
                }
                return `
                    <td style="border: 1px solid #ccc; padding: 0; vertical-align: top;">
                        <div style="height: 18px; border-bottom: 1px dashed #aaa;"></div>
                        <div style="height: 12px; font-size: 0.55rem; color: #444; padding-left: 2px; line-height: 12px;">Op:</div>
                    </td>
                `;
            }).join('');
            
            return `
                <tr>
                    <td style="border: 1px solid #ccc; padding: 3px; text-align: center;">${i + 1}</td>
                    <td style="border: 1px solid #ccc; padding: 3px; font-weight: bold; font-size: 0.8rem;">${emp.firstName} ${emp.lastName} <small style="font-weight: normal; color: #666;">(${emp.type === 'mobile' ? 'Móvil' : 'Fijo'})</small></td>
                    <td style="border: 1px solid #ccc; padding: 3px;"></td>
                    ${tdHtml}
                </tr>
            `;
        }).join('');

        contentHtml += `
            <div style="page-break-after: ${deptIndex < deptNames.length - 1 ? 'always' : 'auto'}; margin-bottom: 30px;">
                <div style="text-align: center; margin-bottom: 15px;">
                    <h2 style="margin: 0; color: black; text-transform: uppercase;">Planilla de Control Manual de Nómina</h2>
                    <h3 style="margin: 3px 0; color: #333; font-weight: 600;">Departamento: ${dept}</h3>
                    <p style="margin: 3px 0; font-size: 1.1rem; color: black; font-weight: bold;">${run.payrollName || run.name || 'Sin nombre'}</p>
                    <p style="margin: 0; font-size: 0.9rem; color: #333;">Periodo: ${bounds ? bounds.min + ' al ' + bounds.max : run.startDate}</p>
                </div>
                <table style="width: 100%; border-collapse: collapse; font-size: 0.8rem; color: black;">
                    <thead>
                        <tr>
                            <th style="border: 1px solid #ccc; padding: 5px; width: 25px;">#</th>
                            <th style="border: 1px solid #ccc; padding: 5px; width: 180px; text-align: left;">Empleado</th>
                            <th style="border: 1px solid #ccc; padding: 5px; width: 120px; text-align: left;">Actividad</th>
                            ${thHtml}
                        </tr>
                    </thead>
                    <tbody>
                        ${rowsHtml}
                    </tbody>
                </table>
                ${legendHtml}
            </div>
        `;
    });

    if (deptNames.length === 0) {
        contentHtml = `<p style="text-align: center; padding: 20px; color: black;">No hay empleados en el departamento seleccionado.</p>`;
    }

    const html = `
        <style>
            @media print {
                @page { size: landscape; margin: 10mm; }
            }
        </style>
        <div class="header-action no-print">
            <h1>Planilla de Nómina Manual</h1>
            <div style="display: flex; gap: 10px;">
                <button class="btn btn-secondary" onclick="renderSection('payroll-runs')"><i class="fas fa-arrow-left"></i> Volver</button>
                <button class="btn btn-primary" onclick="window.print()"><i class="fas fa-print"></i> Imprimir</button>
            </div>
        </div>
        <div class="card mt-4 print-area" style="background: white; color: black; padding: 20px;">
            ${contentHtml}
        </div>
    `;

    document.getElementById('content-area').innerHTML = html;
    setTimeout(() => {
        window.print();
    }, 300);
};

const renderPayrollRuns = (container) => {
    container.innerHTML = `
            <div class="header-action">
            <h1>Gestión de Pagos (Nóminas Abiertas)</h1>
            <button class="btn btn-primary" id="open-payroll-btn">
                <i class="fas fa-play"></i> Abrir Nueva Nómina
            </button>
        </div>
            <div class="card mt-4">
                <div id="active-payroll-info">
                    ${(state.activePayrolls && state.activePayrolls.length > 0) ? `
                        <div style="display: grid; grid-template-columns: repeat(auto-fill, minmax(300px, 1fr)); gap: 15px;">
                            ${state.activePayrolls.map(payroll => `
                                <div class="status-box success" style="margin: 0;">
                                    <h3>${payroll.name}</h3>
                                    <p>Periodo: ${payroll.periodType}</p>
                                    <p>Inicio: ${payroll.startDate}</p>
                                    <p><small>${payroll.dailyLogs ? payroll.dailyLogs.filter(l => l.status !== 'anulado').length : 0} registros activos</small></p>
                                    <button class="btn btn-secondary mt-2 no-print" onclick="window.openPrintManualModal('${payroll.id}')" style="width: 100%; margin-top: 15px;">
                                        <i class="fas fa-print"></i> Planilla Manual
                                    </button>
                                </div>
                            `).join('')}
                        </div>
                    ` : '<p>No hay ninguna nómina habilitada para pago en este momento.</p>'}
                </div>
            </div>
        `;

    document.getElementById('open-payroll-btn').onclick = () => {
        showModal('Abrir Nómina', `
            <div class="form-group">
                <label>Nombre identificador</label>
                <input type="text" id="run-name" class="form-control" placeholder="Ej: Nómina Marzo Q1">
            </div>
            <div class="form-group">
                <label>Tipo de Periodo</label>
                <select id="run-period" class="form-control" onchange="document.getElementById('run-date').value = getNextDateSuggestion(this.value)">
                    <option value="" disabled selected>Seleccione un periodo...</option>
                    ${state.periods.map(p => `<option value="${p.name}">${p.name} (${p.frequency})</option>`).join('')}
                </select>
            </div>
            <div class="form-group">
                <label>Fecha de Inicio del Pago</label>
                <input type="date" id="run-date" class="form-control">
            </div>
        `, () => {
            if (!state.activePayrolls) state.activePayrolls = [];
            state.activePayrolls.push({
                id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                name: document.getElementById('run-name').value,
                periodType: document.getElementById('run-period').value,
                startDate: document.getElementById('run-date').value,
                status: 'open',
                dailyLogs: []
            });
            saveState();
            renderSection('payroll-runs');
            hideModal();
        });
    };
};

// --- Module: Daily Registration ---
const renderDailyRegistration = (container) => {
    if (!state.activePayrolls || state.activePayrolls.length === 0) {
        container.innerHTML = '<h1>Registro Diario</h1><div class="card mt-4"><p class="text-danger">Debe abrir una nómina primero en la sección "Abrir Nómina".</p></div>';
        return;
    }

    if (!window.dailyRegTab) window.dailyRegTab = 'individual';
    const tab = window.dailyRegTab;

    if (!window.selectedDailyPayrollId && state.activePayrolls.length > 0) {
        window.selectedDailyPayrollId = state.activePayrolls[0].id;
    }
    const payrollOptions = state.activePayrolls.map(p =>
        `<option value="${p.id}" ${p.id == window.selectedDailyPayrollId ? 'selected' : ''}>${p.name} (${p.startDate})</option>`
    ).join('');

    const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
    const bounds = getPayrollBounds(activePayroll.id);
    const defaultDate = bounds ? bounds.min : new Date().toISOString().split('T')[0];

    container.innerHTML = `
            <div class="header-action">
            <h1>Registro Diario - Empleados Móviles</h1>
            <div style="display: flex; gap: 15px; align-items: center;">
                <select id="daily-payroll-select" class="form-control" style="width: auto; font-weight: bold; padding: 5px 10px;" onchange="window.selectedDailyPayrollId = this.value; renderSection('daily-registration')">
                    ${payrollOptions}
                </select>
                <div class="tabs no-print">
                    <button class="tab-btn ${tab === 'individual' ? 'active' : ''}" onclick="window.dailyRegTab = 'individual'; renderSection('daily-registration')">Individual</button>
                    <button class="tab-btn ${tab === 'masivo' ? 'active' : ''}" onclick="window.dailyRegTab = 'masivo'; renderSection('daily-registration')">Registro Masivo</button>
                </div>
            </div>
        </div >

            ${tab === 'individual' ? `
        <div class="card mt-4">
            <div class="form-row">
                <div class="form-group">
                    <label>Fecha</label>
                    <input type="date" id="reg-date" class="form-control" 
                           value="${defaultDate}"
                           ${bounds ? `min="${bounds.min}" max="${bounds.max}"` : ''}>
                </div>
                <div class="form-group">
                    <label>Filtrar por Departamento</label>
                    <select id="reg-dept" class="form-control">
                        <option value="all">Todos los Departamentos</option>
                        ${state.departments.map(d => `<option value="${d.name}">${d.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group">
                    <label>Empleado Móvil</label>
                    <input list="list-emp-search" id="reg-emp" class="form-control" style="font-weight: 500;" placeholder="Escriba nombre o Nº de registro..." autocomplete="off">
                    <datalist id="list-emp-search">
                        ${window.getVisibleEmployees(activePayroll?.periodType).filter(e => e.type === 'mobile' && e.active !== false).map(e => `<option value="${`[${e.regNumber}] ${(e.firstName||'')} ${(e.lastName||'')}`.replace(/\\s+/g, ' ').trim()}"></option>`).join('')}
                    </datalist>
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Operación</label>
                    <input list="list-op" id="reg-op" class="form-control" placeholder="Buscar operación...">
                </div>
                <div class="form-group">
                    <label>Actividad</label>
                    <input list="list-act" id="reg-act" class="form-control" placeholder="Buscar actividad...">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Monto Real del Día ($)</label>
                    <input type="number" id="reg-amount" class="form-control" placeholder="0.00">
                </div>
                <div class="form-group">
                    <label>¿Aplicar Descuento TSS?</label>
                    <select id="reg-tss" class="form-control">
                        <option value="si">Sí — Descontar TSS</option>
                        <option value="no" selected>No — Sin descuento TSS</option>
                    </select>
                </div>
            </div>
            <button class="btn btn-primary" id="save-daily">Registrar Día de Trabajo</button>
        </div>
        ` : `
        <div class="card mt-4">
            <div class="form-row" style="align-items: flex-end;">
                <div class="form-group">
                    <label>Fecha del Lote</label>
                    <input type="date" id="bulk-date" class="form-control" 
                           value="${defaultDate}"
                           ${bounds ? `min="${bounds.min}" max="${bounds.max}"` : ''}
                           onchange="renderBulkTable()">
                </div>
                <div class="form-group">
                    <label>Departamento</label>
                    <select id="bulk-dept" class="form-control" onchange="renderBulkTable()">
                        <option value="">Seleccione Departamento...</option>
                        ${state.departments.map(d => `<option value="${d.name}">${d.name}</option>`).join('')}
                    </select>
                </div>
                <div class="form-group" style="flex: 2;">
                    <label>Acción en Lote (Aplicar a todos)</label>
                    <div style="display: flex; gap: 5px;">
                        <input list="list-op" id="batch-op" class="form-control" placeholder="Operación...">
                        <input list="list-act" id="batch-act" class="form-control" placeholder="Actividad..." onchange="updateBatchAmount(this.value)">
                        <select id="batch-tss" class="form-control" style="width: 100px;">
                            <option value="no">No TSS</option>
                            <option value="si">Sí</option>
                        </select>
                        <button class="btn btn-secondary" onclick="applyBatchToAll()">Aplicar</button>
                        <button class="btn btn-danger" onclick="window.removeSelectedBulkRows()" title="Quitar empleados seleccionados del lote" style="margin-left: 10px;">
                            <i class="fas fa-trash-alt"></i> Quitar Seleccionados
                        </button>
                    </div>
                </div>
            </div>

            <div class="mt-4" style="overflow-x: auto;">
                <table class="data-table">
                    <thead>
                        <tr>
                            <th style="width: 40px; text-align: center;">
                                <input type="checkbox" id="bulk-select-all" onclick="window.toggleAllBulkRows(this.checked)" title="Seleccionar todos">
                            </th>
                            <th>Trabajador</th>
                            <th>Operación</th>
                            <th>Actividad</th>
                            <th>Monto</th>
                            <th>TSS</th>
                            <th style="width: 50px"></th>
                        </tr>
                    </thead>
                    <tbody id="bulk-tbody">
                        <tr><td colspan="7" style="text-align:center" class="text-gray">Seleccione un departamento para cargar los empleados</td></tr>
                    </tbody>
                </table>
            </div>
            
            <div class="mt-4" style="display: flex; justify-content: flex-end;">
                <button class="btn btn-primary" onclick="saveBulkLogs()">
                    <i class="fas fa-save"></i> Guardar Todo el Lote
                </button>
            </div>
        </div>
        `}

        <div class="card mt-4">
            <h3>Registros del Periodo Actual</h3>
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 50px">Nº</th>
                        <th>Fecha</th>
                        <th>Empleado</th>
                        <th>Reg.</th>
                        <th>Operación</th>
                        <th>Monto</th>
                        <th>TSS</th>
                        <th>Registrado por</th>
                        <th style="width: 100px">Acciones</th>
                    </tr>
                </thead>
                <tbody id="daily-logs-tbody">
                    ${(activePayroll.dailyLogs || []).map((log, index) => {
                        const isAnnulled = log.status === 'anulado';
                        return `
                        <tr style="${isAnnulled ? 'text-decoration: line-through; color: #888; opacity: 0.7; background-color: rgba(0,0,0,0.05);' : ''}">
                            <td>LOG-${log.logNumber || (index + 1)}</td>
                            <td>${log.date}</td>
                            <td>${log.employee} ${isAnnulled ? '<strong>(ANULADO)</strong>' : ''}</td>
                            <td style="font-weight: 500; font-family: monospace;">${log.empReg || '<span class="text-gray">N/A</span>'}</td>
                            <td>${log.op}</td>
                            <td>$${(isAnnulled ? 0 : parseFloat(log.amount)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td>${log.applyTSS === 'si' ? '<span class="status-badge fixed">Sí</span>' : '<span class="status-badge mobile">No</span>'}</td>
                            <td><small>${log.createdBy || 'Sistema'}</small></td>
                            <td>
                                ${!isAnnulled ? `
                                <button class="btn-icon edit" onclick="editDailyLog(${index})" title="Editar">
                                    <i class="fas fa-edit"></i>
                                </button>
                                <button class="btn-icon delete admin-only" onclick="annulDailyLog(${index})" title="Anular">
                                    <i class="fas fa-ban"></i>
                                </button>
                                ` : '<span class="text-gray" style="font-size: 0.8rem;">Anulado</span>'}
                            </td>
                        </tr>
                    `}).join('')}
                    ${(!activePayroll.dailyLogs || activePayroll.dailyLogs.length === 0) ? '<tr><td colspan="8" style="text-align:center">No hay registros diarios</td></tr>' : ''}
                </tbody>
            </table>
        </div>


        <datalist id="list-op">
            ${state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => `<option value="${o.name}"></option>`).join('')}
        </datalist>
        <datalist id="list-act">
            ${state.activities.map(a => `<option value="${a.name}"></option>`).join('')}
        </datalist>
        `;

    const saveDailyBtn = document.getElementById('save-daily');
    if (saveDailyBtn) saveDailyBtn.onclick = () => {
        const empInputEl = document.getElementById('reg-emp');
        const opInputEl = document.getElementById('reg-op');
        const actInputEl = document.getElementById('reg-act');

        if (empInputEl) empInputEl.style.borderColor = '';
        if (opInputEl) opInputEl.style.borderColor = '';
        if (actInputEl) actInputEl.style.borderColor = '';

        const inputVal = empInputEl ? empInputEl.value.trim() : '';
        const regDate = document.getElementById('reg-date').value;

        // 1. Strict Validation: Input must exactly match a generated option
        const validOptions = window.getVisibleEmployees()
            .filter(e => e.type === 'mobile' && e.active !== false)
            .map(e => `[${e.regNumber}] ${(e.firstName||'')} ${(e.lastName||'')}`.replace(/\\s+/g, ' ').trim());
        if (!inputVal || !validOptions.includes(inputVal)) {
            if (empInputEl) {
                empInputEl.style.borderColor = 'var(--danger)';
                empInputEl.focus();
            }
            alert('Debe rellenar el campo seleccionando un empleado válido de la lista desplegable.');
            return;
        }

        // Extract regNumber from "[123] Name" format if present
        let empReg = null;
        let empName = inputVal;
        if (inputVal.includes('[') && inputVal.includes(']')) {
            const match = inputVal.match(/\[(\d+)\]/);
            if (match) {
                empReg = match[1];
                empName = inputVal.split('] ')[1] || inputVal;
            }
        }

        // Validation: Hire Date & Employee Existence
        const employee = state.employees.find(e => {
            if (empReg) return String(e.regNumber) === String(empReg);
            return `${e.firstName} ${e.lastName}` === empName;
        });
        
        if (!employee) {
            if (empInputEl) {
                empInputEl.style.borderColor = 'var(--danger)';
                empInputEl.focus();
            }
            alert(`El empleado "${inputVal}" no existe. Debe seleccionar un empleado válido de la lista.`);
            return;
        }

        if (employee.hireDate && regDate < employee.hireDate) {
            alert(`No se puede registrar labor antes de la fecha de ingreso del empleado(${employee.hireDate})`);
            return;
        }

        // Validation: Payroll Date Range
        const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
        const bounds = getPayrollBounds(activePayroll.id);
        if (bounds && (regDate < bounds.min || regDate > bounds.max)) {
            alert(`La fecha debe estar dentro del rango de la nómina abierta (${bounds.min} a ${bounds.max})`);
            return;
        }

        const opVal = opInputEl ? opInputEl.value.trim() : '';
        const actVal = actInputEl ? actInputEl.value.trim() : '';

        const validOps = state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => o.name);
        const validActs = state.activities.map(a => a.name);

        if (opVal && !validOps.includes(opVal)) {
            if (opInputEl) {
                opInputEl.style.borderColor = 'var(--danger)';
                opInputEl.focus();
            }
            alert('Debe seleccionar una operación válida de la lista desplegable.');
            return;
        }

        if (actVal && !validActs.includes(actVal)) {
            if (actInputEl) {
                actInputEl.style.borderColor = 'var(--danger)';
                actInputEl.focus();
            }
            alert('Debe seleccionar una actividad válida de la lista desplegable.');
            return;
        }

        const log = {
            id: Date.now().toString(36) + Math.random().toString(36).substring(2),
            date: regDate,
            employee: empName.trim(),
            empReg: employee ? employee.regNumber : null,
            op: opVal.trim(),
            act: actVal.trim(),
            amount: document.getElementById('reg-amount').value,
            applyTSS: document.getElementById('reg-tss').value,
            createdAt: new Date().toISOString(),
            createdBy: window.globalState.globalUser ? window.globalState.globalUser.name : (window.globalState.currentUser?.name || 'Desconocido'),
            modifiedAt: null,
            modifiedBy: null,
            modifyCount: 0
        };

        if (log.employee && log.amount) {
            if (!activePayroll.dailyLogs) activePayroll.dailyLogs = [];

            // Check for duplicates
            const isDuplicate = activePayroll.dailyLogs.find(l => {
                if (log.empReg && l.empReg) {
                    return String(l.empReg) === String(log.empReg) && l.date === log.date;
                }
                return l.employee === log.employee && l.date === log.date;
            });
            if (isDuplicate) {
                alert(`Atención: El empleado ${log.employee} ya tiene un salario digitado para el día ${log.date}.`);
                return;
            }

            const nextLogNum = activePayroll.dailyLogs.length > 0 ? Math.max(0, ...activePayroll.dailyLogs.map(l => parseInt(l.logNumber) || 0)) + 1 : 1;
            log.logNumber = nextLogNum;
            activePayroll.dailyLogs.push(log);
            saveState();
            renderSection('daily-registration');
        }
    };

    const deptSelect = document.getElementById('reg-dept');
    if (deptSelect) deptSelect.onchange = () => {
        const selectedDept = deptSelect.value;
        const filteredEmps = window.getVisibleEmployees().filter(e =>
            e.type === 'mobile' && e.active !== false && (selectedDept === 'all' || e.department === selectedDept)
        );
        // Update the datalist for the searchable input
        const datalist = document.getElementById('list-emp-search');
        if (datalist) {
            datalist.innerHTML = filteredEmps.map(e =>
                `<option value="${`[${e.regNumber}] ${(e.firstName||'')} ${(e.lastName||'')}`.replace(/\\s+/g, ' ').trim()}"></option>`
            ).join('');
        }
        const regEmpInput = document.getElementById('reg-emp');
        if (regEmpInput) {
            regEmpInput.value = '';
            const rows = document.querySelectorAll('#daily-logs-tbody tr');
            rows.forEach(row => row.style.display = '');
        }
    };

    const regEmpInput = document.getElementById('reg-emp');
    if (regEmpInput) {
        const checkEmpValidity = () => {
            const val = regEmpInput.value.trim();
            if (!val) {
                // Empty: clear any error, no validation needed until save
                regEmpInput.style.borderColor = '';
                regEmpInput.style.boxShadow = '';
                regEmpInput.title = '';
                return;
            }
            const options = window.getVisibleEmployees()
                .filter(e => e.type === 'mobile' && e.active !== false)
                .map(e => `[${e.regNumber}] ${(e.firstName||'')} ${(e.lastName||'')}`.replace(/\\s+/g, ' ').trim());
            const isValid = options.includes(val);
            if (isValid) {
                regEmpInput.style.borderColor = 'var(--success, #22c55e)';
                regEmpInput.style.boxShadow = '';
                regEmpInput.title = '';
            } else {
                regEmpInput.style.borderColor = 'var(--danger)';
                regEmpInput.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.3)';
                regEmpInput.title = 'Seleccione un empleado válido de la lista';
            }

            // Filter the log table below
            let empFilter = val;
            if (val.includes('[') && val.includes(']')) {
                empFilter = val.split('] ')[1] || val;
            }
            const filter = empFilter.toLowerCase().trim();
            const rows = document.querySelectorAll('#daily-logs-tbody tr');
            rows.forEach(row => {
                if (row.cells.length > 2) {
                    const empName = row.cells[2].textContent.toLowerCase();
                    const empReg = row.cells[3].textContent.toLowerCase();
                    row.style.display = (empName.includes(filter) || empReg.includes(filter)) ? '' : 'none';
                }
            });
        };

        // Check on every keystroke AND when datalist selection completes
        regEmpInput.oninput = checkEmpValidity;
        regEmpInput.onchange = checkEmpValidity;

        // On blur: only show error (no forced focus — save button is the real gate)
        regEmpInput.onblur = () => {
            const val = regEmpInput.value.trim();
            if (!val) return;
            const options = window.getVisibleEmployees()
                .filter(e => e.type === 'mobile' && e.active !== false)
                .map(e => `[${e.regNumber}] ${(e.firstName||'')} ${(e.lastName||'')}`.replace(/\\s+/g, ' ').trim());
            if (!options.includes(val)) {
                regEmpInput.style.borderColor = 'var(--danger)';
                regEmpInput.style.boxShadow = '0 0 0 2px rgba(239,68,68,0.3)';
            }
        };
    }

    // Auto-populate amount based on activity
    const regActInput = document.getElementById('reg-act');
    const regAmountInput = document.getElementById('reg-amount');
    if (regActInput && regAmountInput) {
        regActInput.oninput = () => {
            const val = regActInput.value.trim();
            const activity = state.activities.find(a => a.name === val);
            if (activity && activity.dailySalary) {
                regAmountInput.value = activity.dailySalary;
            }
        };
    }
};

// --- Module: ISR / Impuestos ---
const renderISR = (container) => {
    container.innerHTML = `
        <div class="header-action">
            <h1>Gestión de ISR (Impuesto Sobre la Renta)</h1>
            <p class="text-gray">Active o desactive la retención de ISR para cada empleado. El sistema calculará el impuesto automáticamente solo para los marcados.</p>
        </div>
        
        <div class="card mt-4">
            <div class="search-box mb-4">
                <input type="text" id="isr-search" class="form-control" placeholder="Buscar empleado por nombre o cédula..." oninput="filterISRTable(this.value)">
            </div>
            
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Empleado</th>
                        <th>Cédula</th>
                        <th>Departamento</th>
                        <th>Tipo</th>
                        <th>Salario Base</th>
                        <th style="text-align: center">¿Aplica ISR?</th>
                    </tr>
                </thead>
                <tbody id="isr-tbody">
                    ${window.getVisibleEmployees().filter(e => e.active !== false).map(emp => `
                        <tr>
                            <td><strong>${emp.firstName} ${emp.lastName}</strong></td>
                            <td>${emp.idNumber || '-'}</td>
                            <td>${emp.department || '-'}</td>
                            <td>${emp.type === 'fixed' ? 'Fijo' : 'Móvil'}</td>
                            <td>$${(parseFloat(emp.salary) || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                            <td style="text-align: center">
                                <label class="switch">
                                    <input type="checkbox" ${emp.applyISR !== false ? 'checked' : ''} 
                                           onchange="window.toggleISRStatus('${emp.idNumber}')">
                                    <span class="slider round"></span>
                                </label>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;
};

window.toggleISRStatus = (idNumber) => {
    const emp = state.employees.find(e => e.idNumber === idNumber);
    if (emp) {
        emp.applyISR = (emp.applyISR === false) ? true : false;
        saveState();
        // Notification for user
        const statusStr = emp.applyISR ? 'activado' : 'desactivado';
        console.log(`ISR ${statusStr} para ${emp.firstName}`);
    }
};

window.filterISRTable = (query) => {
    const q = query.toLowerCase();
    const rows = document.querySelectorAll('#isr-tbody tr');
    rows.forEach(row => {
        const text = row.innerText.toLowerCase();
        row.style.display = text.includes(q) ? '' : 'none';
    });
};

window.updateBatchAmount = (actName) => {
    const activity = state.activities.find(a => a.name === actName);
    if (activity && activity.dailySalary) {
        // We don't have a batch amount input, but maybe we should or it applies to rows
    }
};

window.renderBulkTable = () => {
    const dept = document.getElementById('bulk-dept').value;
    const date = document.getElementById('bulk-date').value;
    const tbody = document.getElementById('bulk-tbody');

    if (!dept) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center" class="text-gray">Seleccione un departamento</td></tr>';
        return;
    }

    const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];

    const emps = window.getVisibleEmployees(activePayroll?.periodType)
        .filter(e => e.type === 'mobile' && e.active !== false && e.department === dept)
        .sort((a, b) => {
            const nameA = `${a.firstName || ''} ${a.lastName || ''}`.trim().toLowerCase();
            const nameB = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
            return nameA.localeCompare(nameB);
        });

    if (emps.length === 0) {
        tbody.innerHTML = '<tr><td colspan="7" style="text-align:center" class="text-gray">No hay empleados móviles en este departamento</td></tr>';
        return;
    }

    tbody.innerHTML = emps.map(e => {
        const fullName = `${e.firstName || ''} ${e.lastName || ''}`.replace(/\s+/g, ' ').trim();
        const hasLog = (activePayroll.dailyLogs || []).some(l => (l.empReg && e.regNumber ? String(l.empReg) === String(e.regNumber) : l.employee === fullName) && l.date === date && l.status !== 'anulado');

        // Get pre-selected activity amount
        let defaultAmount = '';
        if (e.activity) {
            const activity = state.activities.find(a => a.name === e.activity);
            if (activity && activity.dailySalary) {
                defaultAmount = activity.dailySalary;
            }
        }

        return `
            <tr data-emp="${fullName}" data-reg="${e.regNumber || ''}" class="${hasLog ? 'duplicate-row' : ''}">
                        <td style="text-align: center;">
                            <input type="checkbox" class="bulk-row-checkbox">
                        </td>
                        <td style="font-weight: 500;">
                            ${fullName}
                            ${hasLog ? '<br><small class="text-danger"><i class="fas fa-exclamation-triangle"></i> Ya tiene registro hoy</small>' : ''}
                        </td>
                        <td><input list="list-op" class="form-control bulk-op" value="${e.operation || ''}"></td>
                        <td><input list="list-act" class="form-control bulk-act" value="${e.activity || ''}" oninput="updateRowAmount(this)"></td>
                        <td><input type="number" class="form-control bulk-amt" value="${defaultAmount}" placeholder="0.00"></td>
                        <td>
                            <select class="form-control bulk-tss">
                                <option value="no">No</option>
                                <option value="si">Sí</option>
                            </select>
                        </td>
                        <td>
                            <button class="btn-icon delete" onclick="this.closest('tr').remove()" title="Quitar del lote">
                                <i class="fas fa-times"></i>
                            </button>
                        </td>
                    </tr>
            `;
    }).join('');
};

window.updateRowAmount = (input) => {
    const actName = input.value;
    const targetRow = input.closest('tr');
    const amtInput = targetRow.querySelector('.bulk-amt');
    const activity = state.activities.find(a => a.name === actName);
    if (activity && activity.dailySalary) {
        amtInput.value = activity.dailySalary;
    }
};

window.toggleAllBulkRows = (checked) => {
    document.querySelectorAll('.bulk-row-checkbox').forEach(cb => {
        cb.checked = checked;
    });
};

window.removeSelectedBulkRows = () => {
    const rows = document.querySelectorAll('#bulk-tbody tr');
    let removed = 0;
    rows.forEach(row => {
        const cb = row.querySelector('.bulk-row-checkbox');
        if (cb && cb.checked) {
            row.remove();
            removed++;
        }
    });
    if (removed > 0) {
        const selectAllCb = document.getElementById('bulk-select-all');
        if (selectAllCb) selectAllCb.checked = false;
    }
};

window.applyBatchToAll = () => {
    const op = document.getElementById('batch-op').value;
    const act = document.getElementById('batch-act').value;
    const tss = document.getElementById('batch-tss').value;
    const activity = state.activities.find(a => a.name === act);

    document.querySelectorAll('#bulk-tbody tr').forEach(row => {
        const opInput = row.querySelector('.bulk-op');
        if (!opInput) return; // Skip placeholder

        if (op) opInput.value = op;
        if (act) {
            row.querySelector('.bulk-act').value = act;
            if (activity && activity.dailySalary) {
                row.querySelector('.bulk-amt').value = activity.dailySalary;
            }
        }
        if (tss) row.querySelector('.bulk-tss').value = tss;
    });
};

window.saveBulkLogs = () => {
    const date = document.getElementById('bulk-date').value;

    // Validation: Payroll Date Range
    const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
    const bounds = getPayrollBounds(activePayroll.id);
    if (bounds && (date < bounds.min || date > bounds.max)) {
        alert(`La fecha debe estar dentro del rango de la nómina abierta (${bounds.min} a ${bounds.max})`);
        return;
    }

    const rows = document.querySelectorAll('#bulk-tbody tr');
    const logsToAdd = [];
    let duplicates = 0;

    const validOps = state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => o.name);
    const validActs = state.activities.map(a => a.name);

    try {
        rows.forEach(row => {
            const emp = row.getAttribute('data-emp');
            const empReg = row.getAttribute('data-reg');
            if (!emp) return; // Skip placeholder

            const opInput = row.querySelector('.bulk-op');
            const actInput = row.querySelector('.bulk-act');
            
            // Reset border colors
            opInput.style.borderColor = '';
            actInput.style.borderColor = '';

            const op = opInput.value.trim();
            const act = actInput.value.trim();
            const amt = row.querySelector('.bulk-amt').value;
            const tss = row.querySelector('.bulk-tss').value;

            // Strict Validation for Operation and Activity
            if (op && !validOps.includes(op)) {
                opInput.style.borderColor = 'var(--danger)';
                opInput.focus();
                alert(`La operación "${op}" para el empleado ${emp} no es válida. Debe seleccionarla de la lista.`);
                throw new Error('Validation failed');
            }
            if (act && !validActs.includes(act)) {
                actInput.style.borderColor = 'var(--danger)';
                actInput.focus();
                alert(`La actividad "${act}" para el empleado ${emp} no es válida. Debe seleccionarla de la lista.`);
                throw new Error('Validation failed');
            }

            if (emp && amt) {
                if (!op) {
                    opInput.style.borderColor = 'var(--danger)';
                    opInput.focus();
                    alert(`El empleado ${emp} no tiene una operación asignada. Debe asignarle una operación para poder registrarlo.`);
                    throw new Error('Validation failed');
                }
                if (!act) {
                    actInput.style.borderColor = 'var(--danger)';
                    actInput.focus();
                    alert(`El empleado ${emp} no tiene una actividad asignada. Debe asignarle una actividad para poder registrarlo.`);
                    throw new Error('Validation failed');
                }
                // Final check for duplicates in state
                const exists = (activePayroll.dailyLogs || []).some(l => (l.empReg && empReg ? l.empReg == empReg : l.employee === emp) && l.date === date && l.status !== 'anulado');
                if (exists) {
                    duplicates++;
                } else {
                    logsToAdd.push({
                        id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                        date,
                        employee: emp,
                        empReg: empReg,
                        op,
                        act,
                        amount: amt,
                        applyTSS: tss,
                        createdBy: window.globalState.currentUser?.name || 'Desconocido'
                    });
                }
            }
        });
    } catch (e) {
        if (e.message === 'Validation failed') return;
        throw e;
    }

    if (logsToAdd.length === 0) {
        alert("No hay registros válidos para guardar o todos son duplicados.");
        return;
    }

    if (duplicates > 0) {
        if (!confirm(`${duplicates} empleados ya tenían registros para esta fecha y fueron ignorados. ¿Desea guardar el resto? `)) return;
    }

    if (!activePayroll.dailyLogs) activePayroll.dailyLogs = [];

    let nextLogNum = activePayroll.dailyLogs.length > 0 ? Math.max(0, ...activePayroll.dailyLogs.map(l => parseInt(l.logNumber) || 0)) + 1 : 1;
    logsToAdd.forEach(l => {
        l.logNumber = nextLogNum;
        nextLogNum++;
    });

    activePayroll.dailyLogs.push(...logsToAdd);
    saveState();
    alert(`Se han guardado ${logsToAdd.length} registros exitosamente.`);
    renderSection('daily-registration');
};

// --- Module: Closing ---
const showPayrollClosingOverlay = (payrollName) => {
    let overlay = document.getElementById('payroll-closing-overlay');
    if (!overlay) {
        overlay = document.createElement('div');
        overlay.id = 'payroll-closing-overlay';
        overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(15,23,42,0.88);backdrop-filter:blur(4px);color:#fff;display:flex;flex-direction:column;justify-content:center;align-items:center;z-index:999999;text-align:center;padding:24px;';
        document.body.appendChild(overlay);
    }
    overlay.innerHTML = `
        <i class="fas fa-lock fa-spin" style="font-size:3rem;margin-bottom:20px;color:#3b82f6;"></i>
        <h2 style="margin:0;font-size:1.5rem;font-weight:600;">Cerrando nómina...</h2>
        <p style="margin-top:10px;color:#cbd5e1;font-size:1rem;max-width:460px;">
            Guardando <strong>${payrollName || 'la nómina'}</strong> en el historial y actualizando el sistema.<br>
            Por favor espere y <strong>no cambie de pantalla ni cierre esta ventana</strong>.
        </p>
    `;
    overlay.style.display = 'flex';
};

const hidePayrollClosingOverlay = () => {
    const overlay = document.getElementById('payroll-closing-overlay');
    if (overlay) {
        overlay.remove();
    }
};

const escapeHtmlText = (str) => String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const getPayrollClosingEmployees = (targetPayroll) => {
    const target = (targetPayroll?.periodType || '').trim().toLowerCase();
    return (state.employees || []).filter(emp => {
        if (!emp || emp.active === false) return false;
        if (!window.hasDepartmentAccess(emp.department)) return false;
        if (target) {
            const freq = (emp.payrollFrequency || '').trim().toLowerCase();
            if (target === 'bisemanal') {
                return freq === 'bisemanal' || freq === '';
            }
            return freq === target;
        }
        return true;
    });
};

const getPayrollNegativeBalances = (targetPayroll) => {
    if (!targetPayroll) return [];
    const employees = getPayrollClosingEmployees(targetPayroll);
    const negatives = [];

    employees.forEach(emp => {
        const res = calculateEmployeePayrollData(emp, targetPayroll);
        const net = parseFloat(res.net) || 0;
        if (net < -0.005) {
            const disc = parseFloat(res.disc) || 0;
            const fixedDisc = parseFloat(res.fixedDisc) || 0;
            const tss = parseFloat(res.tss) || 0;
            const isr = parseFloat(res.isr) || 0;
            const brute = parseFloat(res.brute) || 0;

            let reason = 'Deducciones mayores al salario bruto';
            if (disc > 0 && fixedDisc > 0) {
                reason = 'Descuento en nómina y descuento fijo';
            } else if (disc > 0) {
                reason = 'Descuento en nómina (préstamo / CxC)';
            } else if (fixedDisc > 0) {
                reason = 'Descuento fijo adicional';
            } else if (isr > 0) {
                reason = 'Retención de ISR mayor al ingreso';
            }

            negatives.push({
                regNumber: emp.regNumber || '-',
                fullName: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Empleado sin nombre',
                idNumber: emp.idNumber || '-',
                dept: emp.department || 'Sin departamento',
                brute,
                disc,
                fixedDisc,
                totalDisc: disc + fixedDisc,
                tss,
                isr,
                net,
                reason
            });
        }
    });

    return negatives.sort((a, b) => a.net - b.net);
};

const showNegativeBalanceBlockingModal = (targetPayroll, negativeEmployees) => {
    const fmtMoney = (val) => {
        const num = parseFloat(val) || 0;
        const absStr = Math.abs(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        return num < 0 ? `-$${absStr}` : `$${absStr}`;
    };

    const count = negativeEmployees.length;
    const rowsHtml = negativeEmployees.map(item => `
        <tr>
            <td>${escapeHtmlText(item.regNumber)}</td>
            <td>
                <div style="font-weight: 600;">${escapeHtmlText(item.fullName)}</div>
                <small style="color: var(--text-secondary);">${escapeHtmlText(item.dept)}</small>
            </td>
            <td class="td-numeric">${fmtMoney(item.brute)}</td>
            <td class="td-numeric" style="color: var(--warning);">${fmtMoney(item.totalDisc)}</td>
            <td class="td-numeric" style="color: var(--danger); font-weight: 700;">${fmtMoney(item.net)}</td>
            <td><small>${escapeHtmlText(item.reason)}</small></td>
        </tr>
    `).join('');

    const bodyHtml = `
        <div style="background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.45); border-radius: 8px; padding: 14px; margin-bottom: 16px;">
            <div style="display: flex; align-items: flex-start; gap: 10px;">
                <i class="fas fa-exclamation-triangle" style="color: var(--danger); font-size: 1.35rem; margin-top: 2px;"></i>
                <div>
                    <div style="font-weight: 700; color: #fca5a5; margin-bottom: 4px;">
                        Cierre de nómina bloqueado por saldo negativo
                    </div>
                    <p style="margin: 0; font-size: 0.92rem; line-height: 1.45; color: var(--text-primary);">
                        No se puede cerrar la nómina <strong>"${escapeHtmlText(targetPayroll?.name || 'Sin nombre')}"</strong> porque
                        <strong>${count === 1 ? '1 empleado tiene saldo negativo' : `${count} empleados tienen saldo negativo`}</strong>
                        debido a un descuento en nómina superior a sus ingresos del periodo.
                    </p>
                </div>
            </div>
        </div>

        <div style="max-height: 290px; overflow-y: auto; border: 1px solid var(--border-color); border-radius: 8px; margin-bottom: 14px;">
            <table class="data-table" style="margin: 0; font-size: 0.86rem;">
                <thead>
                    <tr>
                        <th>Nº Emp.</th>
                        <th>Empleado / Depto.</th>
                        <th class="text-right">Bruto</th>
                        <th class="text-right">Descuentos</th>
                        <th class="text-right">Total a Cobrar</th>
                        <th>Motivo</th>
                    </tr>
                </thead>
                <tbody>
                    ${rowsHtml}
                </tbody>
            </table>
        </div>

        <p style="margin: 0; font-size: 0.88rem; color: var(--text-secondary); line-height: 1.45;">
            <i class="fas fa-info-circle" style="color: var(--accent-color);"></i>
            Para poder cerrar la nómina, ajuste o pause el descuento del empleado en el módulo <strong>Descuentos</strong>
            (o el <strong>Descuento Fijo</strong> en la ficha del empleado) o verifique sus registros diarios para que el <strong>Total a Cobrar</strong> no sea negativo.
        </p>
    `;

    const currentUser = window.globalState?.currentUser;
    const canAccessDiscounts = !currentUser || currentUser.role === 'admin' || !currentUser.allowedModules || currentUser.allowedModules.includes('discounts');

    showModal('No se puede cerrar la nómina', bodyHtml, () => {
        hideModal();
        if (canAccessDiscounts) {
            window.switchSection('discounts');
        }
    });

    const modalContent = document.querySelector('#modal-container .modal-content');
    if (modalContent) modalContent.style.maxWidth = '760px';

    const confirmBtn = document.getElementById('modal-confirm-btn');
    const cancelBtn = document.getElementById('modal-cancel-btn');
    if (confirmBtn) {
        if (canAccessDiscounts) {
            confirmBtn.style.display = '';
            confirmBtn.innerText = 'Ir a Descuentos';
        } else {
            confirmBtn.style.display = 'none';
        }
    }
    if (cancelBtn) {
        cancelBtn.innerText = 'Entendido';
    }
};

const renderClosing = (container) => {
    let html = `
            <div class="header-action">
                <h1>Cierre de Nómina</h1>
            </div>
        `;

    if (!state.activePayrolls || state.activePayrolls.length === 0) {
        html += `
            <div class="card mt-4" style="text-align: center; padding: 40px;">
                <i class="fas fa-check-circle" style="font-size: 48px; color: var(--success); margin-bottom: 20px;"></i>
                <h2>No hay ninguna nómina abierta actualmente.</h2>
                <p class="text-gray">Puede abrir una nueva nómina desde la sección de "Abrir Nómina".</p>
            </div>
        `;
    } else {
        html += `
            <div class="card mt-4">
                <p>Al cerrar la nómina, los registros del periodo quedarán bloqueados y pasarán al historial.</p>
                <div style="display: flex; flex-direction: column; gap: 15px; margin-top: 20px;">
        `;

        state.activePayrolls.forEach(payroll => {
            const negativeEmployees = getPayrollNegativeBalances(payroll);
            const hasNegatives = negativeEmployees.length > 0;
            const previewNames = negativeEmployees
                .slice(0, 3)
                .map(n => `${escapeHtmlText(n.fullName)} (-$${Math.abs(n.net).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })})`)
                .join(', ');
            const extraCount = negativeEmployees.length > 3 ? ` y ${negativeEmployees.length - 3} más` : '';

            html += `
                <div style="border: 1px solid ${hasNegatives ? 'rgba(239, 68, 68, 0.5)' : 'var(--border-color)'}; padding: 15px; border-radius: 8px; background: rgba(0, 0, 0, 0.2);">
                    <div style="display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 15px;">
                        <div>
                            <h3 style="margin: 0; color: var(--text-main);">${escapeHtmlText(payroll.name)}</h3>
                            <p style="margin: 5px 0 0 0; color: var(--text-light); font-size: 0.9em;">Periodo: ${escapeHtmlText(payroll.periodType)} | Inicio: ${escapeHtmlText(payroll.startDate)} | Registros: ${payroll.dailyLogs ? payroll.dailyLogs.filter(l => l.status !== 'anulado').length : 0}</p>
                        </div>
                        <div style="display: flex; gap: 10px;">
                            <button class="btn btn-danger close-payroll-btn" data-id="${payroll.id}">
                                <i class="fas fa-lock"></i> Cerrar Nómina
                            </button>
                            <button class="btn btn-secondary delete-open-payroll-btn" data-id="${payroll.id}" style="background-color: #f8d7da; color: #721c24; border: 1px solid #f5c6cb;">
                                <i class="fas fa-trash-alt"></i> Descartar
                            </button>
                        </div>
                    </div>
                    ${hasNegatives ? `
                        <div style="margin-top: 12px; padding: 10px 12px; border-radius: 6px; background: rgba(239, 68, 68, 0.12); border: 1px solid rgba(239, 68, 68, 0.35); display: flex; justify-content: space-between; align-items: center; flex-wrap: wrap; gap: 10px; font-size: 0.88rem;">
                            <div style="color: #fca5a5;">
                                <i class="fas fa-ban" style="margin-right: 6px; color: var(--danger);"></i>
                                <strong>No se puede cerrar:</strong> ${negativeEmployees.length === 1 ? '1 empleado tiene' : `${negativeEmployees.length} empleados tienen`} saldo negativo por descuento en nómina (${previewNames}${extraCount}).
                            </div>
                            <button type="button" class="btn btn-sm btn-secondary view-negative-balances-btn" data-id="${payroll.id}" style="border: 1px solid rgba(239, 68, 68, 0.45); color: #fca5a5;">
                                <i class="fas fa-list"></i> Ver detalle
                            </button>
                        </div>
                    ` : ''}
                </div>
            `;
        });

        html += `
                </div>
            </div>
        `;
    }

    html += `
            <div class="mt-5">
                    <h2 class="mb-4"><i class="fas fa-history"></i> Historial de Nóminas Cerradas</h2>
                    <div class="card">
                        <table class="data-table">
                            <thead>
                                <tr>
                                    <th style="width: 50px">Nº</th>
                                    <th>Nombre de la Nómina</th>
                                    <th>Periodo</th>
                                    <th>Fecha de Cierre</th>
                                    <th>Cerrado por</th>
                                    <th style="text-align: center">Acciones</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${state.payrollHistory.length > 0 ?
            state.payrollHistory.slice().reverse().map((run, i) => `
                                        <tr>
                                            <td>PN-${run.payrollNumber || (state.payrollHistory.length - i)}</td>
                                            <td style="font-weight: 500">${run.payrollName || run.name || 'Sin nombre'}</td>
                                            <td>${run.periodStart} al ${run.periodEnd}</td>
                                            <td>${new Date(run.closedAt).toLocaleString()}</td>
                                            <td><small>${run.closedBy || 'Sistema'}</small></td>
                                            <td style="text-align: center">
                                                <button class="btn btn-sm btn-secondary" onclick="window.viewHistoricalPayroll(${state.payrollHistory.length - 1 - i})">
                                                    <i class="fas fa-eye"></i> Consultar
                                                </button>
                                                <button class="btn btn-sm btn-primary" onclick="window.printHistoricalPayroll(${state.payrollHistory.length - 1 - i})">
                                                    <i class="fas fa-print"></i> Imprimir
                                                </button>
                                            </td>
                                        </tr>
                                    `).join('') :
            '<tr><td colspan="6" style="text-align: center; padding: 20px;">No hay nóminas cerradas en el historial.</td></tr>'
        }
                            </tbody>
                        </table>
                    </div>
                </div>
            `;

    container.innerHTML = html;

    if (state.activePayrolls && state.activePayrolls.length > 0) {
        const viewNegBtns = document.querySelectorAll('.view-negative-balances-btn');
        viewNegBtns.forEach(btn => {
            btn.onclick = () => {
                const targetId = btn.getAttribute('data-id');
                const targetPayroll = state.activePayrolls.find(p => String(p.id) === String(targetId));
                if (!targetPayroll) return;
                const negativeEmployees = getPayrollNegativeBalances(targetPayroll);
                if (negativeEmployees.length > 0) {
                    showNegativeBalanceBlockingModal(targetPayroll, negativeEmployees);
                } else {
                    renderSection('closing');
                }
            };
        });

        const closeBtns = document.querySelectorAll('.close-payroll-btn');
        closeBtns.forEach(btn => {
            btn.onclick = async () => {
                if (window._isClosingPayroll) return;

                const targetId = btn.getAttribute('data-id');
                const targetPayroll = state.activePayrolls.find(p => String(p.id) === String(targetId));
                if (!targetPayroll) {
                    renderSection('closing');
                    return;
                }

                // Block closing if any employee has a negative balance due to payroll deductions
                const negativeEmployees = getPayrollNegativeBalances(targetPayroll);
                if (negativeEmployees.length > 0) {
                    showNegativeBalanceBlockingModal(targetPayroll, negativeEmployees);
                    return;
                }

                if (!confirm(`¿Está seguro que desea cerrar la nómina "${targetPayroll.name}"? Los montos calculados se guardarán en el historial para fines de Regalía Pascual.`)) {
                    return;
                }

                window._isClosingPayroll = true;
                const allActionBtns = container.querySelectorAll('.close-payroll-btn, .delete-open-payroll-btn');
                allActionBtns.forEach(b => { b.disabled = true; });
                btn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Cerrando...';

                const beforeUnloadHandler = (e) => {
                    e.preventDefault();
                    e.returnValue = 'El cierre de nómina está en proceso. Por favor espere a que termine.';
                    return e.returnValue;
                };
                window.addEventListener('beforeunload', beforeUnloadHandler);
                showPayrollClosingOverlay(targetPayroll.name);

                try {
                    const bounds = getPayrollBounds(targetId);
                    if (!bounds) throw new Error("No se pudieron calcular los límites del periodo.");

                    const snapshot = {
                        id: Date.now(),
                        sourcePayrollId: String(targetPayroll.id),
                        payrollName: targetPayroll.name || "Nómina sin nombre",
                        payrollNumber: state.payrollHistory.length > 0 ? Math.max(0, ...state.payrollHistory.map(h => parseInt(h.payrollNumber) || 0)) + 1 : 1,
                        periodType: targetPayroll.periodType,
                        periodStart: bounds.min,
                        periodEnd: bounds.max,
                        closedAt: new Date().toISOString(),
                        closedBy: window.globalState.currentUser?.name || 'Desconocido',
                        dailyLogs: [...(targetPayroll.dailyLogs || [])],
                        results: getPayrollClosingEmployees(targetPayroll).map(emp => {
                            try {
                                const res = calculateEmployeePayrollData(emp, targetPayroll);
                                return {
                                    idNumber: emp.idNumber,
                                    regNumber: emp.regNumber || '',
                                    fullName: `${emp.firstName} ${emp.lastName} `,
                                    type: emp.type,
                                    dept: emp.department,
                                    activity: emp.activity || '-',
                                    operation: emp.operation || 'Sin Cuenta',
                                    base: res.base || 0,
                                    incentives: res.inc || 0,
                                    overtime: res.ot || 0,
                                    christmas: res.chr || 0,
                                    brute: res.brute || 0,
                                    tss: res.tss || 0,
                                    isr: res.isr || 0,
                                    disc: res.disc || 0,
                                    fixedDisc: res.fixedDisc || 0,
                                    net: res.net || 0,
                                    daysPaid: res.daysPaid || 0,
                                    vacations: res.vacations || 0,
                                    paymentMethod: emp.paymentMethod || 'cash'
                                };
                            } catch (err) {
                                console.error(`Error calculando empleado ${emp.firstName}: `, err);
                                throw new Error(`Error en empleado ${emp.firstName} ${emp.lastName}: ${err.message} `);
                            }
                        })
                    };

                    // Secondary safeguard: never allow closing if any snapshot result has a negative balance
                    const negativeSnapshotResults = snapshot.results.filter(r => (parseFloat(r.net) || 0) < -0.005);
                    if (negativeSnapshotResults.length > 0) {
                        const affectedList = negativeSnapshotResults
                            .map(r => `${(r.fullName || 'Empleado').trim()} (-$${Math.abs(parseFloat(r.net) || 0).toFixed(2)})`)
                            .join(', ');
                        throw new Error(`No se puede cerrar la nómina porque existen empleados con saldo negativo por descuento en nómina: ${affectedList}`);
                    }

                    // Calculate Loan Deductions on a deep clone so local state is never mutated if close fails or aborts
                    const simulatedDiscounts = JSON.parse(JSON.stringify(state.discounts || []));
                    const loanUpdates = [];
                    snapshot.results.forEach(res => {
                        if (res.disc > 0) {
                            const empLoans = simulatedDiscounts.filter(d => {
                                if (d.empReg && res.regNumber) return String(d.empReg) === String(res.regNumber);
                                const dName = normalizeName(d.employeeName);
                                const resName = normalizeName(res.fullName);
                                return dName === resName;
                            });
                            let remainingToDeduct = res.disc;
                            res.loanDeductions = []; // Track which loans were hit

                            for (let loan of empLoans) {
                                if (remainingToDeduct <= 0.005) break;
                                const balance = parseFloat(loan.remainingBalance) || 0;
                                if (balance <= 0) continue;

                                const deductionCap = parseFloat(loan.installment) || balance;
                                const deduction = Math.min(remainingToDeduct, balance, deductionCap);

                                // Ensure loan has an ID if it's old
                                if (!loan.id) loan.id = Date.now() + Math.random().toString(36).substr(2, 9);

                                loan.remainingBalance = Math.max(0, balance - deduction).toFixed(2);
                                remainingToDeduct -= deduction;

                                // Record for history & atomic transaction
                                res.loanDeductions.push({
                                    loanId: loan.id,
                                    amount: deduction
                                });
                                loanUpdates.push({
                                    loanId: loan.id,
                                    amount: deduction,
                                    fallbackName: loan.employeeName
                                });
                            }
                        }
                    });

                    let closeOutcome = 'closed';
                    let existingPayrollNumber = null;

                    if (typeof window.closePayrollAtomically === 'function') {
                        const txResult = await window.closePayrollAtomically({
                            targetPayrollId: targetId,
                            snapshot,
                            loanUpdates,
                            periodEndIso: bounds.max
                        });
                        closeOutcome = txResult.status;
                        existingPayrollNumber = txResult.existingPayrollNumber;
                    } else {
                        // Offline / non-Firebase fallback with duplicate check
                        const normText = (v) => String(v || '').trim().toLowerCase();
                        const duplicateLocal = (state.payrollHistory || []).find(h =>
                            (h.sourcePayrollId && String(h.sourcePayrollId) === String(targetId)) ||
                            (normText(h.payrollName || h.name) === normText(snapshot.payrollName) &&
                                String(h.periodStart || '') === String(snapshot.periodStart || '') &&
                                String(h.periodEnd || '') === String(snapshot.periodEnd || '') &&
                                normText(h.periodType) === normText(snapshot.periodType))
                        );

                        if (duplicateLocal) {
                            closeOutcome = 'already_closed';
                            existingPayrollNumber = duplicateLocal.payrollNumber;
                            state.activePayrolls = state.activePayrolls.filter(p => String(p.id) !== String(targetId));
                            saveState();
                        } else {
                            state.discounts = simulatedDiscounts;
                            state.payrollHistory.push(snapshot);
                            const periodEndObj = new Date(bounds.max + 'T23:59:59');
                            state.employees.forEach(emp => {
                                if (emp.active !== false && emp.terminationDate) {
                                    const termDate = new Date(emp.terminationDate + 'T00:00:00');
                                    if (termDate <= periodEndObj) {
                                        emp.active = false;
                                    }
                                }
                            });
                            state.activePayrolls = state.activePayrolls.filter(p => String(p.id) !== String(targetId));
                            saveState();
                        }
                    }

                    if (String(window.selectedDailyPayrollId) === String(targetId)) {
                        window.selectedDailyPayrollId = null;
                    }

                    window._isClosingPayroll = false;
                    hidePayrollClosingOverlay();
                    window.removeEventListener('beforeunload', beforeUnloadHandler);

                    renderSection('closing');

                    if (closeOutcome === 'already_closed') {
                        alert(`Esta nómina ya había sido cerrada anteriormente en el historial (PN-${existingPayrollNumber || '?'}). Se removió de nóminas abiertas sin duplicar el registro.`);
                    } else if (closeOutcome === 'already_removed') {
                        alert('Esta nómina ya había sido cerrada o eliminada en otra sesión.');
                    } else {
                        alert('Nómina cerrada exitosamente.');
                    }
                } catch (globalErr) {
                    console.error("Error crítico al cerrar nómina:", globalErr);
                    window._isClosingPayroll = false;
                    hidePayrollClosingOverlay();
                    window.removeEventListener('beforeunload', beforeUnloadHandler);
                    renderSection('closing');
                    alert("No se pudo cerrar la nómina. No se guardaron cambios parciales. Error: " + globalErr.message);
                } finally {
                    window._isClosingPayroll = false;
                    hidePayrollClosingOverlay();
                    window.removeEventListener('beforeunload', beforeUnloadHandler);
                }
            };
        });

        const deleteBtns = document.querySelectorAll('.delete-open-payroll-btn');
        deleteBtns.forEach(btn => {
            btn.onclick = () => {
                if (window._isClosingPayroll) return;

                const targetId = btn.getAttribute('data-id');
                const targetPayroll = state.activePayrolls.find(p => String(p.id) === String(targetId));

                if (!targetPayroll) return;

                // Added condition: do not allow deletion if there are records
                if (targetPayroll.dailyLogs && targetPayroll.dailyLogs.length > 0) {
                    alert(`No se puede eliminar la nómina "${targetPayroll.name}" porque ya tiene registros diarios. Debe cerrar la nómina o eliminar los registros individualmente primero.`);
                    return;
                }

                if (confirm(`¿Está TOTALMENTE SEGURO de eliminar la nómina "${targetPayroll.name}"?\n\nEsto borrará todos los registros diarios asociados y no se podrá deshacer.`)) {
                    state.activePayrolls = state.activePayrolls.filter(p => String(p.id) !== String(targetId));
                    if (String(window.selectedDailyPayrollId) === String(targetId)) window.selectedDailyPayrollId = null;

                    saveState();
                    renderSection('closing');
                    alert('Nómina eliminada permanentemente.');
                }
            };
        });
    }
};

window.toggleHistoricalDept = (index, deptName) => {
    if (!window.currentHistoricalFilter) return;
    const idx = window.currentHistoricalFilter.indexOf(deptName);
    if (idx > -1) window.currentHistoricalFilter.splice(idx, 1);
    else window.currentHistoricalFilter.push(deptName);
    window.viewHistoricalPayroll(index);
};

window.selectAllHistoricalDepts = (index, all) => {
    const run = state.payrollHistory[index];
    if (!run) return;
    const allDepts = [...new Set(run.results.map(r => r.dept || 'Sin Departamento'))];
    window.currentHistoricalFilter = all ? allDepts : [];
    window.viewHistoricalPayroll(index);
};

window.viewHistoricalPayroll = (index) => {
    const run = state.payrollHistory[index];
    if (!run) return;

    const allDeptsInRun = [...new Set(run.results.map(r => r.dept || 'Sin Departamento'))];
    if (!window.currentHistoricalFilter || window.lastHistoricalIndex !== index) {
        window.currentHistoricalFilter = [...allDeptsInRun];
        window.lastHistoricalIndex = index;
    }
    const filter = window.currentHistoricalFilter;

    const contentArea = document.getElementById('content-area');

    // Group results by department
    const depts = {};
    run.results.forEach(res => {
        const dName = res.dept || 'Sin Departamento';
        if (!filter.includes(dName)) return;
        if (window.reportOnlyWithPayment && (res.net || 0) <= 0.005) return;
        if (!depts[dName]) depts[dName] = [];
        depts[dName].push(res);
    });

    let reportHtml = '';
    let totalGenBase = 0, totalGenIncentives = 0, totalGenOvertime = 0, totalGenChristmas = 0;
    let totalGenBrute = 0, totalGenTSS = 0, totalGenISR = 0, totalGenDiscounts = 0, totalGenNet = 0;

    Object.keys(depts).forEach(deptName => {
        const deptEmps = depts[deptName].sort((a, b) => {
            const nameA = (a.fullName || '').trim().toLowerCase();
            const nameB = (b.fullName || '').trim().toLowerCase();
            return nameA.localeCompare(nameB);
        });
        let deptBase = 0, deptInc = 0, deptOT = 0, deptChr = 0, deptBrute = 0;
        let deptTSS = 0, deptISR = 0, deptDisc = 0, deptNet = 0;

        const rows = deptEmps.map(res => {
            const fixedD = res.fixedDisc !== undefined ? (res.fixedDisc || 0) : Math.max(0, +((res.brute || 0) - (res.tss || 0) - (res.isr || 0) - (res.disc || 0) - (res.net || 0)).toFixed(2));
            const empTotalDisc = (res.disc || 0) + fixedD;
            deptBase += res.base; deptInc += res.incentives; deptOT += res.overtime; deptChr += res.christmas;
            deptBrute += res.brute; deptTSS += res.tss; deptISR += res.isr; deptDisc += empTotalDisc; deptNet += res.net;

            totalGenBase += res.base; totalGenIncentives += res.incentives; totalGenOvertime += res.overtime; totalGenChristmas += res.christmas;
            totalGenBrute += res.brute; totalGenTSS += res.tss; totalGenISR += res.isr; totalGenDiscounts += empTotalDisc; totalGenNet += res.net;

            return `
                <tr>
                    <td>${res.fullName}</td>
                    <td>${res.idNumber || '-'}</td>
                    <td>${res.type === 'fixed' ? 'Fijo' : 'Móvil'}</td>
                    <td class="td-numeric">$${res.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric">$${res.incentives.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric">$${res.overtime.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric">$${res.christmas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric" style="font-weight: bold">$${res.brute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric">$${res.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric">$${res.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric" style="color: var(--danger)" ${fixedD > 0 && res.disc > 0 ? `title="Préstamos: $${(res.disc || 0).toFixed(2)} | Fijo: $${fixedD.toFixed(2)}"` : (fixedD > 0 ? `title="Descuento Fijo: $${fixedD.toFixed(2)}"` : '')}>$${empTotalDisc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric" style="font-weight: bold; background: rgba(0,255,0,0.05)">$${res.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
            `;
        }).join('');

        reportHtml += `
            <div class="dept-report-section mb-4">
                <h3 class="text-accent" style="border-bottom: 2px solid var(--accent-color); padding-bottom: 5px; margin-bottom: 15px;">Departamento: ${deptName}</h3>
                <table class="data-table">
                    <thead>
                        <tr>
                            <th>Empleado</th>
                            <th>Cédula</th>
                            <th>Tipo</th>
                            <th class="text-right">Sueldo Base</th>
                            <th class="text-right">Incentivos</th>
                            <th class="text-right">Extras</th>
                            <th class="text-right">Navidad</th>
                            <th class="text-right">Total Bruto</th>
                            <th class="text-right">Ret. TSS</th>
                            <th class="text-right">Ret. ISR</th>
                            <th class="text-right">Desc.</th>
                            <th class="text-right">Total a Pagar</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows}
                    </tbody>
                    <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #ddd;">
                        <tr>
                            <td colspan="3" class="text-right">SUBTOTAL ${deptName}:</td>
                            <td class="td-numeric">$${deptBase.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptInc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptOT.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptChr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptBrute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptTSS.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${deptISR.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="color: var(--danger)">$${deptDisc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="font-weight: bold; background: rgba(0,255,0,0.05)">$${deptNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    </tfoot>
                </table>
            </div >
            `;
    });

    contentArea.innerHTML = `
            < div class="header-action no-print" >
            <div style="display: flex; align-items: center; gap: 15px; flex-wrap: wrap;">
                <button class="btn btn-secondary" onclick="renderSection('closing')">
                    <i class="fas fa-arrow-left"></i> Volver
                </button>
                <h1>Consulta de Nómina Histórica</h1>
                
                <div class="multi-select-container no-print ${window.activeDropdownId === 'hist-dept-multi-select' ? 'active' : ''}" id="hist-dept-multi-select">
                    <div class="multi-select-btn" onclick="window.activeDropdownId = window.activeDropdownId === 'hist-dept-multi-select' ? null : 'hist-dept-multi-select'; this.parentElement.classList.toggle('active')">
                        ${filter.length === allDeptsInRun.length ? 'Todos los Departamentos' : (filter.length === 0 ? 'Ningun Departamento' : `${filter.length} Seleccionados`)}
                    </div>
                    <div class="multi-select-content">
                        <div class="multi-select-actions">
                            <span onclick="window.selectAllHistoricalDepts(${index}, true)">Todos</span>
                            <span onclick="window.selectAllHistoricalDepts(${index}, false)">Ninguno</span>
                        </div>
                        ${allDeptsInRun.map(d => `
                            <div class="multi-select-item" onclick="window.toggleHistoricalDept(${index}, '${d}')">
                                <input type="checkbox" ${filter.includes(d) ? 'checked' : ''} onclick="event.stopPropagation(); window.toggleHistoricalDept(${index}, '${d}')">
                                <span>${d}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </div>
            <div class="no-print" style="margin-left: 15px; display: flex; align-items: center;">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 0.9rem;">
                    <input type="checkbox" id="chk-hist-only-with-payment" ${window.reportOnlyWithPayment ? 'checked' : ''} 
                        onchange="window.reportOnlyWithPayment = this.checked; window.viewHistoricalPayroll(${index})">
                    Solo con monto a cobrar
                </label>
            </div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                <button class="btn btn-info" onclick="window.renderMobileDetailedReport(${index})">
                    <i class="fas fa-list-alt"></i> Detalle Labores Móviles
                </button>
                <button class="btn btn-info" onclick="window.renderMobileEmployeeDeptReport(${index})">
                    <i class="fas fa-users"></i> Detalle por Depto/Empleado
                </button>
                <button class="btn btn-primary" onclick="window.renderPaySlips(${index}, null, window.currentHistoricalFilter)">
                    <i class="fas fa-file-invoice-dollar"></i> Imprimir Volantes
                </button>
                <button class="btn btn-primary" onclick="window.renderCashBreakdownReport(document.getElementById('content-area'), ${index})" style="background-color: var(--accent-color);">
                    <i class="fas fa-money-bill-wave"></i> Desglose de Efectivo
                </button>
                <button class="btn btn-primary" onclick="window.renderTransferReport('history_' + ${index}, window.currentHistoricalFilter)" style="background-color: #8b5cf6;">
                    <i class="fas fa-university"></i> Reporte Transferencias
                </button>
                <button class="btn btn-primary" onclick="window.exportPayrollToExcel(${index})" style="background-color: #16a34a;">
                    <i class="fas fa-file-excel"></i> Exportar XLSX
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir Reporte
                </button>
            </div>
        </div >

            <div class="card mt-4 print-area">
                <div style="text-align: center; margin-bottom: 20px;">
                    <h1 style="margin: 0; color: var(--primary);">REPORTE DE NÓMINA</h1>
                    <p style="font-size: 1.2rem; font-weight: 600; margin: 5px 0;">${run.payrollName}</p>
                    <p class="text-gray">Periodo: ${run.periodStart} al ${run.periodEnd} | Cerrado el: ${new Date(run.closedAt).toLocaleString()}</p>
                </div>

                ${reportHtml || '<p style="text-align: center; padding: 40px; color: var(--gray);">No hay datos para mostrar con los filtros seleccionados.</p>'}

                ${reportHtml ? `
            <div class="summary-card mt-4" style="background: var(--primary); color: white; padding: 20px; border-radius: 8px;">
                <h3 style="margin-bottom: 15px; border-bottom: 1px solid rgba(255,255,255,0.2); padding-bottom: 10px;">RESUMEN GENERAL SELECCIONADO</h3>
                <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 15px;">
                    <div>
                        <small style="opacity: 0.8; display: block;">Total Bruto</small>
                        <span style="font-size: 1.2rem; font-weight: bold;">$${totalGenBrute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div>
                        <small style="opacity: 0.8; display: block;">Total Deducciones</small>
                        <span style="font-size: 1.2rem; font-weight: bold;">$${(totalGenTSS + totalGenISR + totalGenDiscounts).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                    <div>
                        <small style="opacity: 0.8; display: block;">Total Neto a Pagar</small>
                        <span style="font-size: 1.4rem; font-weight: 900; color: #4ade80;">$${totalGenNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                    </div>
                </div>
            </div>
            ` : ''}
            </div>
        `;
};

window.printHistoricalPayroll = (index) => {
    window.viewHistoricalPayroll(index);
    setTimeout(() => {
        window.print();
    }, 500);
};

const renderMobileDetailedReport = (historyIndex = null, filterOps = null, filterDept = null, activePayrollId = null) => {
    const isHistorical = historyIndex !== null;
    let run = null;
    if (isHistorical) {
        run = state.payrollHistory[historyIndex];
    } else if (activePayrollId) {
        run = (state.activePayrolls || []).find(p => p.id == activePayrollId);
    } else {
        run = state.activePayroll || (state.activePayrolls && state.activePayrolls[0]);
    }

    if (!run) return;

    const logs = run.dailyLogs || [];
    const allOpsInRun = [...new Set(logs.map(l => l.op))].sort();

    // Manage global filter states
    if (window.lastMobileHistoryIndex !== historyIndex) {
        window.currentMobileFilterOps = [...allOpsInRun];
        window.currentMobileFilterDept = 'all';
        window.lastMobileHistoryIndex = historyIndex;
    }

    if (filterOps !== null) window.currentMobileFilterOps = filterOps;
    if (filterDept !== null) window.currentMobileFilterDept = filterDept;

    filterOps = window.currentMobileFilterOps;
    filterDept = window.currentMobileFilterDept;

    const bounds = isHistorical ? { min: run.periodStart, max: run.periodEnd } : getPayrollBounds(run.id);
    if (!bounds || !bounds.min || !bounds.max) {
        alert("No hay un periodo definido para esta nómina.");
        return;
    }

    // Generate date range
    const dates = [];
    let current = new Date(bounds.min + 'T00:00:00');
    const end = new Date(bounds.max + 'T00:00:00');
    while (current <= end) {
        dates.push(current.toISOString().split('T')[0]);
        current.setDate(current.getDate() + 1);
    }

    const dayNames = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa'];
    const dateHeaders = dates.map(d => {
        const dateObj = new Date(d + 'T00:00:00');
        return { date: d, day: dayNames[dateObj.getDay()] };
    });

    // Group by Operation -> Employee -> Activity
    const grouped = {};
    logs.forEach(log => {
        if (log.status === 'anulado') return;
        // Filter by Operation
        if (!filterOps.includes(log.op)) return;

        // Filter by Department and Access
        const logName = normalizeName(log.employee);
        const empAccess = state.employees.find(e => {
            if (log.empReg && e.regNumber) {
                return String(log.empReg) === String(e.regNumber);
            }
            return normalizeName(`${e.firstName} ${e.lastName}`) === logName;
        });
        if (empAccess && !window.hasDepartmentAccess(empAccess.department)) return;

        if (filterDept && filterDept !== 'all') {
            const dept = empAccess ? empAccess.department : 'Sin clasificar';
            if (dept !== filterDept) return;
        }

        const empReg = log.empReg;
        const empName = (log.employee || '').trim();
        const empKey = empReg ? `REG_${empReg}` : `NAME_${window.normalizeName(empName)}`;

        if (!grouped[log.op]) grouped[log.op] = {};
        if (!grouped[log.op][empKey]) grouped[log.op][empKey] = { name: empName, activities: {} };
        if (!grouped[log.op][empKey].activities[log.act]) grouped[log.op][empKey].activities[log.act] = {};

        grouped[log.op][empKey].activities[log.act][log.date] = (grouped[log.op][empKey].activities[log.act][log.date] || 0) + parseFloat(log.amount);
    });

    const contentArea = document.getElementById('content-area');

    // Window level helpers for toggling operations
    window.toggleMobileReportOp = (op) => {
        const idx = filterOps.indexOf(op);
        if (idx > -1) filterOps.splice(idx, 1);
        else filterOps.push(op);
        renderMobileDetailedReport(historyIndex, filterOps, filterDept, activePayrollId);
    };

    window.selectAllMobileReportOps = (all) => {
        const ops = all ? [...allOpsInRun] : [];
        renderMobileDetailedReport(historyIndex, ops, filterDept, activePayrollId);
    };

    window.changeMobileReportDept = (selectObj) => {
        renderMobileDetailedReport(historyIndex, filterOps, selectObj.value, activePayrollId);
    };

    let html = `
            < div class="header-action no-print" style = "flex-wrap: wrap; gap: 15px;" >
                    <div style="display: flex; gap: 10px; align-items: center;">
                        <button class="btn btn-secondary" onclick="${isHistorical ? `window.viewHistoricalPayroll(${historyIndex})` : 'renderSection(\'reports\')'}">
                            <i class="fas fa-arrow-left"></i> Volver
                        </button>
                        <h1>Detalle Móvil</h1>
                    </div>
                    
                    <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                        <div class="form-group no-print" style="min-width: 250px; margin-bottom: 0;">
                            <label style="font-size: 0.7rem; display: block; margin-bottom: 4px;">Filtrar Departamento:</label>
                            <select class="form-control" onchange="window.changeMobileReportDept(this)" style="margin: 0; padding: 5px 10px;">
                                <option value="all" ${filterDept === 'all' || !filterDept ? 'selected' : ''}>Todos los Departamentos</option>
                                ${state.departments.map(d => `<option value="${d.name}" ${filterDept === d.name ? 'selected' : ''}>${d.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="multi-select-container no-print ${window.activeDropdownId === 'hist-ops-multi-select' ? 'active' : ''}" style="min-width: 250px;">
                            <label style="font-size: 0.7rem; display: block; margin-bottom: 4px;">Filtrar Operaciones:</label>
                            <div class="multi-select-btn" onclick="window.activeDropdownId = window.activeDropdownId === 'hist-ops-multi-select' ? null : 'hist-ops-multi-select'; this.parentElement.classList.toggle('active')">
                                ${filterOps.length === allOpsInRun.length ? 'Todas las Operaciones' : (filterOps.length === 0 ? 'Ninguna Seleccionada' : `${filterOps.length} Operaciones Seleccionadas`)}
                            </div>
                            <div class="multi-select-content">
                                <div class="multi-select-actions">
                                    <span onclick="window.selectAllMobileReportOps(true)">Todas</span>
                                    <span onclick="window.selectAllMobileReportOps(false)">Ninguna</span>
                                </div>
                                ${allOpsInRun.map(op => `
                                    <div class="multi-select-item" onclick="event.stopPropagation();">
                                        <input type="checkbox" id="op-chk-${op}" ${filterOps.includes(op) ? 'checked' : ''} 
                                            onchange="window.toggleMobileReportOp('${op}')">
                                        <label for="op-chk-${op}" onclick="event.preventDefault(); window.toggleMobileReportOp('${op}')">${op}</label>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>

                    <button class="btn btn-primary" onclick="window.print()">
                        <i class="fas fa-print"></i> Imprimir
                    </button>
                </div >
            <div class="card mt-4 print-area">
                <div style="text-align: center; margin-bottom: 20px;">
                    <h1 style="margin: 0; color: var(--primary);">RELACIÓN DIARIA DE LABORES MÓVILES</h1>
                    <p style="font-size: 1.2rem; font-weight: 600; margin: 5px 0;">${run.name || run.payrollName}</p>
                    <p class="text-gray">Periodo: ${bounds.min} al ${bounds.max}</p>
                </div>
                <hr class="mt-4 mb-4" style="border: 0.5px solid var(--border-color)">
                    `;

    let grandTotal = 0;
    const grandTotalByDate = {};
    const grandWorkersByDate = {};
    dates.forEach(d => {
        grandTotalByDate[d] = 0;
        grandWorkersByDate[d] = new Set();
    });

    Object.keys(grouped).sort().forEach(op => {
        let opTotal = 0;
        const opDailyTotals = {};
        const opDailyWorkers = {};
        dates.forEach(d => {
            opDailyTotals[d] = 0;
            opDailyWorkers[d] = new Set();
        });

        html += `
                    <div class="mb-5">
                        <h3 class="text-accent" style="border-bottom: 2px solid var(--accent-color); padding-bottom: 5px; margin-bottom: 15px;">Operación: ${op}</h3>
                        <table class="data-table" style="font-size: 0.85rem">
                            <thead>
                                <tr>
                                    <th>Empleado</th>
                                    <th>Actividad</th>
                                    ${dateHeaders.map(h => `<th class="text-center" style="width: 40px">${h.day}<br><small style="font-size: 0.6rem">${h.date.split('-')[2]}</small></th>`).join('')}
                                    <th class="text-center" style="width: 40px">Días</th>
                                    <th class="text-right" style="font-weight: bold">Suma</th>
                                </tr>
                            </thead>
                            <tbody>
                                `;

        Object.keys(grouped[op]).sort((a, b) => grouped[op][a].name.localeCompare(grouped[op][b].name)).forEach(empKey => {
            const empData = grouped[op][empKey];
            Object.keys(empData.activities).sort().forEach(act => {
                let rowTotal = 0;
                html += `<tr><td>${empData.name}</td><td>${act}</td>`;

                let daysWorked = 0;
                let daysHtml = '';
                dates.forEach(d => {
                    const val = empData.activities[act][d] || 0;
                    if (val > 0) {
                        daysWorked++;
                        opDailyWorkers[d].add(empKey);
                        grandWorkersByDate[d].add(empKey);
                    }
                    rowTotal += val;
                    opDailyTotals[d] += val;
                    grandTotalByDate[d] += val;
                    daysHtml += `<td class="text-center">${val > 0 ? val.toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`;
                });

                html += `${daysHtml}<td class="text-center" style="font-weight: bold">${daysWorked}</td>`;

                opTotal += rowTotal;
                grandTotal += rowTotal;
                html += `<td class="text-right" style="font-weight: bold">$${rowTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
            });
        });

        html += `
                            </tbody>
                            <tfoot style="background: rgba(var(--primary-rgb), 0.05); font-weight: bold; display: table-row-group;">
                                <tr>
                                    <td colspan="2" class="text-right">SUBTOTAL ${op} :</td>
                                    ${dates.map(d => `<td class="text-center">${opDailyTotals[d] > 0 ? opDailyTotals[d].toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`).join('')}
                                    <td></td>
                                    <td class="text-right">$${opTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                                <tr style="color: var(--primary);">
                                    <td colspan="2" class="text-right" style="font-size: 0.8rem;">CANT. TRABAJADORES :</td>
                                    ${dates.map(d => `<td class="text-center" style="font-size: 0.8rem;">${opDailyWorkers[d].size > 0 ? opDailyWorkers[d].size : '-'}</td>`).join('')}
                                    <td></td>
                                    <td></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    `;
    });

    if (filterOps.length > 0 && Object.keys(grouped).length > 0) {
        html += `
                    <div class="summary-card mt-5" style="border: 2px solid var(--primary); padding: 20px; border-radius: 8px;">
                        <h3 style="text-align: center; border-bottom: 2px solid var(--primary); padding-bottom: 10px; margin-bottom: 20px;">RESUMEN DE OPERACIONES SELECCIONADAS</h3>
                        <table class="data-table">
                             <thead style="background: var(--primary); color: white;">
                                <tr>
                                    <th colspan="2" class="text-right">CONCEPTO</th>
                                    ${dateHeaders.map(h => `<th class="text-center">${h.day}</th>`).join('')}
                                    <th class="text-right">TOTAL</th>
                                </tr>
                             </thead>
                             <tbody>
                                <tr style="font-weight: bold; background: rgba(0,0,0,0.02);">
                                    <td colspan="2" class="text-right">TOTAL ACUMULADO :</td>
                                    ${dates.map(d => `<td class="text-center">${grandTotalByDate[d] > 0 ? grandTotalByDate[d].toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`).join('')}
                                    <td></td>
                                    <td class="text-right" style="font-size: 1.1rem; color: var(--primary);">$${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                                <tr style="font-weight: bold; background: rgba(0,0,0,0.02); color: var(--primary);">
                                    <td colspan="2" class="text-right" style="font-size: 0.85rem;">TRABAJADORES (TOTAL) :</td>
                                    ${dates.map(d => `<td class="text-center" style="font-size: 0.85rem;">${grandWorkersByDate[d].size > 0 ? grandWorkersByDate[d].size : '-'}</td>`).join('')}
                                    <td></td>
                                    <td></td>
                                </tr>
                             </tbody>
                        </table>
                    </div>
                `;
    }

    if (Object.keys(grouped).length === 0) {
        html += `<p style="text-align: center; padding: 40px; color: var(--gray);">No hay registros para las operaciones seleccionadas.</p>`;
    }

    html += `</div>`;
    contentArea.innerHTML = html;
};
window.renderMobileDetailedReport = renderMobileDetailedReport;

const renderMobileEmployeeDeptReport = (historyIndex = null, filterDept = null, activePayrollId = null, filterOps = null) => {
    const isHistorical = historyIndex !== null;
    let run = null;
    if (isHistorical) {
        run = state.payrollHistory[historyIndex];
    } else if (activePayrollId) {
        run = (state.activePayrolls || []).find(p => p.id == activePayrollId);
    } else {
        run = state.activePayroll || (state.activePayrolls && state.activePayrolls[0]);
    }

    if (!run) return;

    const logs = run.dailyLogs || [];
    const allOpsInRun = [...new Set(logs.map(l => l.op))].filter(Boolean).sort();

    // Manage global filter states for this specific report
    if (window.lastMobileEmpDeptHistoryIndex !== historyIndex) {
        window.currentMobileEmpDeptFilterDept = 'all';
        window.currentMobileEmpDeptFilterOps = [...allOpsInRun];
        window.lastMobileEmpDeptHistoryIndex = historyIndex;
    }

    if (filterDept !== null) window.currentMobileEmpDeptFilterDept = filterDept;
    if (filterOps !== null) window.currentMobileEmpDeptFilterOps = filterOps;

    filterDept = window.currentMobileEmpDeptFilterDept;
    filterOps = window.currentMobileEmpDeptFilterOps || [...allOpsInRun];

    const availableOps = [...new Set(logs.map(log => {
        if (log.status === 'anulado') return null;
        const logName = normalizeName(log.employee);
        const emp = state.employees.find(e => {
            if (log.empReg && e.regNumber) {
                return String(log.empReg) === String(e.regNumber);
            }
            return normalizeName(`${e.firstName} ${e.lastName}`) === logName;
        });
        if (emp && !window.hasDepartmentAccess(emp.department)) return null;
        const dept = emp ? (emp.department || 'Sin clasificar') : 'Sin clasificar';
        if (filterDept && filterDept !== 'all' && dept !== filterDept) return null;
        return log.op;
    }))].filter(Boolean).sort();

    const bounds = isHistorical ? { min: run.periodStart, max: run.periodEnd } : getPayrollBounds(run.id);
    if (!bounds || !bounds.min || !bounds.max) {
        alert("No hay un periodo definido para esta nómina.");
        return;
    }

    // Generate date range
    const dates = [];
    let current = new Date(bounds.min + 'T00:00:00');
    const end = new Date(bounds.max + 'T00:00:00');
    while (current <= end) {
        dates.push(current.toISOString().split('T')[0]);
        current.setDate(current.getDate() + 1);
    }

    const dayNames = ['Do', 'Lu', 'Ma', 'Mi', 'Ju', 'Vi', 'Sa'];
    const dateHeaders = dates.map(d => {
        const dateObj = new Date(d + 'T00:00:00');
        return { date: d, day: dayNames[dateObj.getDay()] };
    });

    // Group by Department -> Employee
    const grouped = {};
    logs.forEach(log => {
        if (log.status === 'anulado') return;
        // Filter by Operation
        if (!filterOps.includes(log.op)) return;

        const logName = normalizeName(log.employee);
        const emp = state.employees.find(e => {
            if (log.empReg && e.regNumber) {
                return String(log.empReg) === String(e.regNumber);
            }
            return normalizeName(`${e.firstName} ${e.lastName}`) === logName;
        });
        const dept = emp ? (emp.department || 'Sin clasificar') : 'Sin clasificar';

        // Filter by Department Access
        if (emp && !window.hasDepartmentAccess(emp.department)) return;



        // Filter by selected Department
        if (filterDept && filterDept !== 'all' && dept !== filterDept) return;

        const empReg = log.empReg;
        const empName = (log.employee || '').trim();
        const empKey = empReg ? `REG_${empReg}` : `NAME_${window.normalizeName(empName)}`;

        if (!grouped[dept]) grouped[dept] = {};
        if (!grouped[dept][empKey]) grouped[dept][empKey] = { name: empName, dates: {} };

        grouped[dept][empKey].dates[log.date] = (grouped[dept][empKey].dates[log.date] || 0) + parseFloat(log.amount);
    });

    const contentArea = document.getElementById('content-area');

    window.toggleMobileEmpDeptReportOp = (op) => {
        const idx = filterOps.indexOf(op);
        if (idx > -1) filterOps.splice(idx, 1);
        else filterOps.push(op);
        renderMobileEmployeeDeptReport(historyIndex, filterDept, activePayrollId, filterOps);
    };

    window.selectAllMobileEmpDeptReportOps = (all) => {
        let newOps;
        if (all) {
            newOps = [...new Set([...filterOps, ...availableOps])];
        } else {
            newOps = filterOps.filter(op => !availableOps.includes(op));
        }
        renderMobileEmployeeDeptReport(historyIndex, filterDept, activePayrollId, newOps);
    };

    window.changeMobileEmpDeptReportDept = (selectObj) => {
        renderMobileEmployeeDeptReport(historyIndex, selectObj.value, activePayrollId, filterOps);
    };

    const activeAvailableOpsCount = availableOps.filter(op => filterOps.includes(op)).length;
    const titleText = activeAvailableOpsCount === availableOps.length && availableOps.length > 0 ? 'Todas las Operaciones' : (activeAvailableOpsCount === 0 ? 'Ninguna Seleccionada' : `${activeAvailableOpsCount} Operaciones Seleccionadas`);

    let html = `
                <div class="header-action no-print" style="flex-wrap: wrap; gap: 15px;">
                    <div style="display: flex; gap: 10px; align-items: center;">
                        <button class="btn btn-secondary" onclick="${isHistorical ? `window.viewHistoricalPayroll(${historyIndex})` : 'renderSection(\'reports\')'}">
                            <i class="fas fa-arrow-left"></i> Volver
                        </button>
                        <h1>Detalle por Depto/Empleado</h1>
                    </div>
                    
                    <div style="display: flex; gap: 10px; align-items: center; flex-wrap: wrap;">
                        <div class="form-group no-print" style="min-width: 250px; margin-bottom: 0;">
                            <label style="font-size: 0.7rem; display: block; margin-bottom: 4px;">Filtrar Departamento:</label>
                            <select class="form-control" onchange="window.changeMobileEmpDeptReportDept(this)" style="margin: 0; padding: 5px 10px;">
                                <option value="all" ${filterDept === 'all' || !filterDept ? 'selected' : ''}>Todos los Departamentos</option>
                                ${state.departments.map(d => `<option value="${d.name}" ${filterDept === d.name ? 'selected' : ''}>${d.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="multi-select-container no-print ${window.activeDropdownId === 'emp-dept-ops-multi-select' ? 'active' : ''}" style="min-width: 250px;">
                            <label style="font-size: 0.7rem; display: block; margin-bottom: 4px;">Filtrar Operaciones:</label>
                            <div class="multi-select-btn" onclick="window.activeDropdownId = window.activeDropdownId === 'emp-dept-ops-multi-select' ? null : 'emp-dept-ops-multi-select'; this.parentElement.classList.toggle('active')">
                                ${titleText}
                            </div>
                            <div class="multi-select-content">
                                <div class="multi-select-actions">
                                    <span onclick="window.selectAllMobileEmpDeptReportOps(true)">Todas</span>
                                    <span onclick="window.selectAllMobileEmpDeptReportOps(false)">Ninguna</span>
                                </div>
                                ${availableOps.map(op => `
                                    <div class="multi-select-item" onclick="event.stopPropagation();">
                                        <input type="checkbox" id="emp-dept-op-chk-${op}" ${filterOps.includes(op) ? 'checked' : ''} 
                                            onchange="window.toggleMobileEmpDeptReportOp('${op}')">
                                        <label for="emp-dept-op-chk-${op}" onclick="event.preventDefault(); window.toggleMobileEmpDeptReportOp('${op}')">${op}</label>
                                    </div>
                                `).join('')}
                            </div>
                        </div>
                    </div>

                    <button class="btn btn-primary" onclick="window.print()">
                        <i class="fas fa-print"></i> Imprimir
                    </button>
                </div>
            <div class="card mt-4 print-area">
                <div style="text-align: center; margin-bottom: 20px;">
                    <h1 style="margin: 0; color: var(--primary);">RELACIÓN DIARIA POR DEPARTAMENTO Y EMPLEADO</h1>
                    <p style="font-size: 1.2rem; font-weight: 600; margin: 5px 0;">${run.name || run.payrollName}</p>
                    <p class="text-gray">Periodo: ${bounds.min} al ${bounds.max}</p>
                </div>
                <hr class="mt-4 mb-4" style="border: 0.5px solid var(--border-color)">
                    `;

    let grandTotal = 0;
    const grandTotalByDate = {};
    const grandWorkersByDate = {};
    dates.forEach(d => {
        grandTotalByDate[d] = 0;
        grandWorkersByDate[d] = new Set();
    });

    Object.keys(grouped).sort().forEach(dept => {
        let deptTotal = 0;
        const deptDailyTotals = {};
        const deptDailyWorkers = {};
        dates.forEach(d => {
            deptDailyTotals[d] = 0;
            deptDailyWorkers[d] = new Set();
        });

        html += `
                    <div class="mb-5">
                        <h3 class="text-accent" style="border-bottom: 2px solid var(--accent-color); padding-bottom: 5px; margin-bottom: 15px;">Departamento: ${dept}</h3>
                        <table class="data-table" style="font-size: 0.85rem">
                            <thead>
                                <tr>
                                    <th>Empleado</th>
                                    ${dateHeaders.map(h => `<th class="text-center" style="width: 40px">${h.day}<br><small style="font-size: 0.6rem">${h.date.split('-')[2]}</small></th>`).join('')}
                                    <th class="text-center" style="width: 40px">Días</th>
                                    <th class="text-right" style="font-weight: bold">Suma</th>
                                </tr>
                            </thead>
                            <tbody>
                                `;

        Object.keys(grouped[dept]).sort((a, b) => grouped[dept][a].name.localeCompare(grouped[dept][b].name)).forEach(empKey => {
            const empData = grouped[dept][empKey];
            let rowTotal = 0;
            html += `<tr><td>${empData.name}</td>`;

            let daysWorked = 0;
            let daysHtml = '';
            dates.forEach(d => {
                const val = empData.dates[d] || 0;
                if (val > 0) {
                    daysWorked++;
                    deptDailyWorkers[d].add(empKey);
                    grandWorkersByDate[d].add(empKey);
                }
                rowTotal += val;
                deptDailyTotals[d] += val;
                grandTotalByDate[d] += val;
                daysHtml += `<td class="text-center">${val > 0 ? val.toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`;
            });

            html += `${daysHtml}<td class="text-center" style="font-weight: bold">${daysWorked}</td>`;

            deptTotal += rowTotal;
            grandTotal += rowTotal;
            html += `<td class="text-right" style="font-weight: bold">$${rowTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>`;
        });

        html += `
                            </tbody>
                            <tfoot style="background: rgba(var(--primary-rgb), 0.05); font-weight: bold; display: table-row-group;">
                                <tr>
                                    <td class="text-right">SUBTOTAL ${dept} :</td>
                                    ${dates.map(d => `<td class="text-center">${deptDailyTotals[d] > 0 ? deptDailyTotals[d].toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`).join('')}
                                    <td></td>
                                    <td class="text-right">$${deptTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                                <tr style="color: var(--primary);">
                                    <td class="text-right" style="font-size: 0.8rem;">CANT. TRABAJADORES :</td>
                                    ${dates.map(d => `<td class="text-center" style="font-size: 0.8rem;">${deptDailyWorkers[d].size > 0 ? deptDailyWorkers[d].size : '-'}</td>`).join('')}
                                    <td></td>
                                    <td></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>
                    `;
    });

    if (Object.keys(grouped).length > 0) {
        html += `
                    <div class="summary-card mt-5" style="border: 2px solid var(--primary); padding: 20px; border-radius: 8px;">
                        <h3 style="text-align: center; border-bottom: 2px solid var(--primary); padding-bottom: 10px; margin-bottom: 20px;">RESUMEN GENERAL</h3>
                        <table class="data-table">
                             <thead style="background: var(--primary); color: white;">
                                <tr>
                                    <th class="text-right">CONCEPTO</th>
                                    ${dateHeaders.map(h => `<th class="text-center">${h.day}</th>`).join('')}
                                    <th class="text-right">TOTAL</th>
                                </tr>
                             </thead>
                             <tbody>
                                <tr style="font-weight: bold; background: rgba(0,0,0,0.02);">
                                    <td class="text-right">TOTAL ACUMULADO :</td>
                                    ${dates.map(d => `<td class="text-center">${grandTotalByDate[d] > 0 ? grandTotalByDate[d].toLocaleString('en-US', { minimumFractionDigits: 0 }) : '-'}</td>`).join('')}
                                    <td></td>
                                    <td class="text-right" style="font-size: 1.1rem; color: var(--primary);">$${grandTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                                <tr style="font-weight: bold; background: rgba(0,0,0,0.02); color: var(--primary);">
                                    <td class="text-right" style="font-size: 0.85rem;">TRABAJADORES (TOTAL) :</td>
                                    ${dates.map(d => `<td class="text-center" style="font-size: 0.85rem;">${grandWorkersByDate[d].size > 0 ? grandWorkersByDate[d].size : '-'}</td>`).join('')}
                                    <td></td>
                                    <td></td>
                                </tr>
                             </tbody>
                        </table>
                    </div>
                `;
    }

    if (Object.keys(grouped).length === 0) {
        html += `<p style="text-align: center; padding: 40px; color: var(--gray);">No hay registros en este periodo.</p>`;
    }

    html += `</div>`;
    contentArea.innerHTML = html;
};
window.renderMobileEmployeeDeptReport = renderMobileEmployeeDeptReport;

// --- Utility: Payroll Calculation ---
const calculateEmployeePayrollData = (emp, activePayroll) => {
    const bounds = getPayrollBounds(activePayroll?.id);
    const filterByPeriod = (item) => {
        if (!bounds || !item.date) return false;
        return item.date >= bounds.min && item.date <= bounds.max;
    };

    const normalizeMatch = (name) => {
        return (name || '').normalize("NFD")
            .replace(/[\u0300-\u036f]/g, "")
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .trim();
    };

    const empFirst = normalizeMatch(emp.firstName);
    const empLast = normalizeMatch(emp.lastName);
    const empFullNameMatch = empFirst + empLast;
    const empFullName = window.normalizeName(`${emp.firstName} ${emp.lastName}`);

    let base = 0, tss = 0, inc = 0, ot = 0, disc = 0, chr = 0, brute = 0, isr = 0, net = 0, daysPaid = 0;
    let vacationPay = 0;

    const logs = activePayroll?.dailyLogs || [];
    const empLogs = logs.filter(l => {
        if (l.status === 'anulado') return false;
        const logName = window.normalizeName(l.employee);
        const nameMatches = (logName === empFullName);
        const nameSimilar = logName.includes(empFullName) || empFullName.includes(logName);

        if (l.empReg && emp.regNumber) {
            if (String(l.empReg) === String(emp.regNumber)) {
                // Prevent recycled ID vulnerability: don't match if name is completely alien
                if (!nameSimilar && logName !== '') return false;
                return true;
            }
            return false;
        }
        return nameMatches;
    });

    const eType = (emp.type || '').toLowerCase();
    const isFixed = eType.includes('fix') || eType.includes('fij') || eType.includes('mensual');

    // PRIORITIZATION: If logs exist, use them even if employee is marked as fixed
    if (empLogs.length > 0) {
        base = empLogs.reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
        const tssBase = empLogs.filter(l => l.applyTSS === 'si').reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
        tss = tssBase * (state.settings.tss_rate || 0);

        if (empFullNameMatch.includes('estevez')) {
            console.log(`Debug Mobile Path [${emp.firstName} ${emp.lastName}]: Found ${empLogs.length} logs. Total Base=${base}`);
        }
    } else if (isFixed) {
        const monthlySalary = parseFloat(emp.salary) || 0;

        // Robust frequency detection
        const pType = (activePayroll?.periodType || '').toLowerCase();
        const periodObj = state.periods.find(p => p.name.toLowerCase() === pType || pType.includes(p.name.toLowerCase()));
        const frequency = (periodObj ? periodObj.frequency : pType).toLowerCase();

        let divisor = 1;
        if (frequency.includes('bisemanal') || frequency.includes('quincenal')) divisor = 2;
        else if (frequency.includes('semanal') || frequency.includes('semana')) divisor = 4.23;
        else if (frequency.includes('mensual')) divisor = 1;

        if (bounds && bounds.max && bounds.min) {
            const periodStart = new Date(bounds.min + 'T00:00:00');
            const periodEnd = new Date(bounds.max + 'T00:00:00');
            const hireDate = emp.hireDate ? new Date(emp.hireDate + 'T00:00:00') : new Date('2000-01-01T00:00:00');
            const termDate = emp.terminationDate ? new Date(emp.terminationDate + 'T00:00:00') : null;

            periodStart.setHours(0, 0, 0, 0);
            periodEnd.setHours(0, 0, 0, 0);
            hireDate.setHours(0, 0, 0, 0);
            if (termDate) termDate.setHours(0, 0, 0, 0);

            let effectiveStart = periodStart;
            if (hireDate > periodStart) {
                effectiveStart = hireDate > periodEnd ? null : hireDate;
            }

            let effectiveEnd = periodEnd;
            if (termDate && termDate < periodEnd) {
                effectiveEnd = termDate < periodStart ? null : termDate;
            }

            if (!effectiveStart || !effectiveEnd || effectiveStart > effectiveEnd) {
                base = 0;
            } else {
                const vac = state.vacations.find(v => v.employeeId === emp.idNumber && v.type === 'Tomada');
                let vacStart = null, vacEnd = null;
                if (vac && vac.outDate && vac.returnDate) {
                    vacStart = new Date(vac.outDate + 'T00:00:00');
                    vacEnd = new Date(vac.returnDate + 'T00:00:00');
                    vacStart.setHours(0, 0, 0, 0);
                    vacEnd.setHours(0, 0, 0, 0);
                }

                if (!vacStart || vacStart > effectiveEnd || vacEnd <= effectiveStart) {
                    if (hireDate > periodStart || (termDate && termDate < periodEnd)) {
                        const dailyRate = monthlySalary / 23.83;
                        const workedDays = calculateLegislativeDays(effectiveStart, effectiveEnd);
                        base = dailyRate * workedDays;
                    } else {
                        base = monthlySalary / divisor;
                    }
                } else {
                    let daysWorked = 0;
                    let current = new Date(effectiveStart.getTime());
                    while (current <= effectiveEnd) {
                        if (current < vacStart || current >= vacEnd) {
                            const day = current.getDay();
                            if (day >= 1 && day <= 5) daysWorked += 1;
                            else if (day === 6) daysWorked += 0.5;
                        }
                        current.setDate(current.getDate() + 1);
                    }
                    base = (monthlySalary / 23.83) * daysWorked;
                }
            }
        } else {
            base = monthlySalary / divisor;
        }
        tss = base * (state.settings.tss_rate || 0);

        if (empFullNameMatch.includes('estevez')) {
            console.log(`Debug Fixed Path [${emp.firstName} ${emp.lastName}]: Salary=${monthlySalary}, Divisor=${divisor}, Result=${base}`);
        }
    }

    if (isFixed && emp.calcTSS === false) {
        tss = 0;
    }

    inc = (state.incentives || []).filter(i => {
        if (i.empReg && emp.regNumber) return String(i.empReg) === String(emp.regNumber) && filterByPeriod(i);
        const iName = normalizeMatch(i.employeeName);
        return iName === empFullNameMatch && filterByPeriod(i);
    }).reduce((a, c) => a + (parseFloat(c.amount) || 0), 0);

    ot = 0;
    let otTssBase = 0;
    (state.overtime || []).filter(o => {
        if (o.empReg && emp.regNumber) return String(o.empReg) === String(emp.regNumber) && filterByPeriod(o);
        const oName = normalizeMatch(o.employeeName);
        return oName === empFullNameMatch && filterByPeriod(o);
    }).forEach(o => {
        const amt = parseFloat(o.amount) || 0;
        ot += amt;
        if (o.applyTSS) otTssBase += amt;
    });

    if (isFixed && emp.calcTSS !== false) {
        tss += otTssBase * (state.settings.tss_rate || 0);
    }

    disc = (state.discounts || []).filter(d => {
        if (d.empReg && emp.regNumber) return String(d.empReg) === String(emp.regNumber) && parseFloat(d.remainingBalance) > 0;
        const dName = normalizeMatch(d.employeeName);
        return dName === empFullNameMatch && parseFloat(d.remainingBalance) > 0;
    }).reduce((acc, d) => {
        const installment = parseFloat(d.installment) || 0;
        const balance = parseFloat(d.remainingBalance) || 0;
        return acc + Math.min(installment, balance);
    }, 0);



    // Las vacaciones ahora se manejan de manera totalmente individual y no se suman a la nómina.
    // (El salario base ya fue reducido proporcionalmente arriba para los días de descanso físico).

    chr = (state.christmasSalary || []).filter(c => {
        if (c.empReg && emp.regNumber) return String(c.empReg) === String(emp.regNumber) && filterByPeriod(c);
        return normalizeName(c.employeeName) === empFullNameMatch && filterByPeriod(c);
    }).reduce((a, c) => a + (parseFloat(c.amount) || 0), 0);

    brute = base + inc + ot + chr + vacationPay;

    // Debug for the specific case of Jonathan Estevez or when there's a large mismatch
    if (empFullName.includes('estevez') || (brute > 0 && brute < 10000)) {
        console.log(`Debug Payroll [${empFullName}]: Base=${base}, Inc=${inc}, OT=${ot}, Vac=${vacationPay}, Chr=${chr}, Brute=${brute}`);
        console.log(`Employee Type: ${emp.type}, Payroll ID: ${activePayroll?.id}, Frequency Detection: ${activePayroll?.periodType}`);
    }

    // ISR is calculated on the taxable income (Gross - TSS). 
    // Christmas salary (chr) is excluded as it is exempt by law in DR.
    // Vacation pay also counts as taxable income.
    const currentTaxableIncome = (base + inc + ot + vacationPay) - tss;

    // --- ISR Progressive Projection Logic ---
    isr = 0;
    if (emp.applyISR === false) {
        if (emp.fixedISR && !isNaN(parseFloat(emp.fixedISR)) && parseFloat(emp.fixedISR) > 0) {
            isr = parseFloat(emp.fixedISR);
        }
    } else if (currentTaxableIncome > 0 && bounds) {
        const currentMonth = bounds.min.substring(0, 7); // YYYY-MM
        let accumulatedTaxable = 0;
        let accumulatedISR = 0;
        let unitsSoFar = 1;

        (state.payrollHistory || []).forEach(run => {
            const runMonth = run.periodStart ? run.periodStart.substring(0, 7) : (run.closedAt ? run.closedAt.substring(0, 7) : '');
            if (runMonth === currentMonth) {
                const prevResult = run.results.find(r => normalizeName(r.fullName) === empFullName || (r.idNumber && r.idNumber === emp.idNumber));
                if (prevResult) {
                    accumulatedTaxable += (prevResult.base || 0) + (prevResult.incentives || 0) + (prevResult.overtime || 0) - (prevResult.tss || 0);
                    accumulatedISR += (prevResult.isr || 0);
                    unitsSoFar++;
                }
            }
        });

        // Roburt frequency detection for projection
        const pType = (activePayroll?.periodType || '').toLowerCase();
        const periodObj = state.periods.find(p => p.name.toLowerCase() === pType || pType.includes(p.name.toLowerCase()));
        const frequency = (periodObj ? periodObj.frequency : pType).toLowerCase();
        let divisor = 1;
        if (frequency.includes('bisemanal') || frequency.includes('quincenal')) divisor = 2;
        else if (frequency.includes('semanal')) divisor = 4;
        else if (frequency.includes('mensual')) divisor = 1;

        // Projection logic: Project the accumulated + current average to a full month
        // This prevents the "spike" in the last week and taxes proportionally from week 1
        const totalIncomeSoFar = accumulatedTaxable + currentTaxableIncome;
        const projectedMonthlyTaxable = totalIncomeSoFar * (divisor / unitsSoFar);

        const totalMonthlyISR = calculateMonthlyISR(projectedMonthlyTaxable);
        const taxDueSoFar = totalMonthlyISR * (unitsSoFar / divisor);

        isr = Math.max(0, taxDueSoFar - accumulatedISR);
    } else {
        isr = calculateMonthlyISR(currentTaxableIncome);
    }

    // Add custom fixed discount
    let fixedDisc = 0;
    if (emp.fixedDiscount && !isNaN(parseFloat(emp.fixedDiscount)) && parseFloat(emp.fixedDiscount) > 0) {
        fixedDisc = parseFloat(emp.fixedDiscount);
    }

    net = brute - tss - disc - fixedDisc - isr;

    // Additional info for Mobile employees: Count of distinct days worked
    daysPaid = 0;
    const eTypeMob = (emp.type || '').toLowerCase();
    if (eTypeMob.includes('mobile') || eTypeMob.includes('movil')) {
        const logsMob = activePayroll?.dailyLogs || [];
        const empLogsMob = logsMob.filter(l => {
            if (l.empReg && emp.regNumber) {
                return String(l.empReg) === String(emp.regNumber);
            }
            return window.normalizeName(l.employee) === empFullName;
        });
        const distinctDates = [...new Set(empLogsMob.map(l => l.date))];
        daysPaid = distinctDates.length;
    }

    let currentTotalTssBase = 0;
    if (empLogs.length > 0) {
        currentTotalTssBase = empLogs.filter(l => l.applyTSS === 'si').reduce((acc, curr) => acc + (parseFloat(curr.amount) || 0), 0);
    } else if (isFixed) {
        currentTotalTssBase = base + (otTssBase || 0);
    }
    
    if (isFixed && emp.calcTSS === false) {
        currentTotalTssBase = 0;
    }

    const empSfs = currentTotalTssBase * (state.settings.employer_sfs_rate || 0.0709);
    const empAfp = currentTotalTssBase * (state.settings.employer_afp_rate || 0.0710);
    const empSrl = currentTotalTssBase * (state.settings.employer_srl_rate || 0.0120);
    const empInfotep = currentTotalTssBase * (state.settings.employer_infotep_rate || 0.01);

    return { base, tss, inc, ot, disc, fixedDisc, totalDisc: (disc + fixedDisc), chr, brute, isr, net, daysPaid, vacations: vacationPay, empSfs, empAfp, empSrl, empInfotep };
};

// --- Module: Reports ---
const renderReports = (container) => {
    try {
        if (window.reportOnlyWithPayment === undefined) window.reportOnlyWithPayment = false;

        if (!window.currentReportFilter || !Array.isArray(window.currentReportFilter)) {
            window.currentReportFilter = state.departments.map(d => d.name);
        }
        const filter = window.currentReportFilter;

        if (window.currentReportPayrollId === undefined) {
            const best = window.getBestActivePayroll();
            window.currentReportPayrollId = best ? best.id : null;
        }
        let selectedPayroll = (state.activePayrolls || []).find(p => String(p.id) === String(window.currentReportPayrollId));


        if (!selectedPayroll && state.activePayrolls && state.activePayrolls.length > 0) {
            selectedPayroll = window.getBestActivePayroll() || state.activePayrolls[0];
            window.currentReportPayrollId = selectedPayroll.id;
        }

        const unmappedWarning = (() => {
            if (!selectedPayroll || !selectedPayroll.dailyLogs) return '';
            const emps = window.getVisibleEmployees(selectedPayroll?.periodType);
            const empNames = new Set(emps.map(e => window.normalizeName(`${e.firstName} ${e.lastName}`)));

            const orphans = selectedPayroll.dailyLogs.filter(l => !empNames.has(window.normalizeName(l.employee)));
            if (orphans.length === 0) return '';

            const orphanList = [...new Set(orphans.map(l => l.employee))].join(', ');
            return `
            <div class="status-box danger no-print" style="margin-bottom: 20px; font-size: 0.9rem; background-color: #fef2f2; border: 1px solid #ef4444; color: #b91c1c; padding: 12px; border-radius: 8px;">
                <i class="fas fa-exclamation-circle"></i> 
                <strong>Atención:</strong> Hay registros para nombres que no coinciden con empleados activos: 
                <span style="font-weight: 700;">${orphanList}</span>. 
                Estos montos <strong>NO</strong> se están sumando. Verifique tildes o espacios.
            </div>
        `;
        })();

        const searchWarning = state.globalSearchQuery ? `
        <div class="status-box warning no-print" style="margin-bottom: 20px; font-size: 0.9rem;">
            <i class="fas fa-exclamation-triangle"></i> 
            <strong>Aviso:</strong> El reporte está siendo filtrado por la búsqueda: "<strong>${state.globalSearchQuery}</strong>". 
            Esto afecta los totales. <span style="text-decoration: underline; cursor: pointer;" onclick="document.getElementById('global-search').value = ''; state.globalSearchQuery = ''; renderSection('reports');">Limpiar</span>
        </div>
    ` : '';

        container.innerHTML = `
            ${unmappedWarning}
            ${searchWarning}
            <div class="header-action">
            <div style="display: flex; align-items: center; gap: 20px; flex-wrap: wrap;">
                <h1>Reporte de Nómina</h1>
                <div class="no-print">
                    <select class="form-control" style="min-width: 200px; padding: 5px 10px;" onchange="window.currentReportPayrollId = this.value; renderSection('reports')">
                        ${(state.activePayrolls || []).map(p => `<option value="${p.id}" ${window.currentReportPayrollId == p.id ? 'selected' : ''}>${p.name} (${p.periodType})</option>`).join('')}
                    </select>
                </div>
                <div class="multi-select-container no-print ${window.activeDropdownId === 'dept-multi-select' ? 'active' : ''}" id="dept-multi-select">
                    <div class="multi-select-btn" onclick="window.activeDropdownId = window.activeDropdownId === 'dept-multi-select' ? null : 'dept-multi-select'; this.parentElement.classList.toggle('active')">
                        ${filter.length === state.departments.length ? 'Todos los Departamentos' : (filter.length === 0 ? 'Ningún Departamento' : `${filter.length} Seleccionados`)}
                    </div>
                    <div class="multi-select-content">
                        <div class="multi-select-actions">
                            <span onclick="window.selectAllReportDepts(true)">Todos</span>
                            <span onclick="window.selectAllReportDepts(false)">Ninguno</span>
                        </div>
                        ${state.departments.map(d => `
                            <div class="multi-select-item" onclick="event.stopPropagation();">
                                <input type="checkbox" id="chk-${d.name}" ${filter.includes(d.name) ? 'checked' : ''} 
                                    onchange="window.toggleReportDept('${d.name}')">
                                <label for="chk-${d.name}" onclick="event.preventDefault(); window.toggleReportDept('${d.name}')">${d.name}</label>
                            </div>
                        `).join('')}
                    </div>
                </div>
            </div>
            <div class="no-print" style="margin-left: 20px; display: flex; align-items: center;">
                <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-size: 0.9rem;">
                    <input type="checkbox" id="chk-only-with-payment" ${window.reportOnlyWithPayment ? 'checked' : ''} 
                        onchange="window.reportOnlyWithPayment = this.checked; renderSection('reports')">
                    Solo con monto a cobrar
                </label>
            </div>
            <div style="display: flex; gap: 10px; flex-wrap: wrap;">
                <div class="btn-group no-print" style="background: rgba(var(--accent-rgb), 0.1); padding: 2px; border-radius: 8px; display: flex;">
                    <button class="btn ${window.currentPrintOrientation === 'portrait' ? 'btn-primary' : 'btn-ghost'}" style="padding: 5px 12px; font-size: 0.8rem;" 
                        onclick="window.setPrintOrientation('portrait'); renderSection('reports')">
                        <i class="fas fa-arrows-alt-v"></i> Vertical
                    </button>
                    <button class="btn ${window.currentPrintOrientation === 'landscape' ? 'btn-primary' : 'btn-ghost'}" style="padding: 5px 12px; font-size: 0.8rem;" 
                        onclick="window.setPrintOrientation('landscape'); renderSection('reports')">
                        <i class="fas fa-arrows-alt-h"></i> Horizontal
                    </button>
                </div>
                <button class="btn btn-info" onclick="window.renderMobileDetailedReport(null, null, null, window.currentReportPayrollId)">
                    <i class="fas fa-list-alt"></i> Detalle Labores Móviles
                </button>
                <button class="btn btn-info" onclick="window.renderMobileEmployeeDeptReport(null, null, window.currentReportPayrollId)">
                    <i class="fas fa-users"></i> Detalle por Depto/Empleado
                </button>
                <button class="btn btn-info" onclick="window.renderTransferReport(window.currentReportPayrollId, window.currentReportFilter)" style="background-color: #8b5cf6;">
                    <i class="fas fa-university"></i> Reporte Transferencias
                </button>
                <button class="btn btn-primary" onclick="window.renderPaySlips(null, window.currentReportPayrollId, window.currentReportFilter)">
                    <i class="fas fa-file-invoice-dollar"></i> Imprimir Volantes
                </button>
                <button class="btn btn-primary" onclick="window.exportPayrollToExcel(null, window.currentReportPayrollId)" style="background-color: #16a34a;">
                    <i class="fas fa-file-excel"></i> Exportar XLSX
                </button>
                <button class="btn btn-primary" onclick="switchSection('cash-breakdown')" style="background-color: var(--accent-color);">
                    <i class="fas fa-money-bill-wave"></i> Desglose de Efectivo
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir Reporte
                </button>
            </div>
        </div >
            ${searchWarning}
            <div class="card mt-4 print-area">
                <h2 style="text-align: center">Resumen de Pagos por Departamento</h2>
                ${(() => {
                const bounds = getPayrollBounds(window.currentReportPayrollId);
                if (bounds && selectedPayroll) {
                    return `<p style="text-align: center; font-weight: 500; font-size: 1.1rem; color: var(--gray); margin-top: 5px; margin-bottom: 20px;">
                        Periodo: ${bounds.min} al ${bounds.max}
                    </p>`;
                }
                return '';
            })()}
                <hr class="mt-4 mb-4" style="border: 0.5px solid var(--border-color)">

                    ${(() => {
                let reportHtml = '';
                const renderedEmpIds = new Set();
                let totalGenBase = 0;
                let totalGenIncentives = 0;
                let totalGenOvertime = 0;
                let totalGenChristmas = 0;
                let totalGenBrute = 0;
                let totalGenTSS = 0;
                let totalGenISR = 0;
                let totalGenDiscounts = 0;
                let totalGenNet = 0;
                const deptSummaries = [];

                // 1. Render por Departamento
                const filteredDepts = state.departments.filter(d => filter.includes(d.name));

                filteredDepts.forEach(dept => {
                    const deptName = (dept.name || '').trim().toLowerCase();
                    const deptEmps = window.getVisibleEmployees(selectedPayroll?.periodType).filter(e => {
                        const eDept = (e.department || '').trim().toLowerCase();
                        return eDept === deptName && e.active !== false;
                    }).sort((a, b) => {
                        const nameA = `${a.firstName || ''} ${a.lastName || ''}`.trim().toLowerCase();
                        const nameB = `${b.firstName || ''} ${b.lastName || ''}`.trim().toLowerCase();
                        return nameA.localeCompare(nameB);
                    });

                    if (deptEmps.length === 0) return;

                    let deptBase = 0;
                    let deptIncentives = 0;
                    let deptOvertime = 0;
                    let deptChristmas = 0;
                    let deptBrute = 0;
                    let deptTSS = 0;
                    let deptISR = 0;
                    let deptDiscounts = 0;
                    let deptNet = 0;

                    const rows = deptEmps.map(emp => {
                        const empId = emp.idNumber || `${emp.firstName}-${emp.lastName}`;
                        renderedEmpIds.add(empId);

                        const res = calculateEmployeePayrollData(emp, selectedPayroll);

                        if (window.reportOnlyWithPayment && res.net <= 0.005) return '';

                        const empTotalDisc = (res.disc || 0) + (res.fixedDisc || 0);

                        deptBase += res.base; deptIncentives += res.inc; deptOvertime += res.ot; deptChristmas += res.chr;
                        deptBrute += (parseFloat(res.brute) || 0); deptTSS += res.tss; deptISR += res.isr; deptDiscounts += empTotalDisc; deptNet += res.net;

                        const vacRow = res.vacations > 0 ? `
                        <tr style="font-size: 0.8rem; background: rgba(var(--accent-rgb), 0.03);">
                            <td colspan="3" style="padding-left: 20px; color: var(--accent-color);">└ Vacaciones (Descanso Físico)</td>
                            <td class="td-numeric">$${res.vacations.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td colspan="8"></td>
                        </tr>` : '';

                        return `
                        <tr>
                            <td>${emp.firstName} ${emp.lastName}</td>
                            <td>${emp.idNumber || '-'}</td>
                            <td>${emp.type === 'fixed' ? 'Fijo' : 'Móvil'}</td>
                            <td class="td-numeric">$${res.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${res.inc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${res.ot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${res.chr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="font-weight: bold">$${(parseFloat(res.brute) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${res.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric">$${res.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="color: var(--danger)" ${res.fixedDisc > 0 && res.disc > 0 ? `title="Préstamos: $${res.disc.toFixed(2)} | Fijo: $${res.fixedDisc.toFixed(2)}"` : (res.fixedDisc > 0 ? `title="Descuento Fijo: $${res.fixedDisc.toFixed(2)}"` : '')}>$${empTotalDisc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="td-numeric" style="font-weight: bold; background: rgba(0,255,0,0.05)">$${res.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                        ${vacRow}
                        `;
                    }).join('');

                    deptSummaries.push({
                        name: dept.name,
                        base: deptBase,
                        incentives: deptIncentives,
                        overtime: deptOvertime,
                        christmas: deptChristmas,
                        brute: deptBrute,
                        tss: deptTSS,
                        isr: deptISR,
                        discounts: deptDiscounts,
                        net: deptNet
                    });

                    totalGenBase += deptBase;
                    totalGenIncentives += deptIncentives;
                    totalGenOvertime += deptOvertime;
                    totalGenChristmas += deptChristmas;
                    totalGenBrute += deptBrute;
                    totalGenTSS += deptTSS;
                    totalGenISR += deptISR;
                    totalGenDiscounts += deptDiscounts;
                    totalGenNet += deptNet;

                    reportHtml += `
                        <div class="dept-report-section mb-4">
                            <h3 class="text-accent">${dept.name}</h3>
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>Empleado</th>
                                        <th>Cédula</th>
                                        <th>Tipo</th>
                                        <th class="text-right">Sueldo Base</th>
                                        <th class="text-right">Incentivos</th>
                                        <th class="text-right">Extras</th>
                                        <th class="text-right">Navidad</th>
                                        <th class="text-right">Total Bruto</th>
                                        <th class="text-right">Ret. TSS</th>
                                        <th class="text-right">Ret. ISR</th>
                                        <th class="text-right">Desc.</th>
                                        <th class="text-right">Total a Pagar</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${rows}
                                </tbody>
                                 <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #ddd;">
                                    <tr>
                                        <td colspan="3" class="text-right">SUBTOTAL ${dept.name}:</td>
                                        <td class="td-numeric">$${deptBase.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptIncentives.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptOvertime.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptChristmas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptBrute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptTSS.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric">$${deptISR.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric" style="color: var(--danger)">$${deptDiscounts.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        <td class="td-numeric" style="background: var(--glass-bg)">$${deptNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    `;
                });


                // 3. Resumen por Departamento (Show if more than one dept is selected)
                if (deptSummaries.length > 0) {
                    reportHtml += `
                        <div class="dept-report-section mb-4" style="page-break-before: auto;">
                            <h3 class="text-accent" style="text-align: center; border-bottom: 2px solid var(--accent-color); padding-bottom: 10px;">RESUMEN GENERAL POR DEPARTAMENTO</h3>
                            <table class="data-table">
                                <thead>
                                    <tr>
                                        <th>Departamento</th>
                                                <th class="text-right">Sueldo Base</th>
                                                <th class="text-right">Incentivos</th>
                                                <th class="text-right">Extras</th>
                                                <th class="text-right">Navidad</th>
                                                <th class="text-right">Total Bruto</th>
                                                <th class="text-right">TSS</th>
                                                <th class="text-right">ISR</th>
                                                <th class="text-right">Desc.</th>
                                                <th class="text-right">Total Neto</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${deptSummaries.map(s => `
                                        <tr>
                                            <td style="font-weight: bold">${s.name}</td>
                                                    <td class="td-numeric">$${s.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric">$${s.incentives.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric">$${s.overtime.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric">$${s.christmas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric" style="font-weight: bold">$${s.brute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric">$${s.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric">$${s.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric" style="color: var(--danger)">$${s.discounts.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                    <td class="td-numeric" style="font-weight: bold">$${s.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        </tr>
                                    `).join('')}
                                </tbody>
                                <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #333;">
                                    <tr>
                                                                             <td class="text-right">GRAN TOTAL:</td>
                                                <td class="td-numeric">$${totalGenBase.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenIncentives.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenOvertime.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenChristmas.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenBrute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenTSS.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric">$${totalGenISR.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric" style="color: var(--danger)">$${totalGenDiscounts.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                                <td class="td-numeric" style="font-weight: bold; font-size: 1.1rem">$${totalGenNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    `;
                }

                // 4. Totales Generales (Visual Card)
                reportHtml += `
                    <div class="card mt-4" style="background: var(--glass-bg); border: 2px solid var(--accent-color)">
                        <div class="stats-row">
                            <div class="stat-card">
                                <span class="stat-label">TOTAL BRUTO</span>
                                <span class="stat-value">$${totalGenBrute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                            <div class="stat-card">
                                <span class="stat-label">RETENCIONES (TSS + ISR)</span>
                                <span class="stat-value" style="color: var(--danger)">$${(totalGenTSS + totalGenISR).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                            <div class="stat-card">
                                <span class="stat-label">TOTAL NETO A PAGAR</span>
                                <span class="stat-value" style="color: var(--success)">$${totalGenNet.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                            </div>
                        </div>
                    </div>
                `;

                // Diagnostic: Show logs that didn't match any employee
                const allLogs = selectedPayroll.dailyLogs || [];
                const emps = window.getVisibleEmployees(selectedPayroll?.periodType);
                const orphanList = allLogs.filter(l => {
                    const lName = window.normalizeName(l.employee);
                    return !emps.some(e => {
                        if (l.empReg && e.regNumber) {
                            return String(l.empReg) === String(e.regNumber);
                        }
                        return window.normalizeName(`${e.firstName} ${e.lastName}`) === lName;
                    });
                });

                if (orphanList.length > 0) {
                    const uniqueOrphans = Array.from(new Set(orphanList.map(o => o.employee)));
                    reportHtml += `
                    <div class="alert alert-warning mt-4 no-print">
                        <h4 style="margin-bottom: 10px;"><i class="fas fa-exclamation-triangle"></i> Registros de Labores no Asignados (${uniqueOrphans.length})</h4>
                        <p>Los siguientes nombres en la labor diaria NO coinciden con ningún empleado activo. El monto de estas labores NO se está sumando a ninguna nómina:</p>
                        <ul style="margin-top: 10px; column-count: 2;">
                            ${uniqueOrphans.map(name => `<li><strong>${name}</strong></li>`).join('')}
                        </ul>
                        <hr>
                        <small><strong>¿Cómo arreglarlo?</strong> Asegúrese de que el nombre del empleado sea similar al registrado. El sistema ahora es más flexible, pero si el nombre es totalmente diferente (ej: "Juan" vs "Jonathan"), deberá corregirlo.</small>
                    </div>
                `;
                }

                return reportHtml;
            })()}

                    ${state.employees.length === 0 ? '<p style="text-align: center">No hay datos para mostrar en el reporte.</p>' : ''}
            </div>
        `;


    } catch (err) {
        console.error("Error in renderReports:", err);
        container.innerHTML = `
            <div class="alert alert-danger p-5 text-center">
                <h2><i class="fas fa-bug"></i> Error al Generar Reporte</h2>
                <p class="mb-3">Ha ocurrido un error inesperado al procesar los datos de la nómina.</p>
                <div style="background: rgba(0,0,0,0.1); padding: 15px; border-radius: 5px; font-family: monospace; text-align: left; margin: 20px auto; max-width: 600px; font-size: 0.9rem; overflow-x: auto;">
                    <strong>Detalles del error:</strong><br>
                    ${err.message}<br><br>
                    <strong>Traza:</strong><br>
                    ${err.stack.split('\n').slice(0, 5).join('<br>')}
                </div>
                <button class="btn btn-primary" onclick="renderReports(document.getElementById('content-area'))">Reintentar</button>
            </div>
        `;
    }
};

const renderTSSReport = (container) => {
    const today = new Date();
    const currentMonthDefault = today.toISOString().substring(0, 7); // YYYY-MM
    
    if (!window.currentTSSMonth) window.currentTSSMonth = currentMonthDefault;
    const selectedMonth = window.currentTSSMonth;

    // Tasa Empleado
    const sfsEmpRate = state.settings.sfs_rate || 0.0304;
    const afpEmpRate = state.settings.afp_rate || 0.0287;
    const tssEmployeeRate = sfsEmpRate + afpEmpRate;

    // Tasa Empleador
    const sfsEmprRate = 0.0709;
    const afpEmprRate = 0.0710;
    const srlEmprRate = 0.0120; // Promedio Riesgo Laboral
    const tssEmployerRate = sfsEmprRate + afpEmprRate + srlEmprRate;

    let payrollEmployeeTSS = 0;
    let payrollEmployerTSS = 0;
    let payrollBaseTotal = 0;

    let vacationEmployeeTSS = 0;
    let vacationEmployerTSS = 0;
    let vacationBaseTotal = 0;

    let details = [];

    // Totales segregados
    let totSfsEmp = 0, totAfpEmp = 0;
    let totSfsEmpr = 0, totAfpEmpr = 0, totSrlEmpr = 0;

    // Payroll calculation
    const payrollDetailsMap = {};

    (state.payrollHistory || []).forEach(run => {
        const runMonth = run.closedAt ? run.closedAt.substring(0, 7) : '';
        if (runMonth === selectedMonth) {
            (run.results || []).forEach(res => {
                const empTss = (res.tss || 0);
                if (empTss > 0 && tssEmployeeRate > 0) {
                    payrollEmployeeTSS += empTss;
                    const empBaseCotizable = empTss / tssEmployeeRate;
                    const empEmployerTss = empBaseCotizable * tssEmployerRate;
                    payrollBaseTotal += empBaseCotizable;
                    payrollEmployerTSS += empEmployerTss;
                    
                    const pSfsEmp = empBaseCotizable * sfsEmpRate;
                    const pAfpEmp = empBaseCotizable * afpEmpRate;
                    const pSfsEmpr = empBaseCotizable * sfsEmprRate;
                    const pAfpEmpr = empBaseCotizable * afpEmprRate;
                    const pSrlEmpr = empBaseCotizable * srlEmprRate;

                    totSfsEmp += pSfsEmp; totAfpEmp += pAfpEmp;
                    totSfsEmpr += pSfsEmpr; totAfpEmpr += pAfpEmpr; totSrlEmpr += pSrlEmpr;

                    const idKey = res.idNumber || res.fullName || 'Desconocido';
                    if (!payrollDetailsMap[idKey]) {
                        payrollDetailsMap[idKey] = {
                            name: res.fullName || 'Desconocido',
                            idNumber: res.idNumber || '',
                            source: 'Nómina',
                            base: 0,
                            empTss: 0,
                            empEmployerTss: 0,
                            sfsEmp: 0, afpEmp: 0,
                            sfsEmpr: 0, afpEmpr: 0, srlEmpr: 0
                        };
                    }
                    const d = payrollDetailsMap[idKey];
                    d.base += empBaseCotizable;
                    d.empTss += empTss;
                    d.empEmployerTss += empEmployerTss;
                    d.sfsEmp += pSfsEmp; d.afpEmp += pAfpEmp;
                    d.sfsEmpr += pSfsEmpr; d.afpEmpr += pAfpEmpr; d.srlEmpr += pSrlEmpr;
                }
            });
        }
    });

    Object.values(payrollDetailsMap).forEach(d => details.push(d));

    // Vacation calculation
    (state.vacations || []).forEach(vac => {
        const vacMonth = vac.createdAt ? vac.createdAt.substring(0, 7) : '';
        if (vacMonth === selectedMonth && vac.applyTSS) {
            const pay = vac.totalPay || 0;
            const vacEmpTss = pay * tssEmployeeRate;
            const vacEmpEmployerTss = pay * tssEmployerRate;
            
            vacationBaseTotal += pay;
            vacationEmployeeTSS += vacEmpTss;
            vacationEmployerTSS += vacEmpEmployerTss;
            
            const vSfsEmp = pay * sfsEmpRate;
            const vAfpEmp = pay * afpEmpRate;
            const vSfsEmpr = pay * sfsEmprRate;
            const vAfpEmpr = pay * afpEmprRate;
            const vSrlEmpr = pay * srlEmprRate;

            totSfsEmp += vSfsEmp; totAfpEmp += vAfpEmp;
            totSfsEmpr += vSfsEmpr; totAfpEmpr += vAfpEmpr; totSrlEmpr += vSrlEmpr;

            details.push({
                name: vac.employeeName || 'Desconocido',
                idNumber: vac.employeeId || '',
                source: 'Vacaciones',
                base: pay,
                empTss: vacEmpTss,
                empEmployerTss: vacEmpEmployerTss,
                sfsEmp: vSfsEmp, afpEmp: vAfpEmp,
                sfsEmpr: vSfsEmpr, afpEmpr: vAfpEmpr, srlEmpr: vSrlEmpr
            });
        }
    });

    const totalEmployeeTSS = payrollEmployeeTSS + vacationEmployeeTSS;
    const totalEmployerTSS = payrollEmployerTSS + vacationEmployerTSS;
    const totalTSS = totalEmployeeTSS + totalEmployerTSS;

    // Generate Month Options from history
    const monthSet = new Set();
    monthSet.add(currentMonthDefault);
    (state.payrollHistory || []).forEach(run => {
        if (run.closedAt) monthSet.add(run.closedAt.substring(0, 7));
    });
    (state.vacations || []).forEach(vac => {
        if (vac.createdAt) monthSet.add(vac.createdAt.substring(0, 7));
    });
    
    const months = Array.from(monthSet).sort().reverse();
    
    const fmt = (num) => 'RD$ ' + num.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    container.innerHTML = `
        <div class="no-print header-action" style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
            <h1><i class="fas fa-file-medical-alt"></i> Reporte Mensual de TSS</h1>
            <div style="display: flex; gap: 15px;">
                <select class="form-control" onchange="window.currentTSSMonth = this.value; renderSection('tss-report')" style="min-width: 200px;">
                    ${months.map(m => `<option value="${m}" ${m === selectedMonth ? 'selected' : ''}>${m}</option>`).join('')}
                </select>
                <button class="btn btn-primary" onclick="window.print()"><i class="fas fa-print"></i> Imprimir Reporte</button>
            </div>
        </div>
        
        <div class="card printable-page" style="padding: 30px;">
            <div style="text-align: center; margin-bottom: 30px; border-bottom: 2px solid #ddd; padding-bottom: 20px;">
                <h2 style="margin: 0; font-size: 24px; color: #333;">${state.settings.companyName || 'NóminaApp'}</h2>
                <p style="margin: 5px 0 0; font-weight: bold; font-size: 18px; color: #555;">Reporte de Aportes y Retenciones a la TSS (Desglosado)</p>
                <p style="margin: 5px 0 0; color: #777;">Periodo: <strong>${selectedMonth}</strong></p>
            </div>
            
            <div style="margin-bottom: 20px;">
                <p>Este reporte consolida las retenciones realizadas a los empleados y los aportes estimados del empleador para la Tesorería de la Seguridad Social (TSS).</p>
                <div style="display: flex; gap: 40px; font-size: 0.9rem; color: #666; margin-top: 15px;">
                    <div>
                        <strong>Tasa Empleado: ${(tssEmployeeRate * 100).toFixed(2)}%</strong>
                        <ul style="margin-top: 5px; padding-left: 20px;">
                            <li>SFS (Salud): ${(sfsEmpRate * 100).toFixed(2)}%</li>
                            <li>AFP (Pensión): ${(afpEmpRate * 100).toFixed(2)}%</li>
                        </ul>
                    </div>
                    <div>
                        <strong>Tasa Empleador: ${(tssEmployerRate * 100).toFixed(2)}%</strong>
                        <ul style="margin-top: 5px; padding-left: 20px;">
                            <li>SFS (Salud): ${(sfsEmprRate * 100).toFixed(2)}%</li>
                            <li>AFP (Pensión): ${(afpEmprRate * 100).toFixed(2)}%</li>
                            <li>SRL (Riesgo Laboral): ${(srlEmprRate * 100).toFixed(2)}%</li>
                        </ul>
                    </div>
                </div>
            </div>

            <h3 style="border-bottom: 1px solid #eee; padding-bottom: 10px; margin-top: 30px;"><i class="fas fa-chart-pie"></i> Resumen de Aportes y Retenciones</h3>
            <table class="data-table" style="width: 100%; margin-top: 10px;">
                <thead>
                    <tr>
                        <th style="text-align: left;">Concepto de Seguro</th>
                        <th style="text-align: right; background: #fafafa; color: #333;">Base Cotizable</th>
                        <th style="text-align: right; color: #d32f2f;">Retención Empleado</th>
                        <th style="text-align: right; color: #1976d2;">Aporte Empleador</th>
                        <th style="text-align: right; font-weight: bold; background: #fafafa; color: #333;">Total a Pagar</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td><strong>Seguro Familiar de Salud (SFS)</strong></td>
                        <td style="text-align: right; background: #fafafa; color: #333;">${fmt(payrollBaseTotal + vacationBaseTotal)}</td>
                        <td style="text-align: right; color: #d32f2f;">${fmt(totSfsEmp)}</td>
                        <td style="text-align: right; color: #1976d2;">${fmt(totSfsEmpr)}</td>
                        <td style="text-align: right; font-weight: bold; background: #fafafa; color: #333;">${fmt(totSfsEmp + totSfsEmpr)}</td>
                    </tr>
                    <tr>
                        <td><strong>Fondo de Pensiones (AFP)</strong></td>
                        <td style="text-align: right; background: #fafafa; color: #333;">${fmt(payrollBaseTotal + vacationBaseTotal)}</td>
                        <td style="text-align: right; color: #d32f2f;">${fmt(totAfpEmp)}</td>
                        <td style="text-align: right; color: #1976d2;">${fmt(totAfpEmpr)}</td>
                        <td style="text-align: right; font-weight: bold; background: #fafafa; color: #333;">${fmt(totAfpEmp + totAfpEmpr)}</td>
                    </tr>
                    <tr>
                        <td><strong>Seguro Riesgos Laborales (SRL)</strong></td>
                        <td style="text-align: right; background: #fafafa; color: #333;">${fmt(payrollBaseTotal + vacationBaseTotal)}</td>
                        <td style="text-align: right; color: #d32f2f;">-</td>
                        <td style="text-align: right; color: #1976d2;">${fmt(totSrlEmpr)}</td>
                        <td style="text-align: right; font-weight: bold; background: #fafafa; color: #333;">${fmt(totSrlEmpr)}</td>
                    </tr>
                    <tr style="border-top: 2px solid #333;">
                        <td style="font-size: 1.1rem;"><strong>TOTALES GENERALES</strong></td>
                        <td style="text-align: right; font-weight: bold; background: #fafafa; color: #333; font-size: 1.1rem;">${fmt(payrollBaseTotal + vacationBaseTotal)}</td>
                        <td style="text-align: right; color: #d32f2f; font-weight: bold; font-size: 1.1rem;">${fmt(totalEmployeeTSS)}</td>
                        <td style="text-align: right; color: #1976d2; font-weight: bold; font-size: 1.1rem;">${fmt(totalEmployerTSS)}</td>
                        <td style="text-align: right; font-weight: bold; background: #e8f5e9; color: #2e7d32; font-size: 1.1rem;">${fmt(totalTSS)}</td>
                    </tr>
                </tbody>
            </table>

            <h3 style="border-bottom: 1px solid #eee; padding-bottom: 10px; margin-top: 40px; page-break-before: always;"><i class="fas fa-users"></i> Desglose Detallado por Empleado</h3>
            <table class="data-table" style="width: 100%; margin-top: 10px; font-size: 0.75rem;">
                <thead>
                    <tr>
                        <th style="text-align: left;" rowspan="2">Empleado</th>
                        <th style="text-align: left;" rowspan="2">Cédula</th>
                        <th style="text-align: center;" rowspan="2">Origen</th>
                        <th style="text-align: right;" rowspan="2">Base Cotizable</th>
                        <th style="text-align: center; color: #d32f2f; border-bottom: 1px solid #ccc; background: #fff5f5;" colspan="3">Retención Empleado</th>
                        <th style="text-align: center; color: #1976d2; border-bottom: 1px solid #ccc; background: #f0f7ff;" colspan="4">Aporte Empleador</th>
                    </tr>
                    <tr>
                        <th style="text-align: right; color: #d32f2f; background: #fff5f5;">SFS</th>
                        <th style="text-align: right; color: #d32f2f; background: #fff5f5;">AFP</th>
                        <th style="text-align: right; color: #b71c1c; font-weight: bold; background: #ffebee;">Total Emp.</th>
                        <th style="text-align: right; color: #1976d2; background: #f0f7ff;">SFS</th>
                        <th style="text-align: right; color: #1976d2; background: #f0f7ff;">AFP</th>
                        <th style="text-align: right; color: #1976d2; background: #f0f7ff;">SRL</th>
                        <th style="text-align: right; color: #0d47a1; font-weight: bold; background: #e3f2fd;">Total Empr.</th>
                    </tr>
                </thead>
                <tbody>
                    ${details.length > 0 ? details.map(d => `
                        <tr>
                            <td><strong>${d.name}</strong></td>
                            <td>${d.idNumber || '-'}</td>
                            <td style="text-align: center;"><span style="background: ${d.source === 'Nómina' ? '#e3f2fd' : '#fff3e0'}; color: ${d.source === 'Nómina' ? '#0d47a1' : '#e65100'}; font-weight: bold; padding: 2px 8px; border-radius: 10px; font-size: 0.7rem;">${d.source}</span></td>
                            <td style="text-align: right;">${fmt(d.base)}</td>
                            <td style="text-align: right; color: #d32f2f; background: #fffcfc;">${fmt(d.sfsEmp)}</td>
                            <td style="text-align: right; color: #d32f2f; background: #fffcfc;">${fmt(d.afpEmp)}</td>
                            <td style="text-align: right; color: #b71c1c; font-weight: bold; background: #fff5f5;">${fmt(d.empTss)}</td>
                            <td style="text-align: right; color: #1976d2; background: #f8fbff;">${fmt(d.sfsEmpr)}</td>
                            <td style="text-align: right; color: #1976d2; background: #f8fbff;">${fmt(d.afpEmpr)}</td>
                            <td style="text-align: right; color: #1976d2; background: #f8fbff;">${fmt(d.srlEmpr)}</td>
                            <td style="text-align: right; color: #0d47a1; font-weight: bold; background: #f0f7ff;">${fmt(d.empEmployerTss)}</td>
                        </tr>
                    `).join('') : `<tr><td colspan="11" style="text-align: center; color: #999; padding: 20px;">No hay registros cotizables en este periodo.</td></tr>`}
                </tbody>
            </table>
            
            <div style="margin-top: 30px; font-size: 0.8rem; color: #888; text-align: justify; line-height: 1.4;">
                * <strong>Nota aclaratoria:</strong> Este documento es de uso interno para fines de cuadre o estimación y no sustituye la factura oficial emitida por el Sistema Único de Información y Recaudo (SUIR) de la TSS. Los montos exactos pueden variar ligeramente debido al redondeo que aplica la TSS a nivel de cada empleado y el cálculo del SRL según el riesgo específico de la empresa.
            </div>
        </div>
    `;
};

window.toggleReportDept = (deptName) => {
    if (!Array.isArray(window.currentReportFilter)) window.currentReportFilter = [];
    const index = window.currentReportFilter.indexOf(deptName);
    if (index === -1) {
        window.currentReportFilter.push(deptName);
    } else {
        window.currentReportFilter.splice(index, 1);
    }
    renderSection('reports');
};

window.selectAllReportDepts = (select) => {
    if (select) {
        window.currentReportFilter = state.departments.map(d => d.name);
    } else {
        window.currentReportFilter = [];
    }
    renderSection('reports');
};

window.renderTransferReport = (payrollId, filterDepts) => {
    const container = document.getElementById('content-area');
    let selectedPayroll;
    
    let hIdx = null;
    
    if (payrollId !== undefined && payrollId !== null) {
        if (typeof payrollId === 'string' && payrollId.startsWith('history_')) {
            hIdx = parseInt(payrollId.replace('history_', ''));
            selectedPayroll = state.payrollHistory[hIdx];
        } else if (typeof payrollId === 'number') {
            hIdx = payrollId;
            selectedPayroll = state.payrollHistory[payrollId];
        } else {
            selectedPayroll = (state.activePayrolls || []).find(p => String(p.id) === String(payrollId));
        }
    } else {
        selectedPayroll = (state.activePayrolls || [])[0];
    }
    
    if (!selectedPayroll) {
        alert("Seleccione una nómina activa primero.");
        return;
    }

    const isHistorical = !!selectedPayroll.results;

    let reportHtml = `
        <div class="header-action no-print">
            <h1>Reporte de Pagos por Transferencia</h1>
            <div>
                <button class="btn btn-secondary" onclick="${isHistorical ? 'window.viewHistoricalPayroll(' + hIdx + ')' : "renderSection('reports')"}">
                    <i class="fas fa-arrow-left"></i> Volver
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir
                </button>
            </div>
        </div>
        <div class="card mt-4 print-area">
            <h2 style="text-align: center; margin-bottom: 5px;">Reporte de Pagos por Transferencia</h2>
            <p style="text-align: center; font-weight: 500; color: var(--gray); margin-bottom: 20px;">
                Nómina: ${selectedPayroll.payrollName || selectedPayroll.name || 'Sin nombre'}
            </p>
    `;

    let totalTransfer = 0;
    const filteredDepts = state.departments.filter(d => filterDepts.includes(d.name));
    
    // Get all relevant data lines
    let allData = [];
    
    if (isHistorical) {
        allData = selectedPayroll.results.filter(r => {
            const pm = r.paymentMethod || 'cash';
            if (pm !== 'transfer') {
                // Look up employee as fallback
                const emp = state.employees.find(e => (e.idNumber && r.idNumber && e.idNumber === r.idNumber) || window.normalizeName(e.firstName + ' ' + e.lastName) === window.normalizeName(r.fullName));
                if (!emp || emp.paymentMethod !== 'transfer') return false;
                r.bankName = emp.bankName || '';
                r.accountNumber = emp.accountNumber || '';
                r.regNumber = emp.regNumber || '-';
            }
            return true;
        }).map(r => {
            const emp = state.employees.find(e => (e.idNumber && r.idNumber && e.idNumber === r.idNumber) || window.normalizeName(e.firstName + ' ' + e.lastName) === window.normalizeName(r.fullName)) || {};
            return {
                dept: (r.dept || 'Sin Departamento').trim().toLowerCase(),
                regNumber: r.regNumber || emp.regNumber || '-',
                fullName: r.fullName,
                idNumber: r.idNumber || '-',
                bankName: r.bankName || emp.bankName || '-',
                accountNumber: r.accountNumber || emp.accountNumber || '-',
                net: r.net || 0
            };
        });
    } else {
        const emps = window.getVisibleEmployees(selectedPayroll?.periodType).filter(e => e.active !== false && e.paymentMethod === 'transfer');
        emps.forEach(emp => {
            const res = calculateEmployeePayrollData(emp, selectedPayroll);
            allData.push({
                dept: (emp.department || '').trim().toLowerCase(),
                regNumber: emp.regNumber || '-',
                fullName: `${emp.firstName} ${emp.lastName}`,
                idNumber: emp.idNumber || '-',
                bankName: emp.bankName || '-',
                accountNumber: emp.accountNumber || '-',
                net: res.net || 0
            });
        });
    }

    filteredDepts.forEach(dept => {
        const deptName = (dept.name || '').trim().toLowerCase();
        const deptData = allData.filter(d => d.dept === deptName);

        if (deptData.length === 0) return;

        let deptTotal = 0;
        let rows = '';

        deptData.forEach(data => {
            if (window.reportOnlyWithPayment && data.net <= 0.005) return;

            deptTotal += data.net;
            totalTransfer += data.net;

            rows += `
                <tr>
                    <td>${data.regNumber}</td>
                    <td>${data.fullName}</td>
                    <td>${data.idNumber}</td>
                    <td>${data.bankName}</td>
                    <td>${data.accountNumber}</td>
                    <td class="td-numeric" style="font-weight: bold;">$${data.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
            `;
        });

        if (rows) {
            reportHtml += `
                <h3 style="margin-top: 30px; margin-bottom: 10px; color: var(--accent-color); border-bottom: 2px solid var(--accent-color); padding-bottom: 5px;">
                    Departamento: ${dept.name}
                </h3>
                <table class="data-table" style="table-layout: fixed; width: 100%;">
                    <thead>
                        <tr>
                            <th style="width: 8%;">Nº Emp.</th>
                            <th style="width: 30%;">Nombre Completo</th>
                            <th style="width: 15%;">Cédula</th>
                            <th style="width: 17%;">Banco</th>
                            <th style="width: 15%;">Cuenta</th>
                            <th class="text-right" style="width: 15%;">Total a Cobrar</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${rows}
                    </tbody>
                    <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #ddd;">
                        <tr>
                            <td colspan="5" class="text-right">SUBTOTAL ${dept.name}:</td>
                            <td class="td-numeric">$${deptTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        </tr>
                    </tfoot>
                </table>
            `;
        }
    });

    if (totalTransfer === 0) {
        reportHtml += `<p style="text-align: center; margin-top: 30px;">No hay empleados con pago por transferencia en los departamentos seleccionados que tengan cobro en esta nómina.</p>`;
    } else {
        reportHtml += `
            <div style="margin-top: 30px; text-align: right; padding: 15px; background: var(--glass-bg); border-radius: 8px; border: 2px solid var(--accent-color);">
                <span style="font-size: 1.2rem; font-weight: bold; color: var(--gray);">TOTAL GENERAL TRANSFERENCIAS: </span>
                <span style="font-size: 1.5rem; font-weight: bold; color: var(--success); margin-left: 10px;">
                    $${totalTransfer.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
            </div>
        `;
    }

    reportHtml += `</div>`;
    container.innerHTML = reportHtml;
};

// --- Module: Employee Record (Historical Earnings) ---
const renderEmployeeRecord = (container) => {
    const history = state.payrollHistory || [];

    // Initialization of local state for the view
    if (!window.empRecordData) {
        window.empRecordData = {
            employeeName: '',
            startDate: new Date(new Date().getFullYear(), 0, 1).toISOString().split('T')[0], // Jan 1st
            endDate: new Date().toISOString().split('T')[0]
        };
    }

    const data = window.empRecordData;

    // Filter results based on current selection
    let records = [];
    if (data.employeeName) {
        history.forEach(run => {
            const runDate = run.closedAt ? run.closedAt.split('T')[0] : (run.periodEnd || '');
            if (runDate >= data.startDate && runDate <= data.endDate) {
                const res = run.results.find(r => (r.fullName || '').trim().toLowerCase() === data.employeeName.trim().toLowerCase());
                if (res) {
                    records.push({
                        payrollName: run.payrollName || run.name,
                        date: runDate,
                        base: res.base || 0,
                        inc: res.inc || res.incentives || 0,
                        ot: res.ot || res.overtime || 0,
                        chr: res.chr || res.christmas || 0,
                        brute: res.brute || 0,
                        tss: res.tss || 0,
                        isr: res.isr || 0,
                        disc: (res.disc || res.discounts || 0) + (res.fixedDisc !== undefined ? (res.fixedDisc || 0) : Math.max(0, +((res.brute || 0) - (res.tss || 0) - (res.isr || 0) - (res.disc || 0) - (res.net || 0)).toFixed(2))),
                        net: res.net || 0
                    });
                }
            }
        });
    }

    // Totals
    const totals = records.reduce((acc, r) => {
        acc.base += r.base; acc.inc += r.inc; acc.ot += r.ot;
        acc.chr += r.chr; acc.brute += r.brute; acc.tss += r.tss;
        acc.isr += r.isr; acc.disc += r.disc; acc.net += r.net;
        return acc;
    }, { base: 0, inc: 0, ot: 0, chr: 0, brute: 0, tss: 0, isr: 0, disc: 0, net: 0 });

    container.innerHTML = `
            <div class="header-action no-print">
                    <h1>Récord de Ganancias por Empleado</h1>
                    <div style="display: flex; gap: 10px;">
                        <button class="btn btn-secondary" onclick="window.print()">
                            <i class="fas fa-print"></i> Imprimir Récord
                        </button>
                    </div>
                </div>

                <div class="card mt-4 no-print">
                    <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap: 15px; align-items: flex-end;">
                        <div class="form-group mb-0">
                            <label>Seleccionar Empleado</label>
                            <select id="rec-emp-select" class="form-control" onchange="window.updateEmpRecord('employeeName', this.value)">
                                <option value="">Seleccione un empleado...</option>
                                ${window.getVisibleEmployees().map(e => `<option value="${e.firstName} ${e.lastName}" ${data.employeeName === `${e.firstName} ${e.lastName}` ? 'selected' : ''}>${e.firstName} ${e.lastName}</option>`).join('')}
                            </select>
                        </div>
                        <div class="form-group mb-0">
                            <label>Desde</label>
                            <input type="date" class="form-control" value="${data.startDate}" onchange="window.updateEmpRecord('startDate', this.value)">
                        </div>
                        <div class="form-group mb-0">
                            <label>Hasta</label>
                            <input type="date" class="form-control" value="${data.endDate}" onchange="window.updateEmpRecord('endDate', this.value)">
                        </div>
                        <button class="btn btn-primary" style="height: 42px;" onclick="renderSection('employee-record')">
                            <i class="fas fa-search"></i> Generar Reporte
                        </button>
                    </div>
                </div>

                <div class="card mt-4 print-area landscape-print">
                    <div class="record-print-header" style="text-align: center; margin-bottom: 25px;">
                        <h2 style="margin-bottom: 5px;">DETALLE DE GANANCIAS POR NÓMINA</h2>
                        <h3 style="color: var(--accent-color);">${data.employeeName || 'Seleccione un empleado'}</h3>
                        <p style="color: var(--gray);">Rango: ${data.startDate} al ${data.endDate}</p>
                    </div>

                    <table class="data-table">
                        <thead>
                            <tr>
                                <th>Nómina</th>
                                <th>Cierre</th>
                                <th class="text-right">Sueldo Base</th>
                                <th class="text-right">Incentivos</th>
                                <th class="text-right">Extras</th>
                                <th class="text-right">Navidad</th>
                                <th class="text-right">Total Bruto</th>
                                <th class="text-right">TSS</th>
                                <th class="text-right">ISR</th>
                                <th class="text-right">Descuentos</th>
                                <th class="text-right">Neto Pagado</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${records.length > 0 ? records.map(r => `
                                <tr>
                                    <td style="font-weight: 500;">${r.payrollName}</td>
                                    <td>${r.date}</td>
                                    <td class="td-numeric">$${r.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric">$${r.inc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric">$${r.ot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric">$${r.chr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="font-weight: 600;">$${r.brute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="color: var(--danger); font-size: 0.85rem;">$${r.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="color: var(--danger); font-size: 0.85rem;">$${r.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="color: var(--danger); font-size: 0.85rem;">$${r.disc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="td-numeric" style="font-weight: bold; background: rgba(0,255,0,0.03);">$${r.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                            `).join('') : `<tr><td colspan="11" style="text-align: center; padding: 40px; color: var(--gray);">No se encontraron registros en el rango seleccionado.</td></tr>`}
                        </tbody>
                        ${records.length > 0 ? `
                        <tfoot>
                            <tr style="font-weight: bold; background: var(--glass-bg); border-top: 2px solid var(--border-color);">
                                <td colspan="2">TOTALES ACUMULADOS</td>
                                <td class="td-numeric">$${totals.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.inc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.ot.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.chr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.brute.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric">$${totals.disc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                <td class="td-numeric" style="color: var(--success); font-size: 1.1rem;">$${totals.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            </tr>
                        </tfoot>
                        ` : ''}
                    </table>
                </div>
        `;

    window.updateEmpRecord = (key, val) => {
        window.empRecordData[key] = val;
        if (key === 'employeeName') renderSection('employee-record');
    };
};

// --- Module: Payroll Entry (Journal Entry) ---
const renderPayrollEntry = (container) => {
    const getRunId = (run) => run.id || (run.closedAt ? new Date(run.closedAt).getTime() : null);

    const hasActive = state.activePayrolls && state.activePayrolls.length > 0;
    const hasHistory = state.payrollHistory && state.payrollHistory.length > 0;

    if (!hasActive && !hasHistory) {
        container.innerHTML = `
            <div class="header-action">
                <h1>Entrada de Nómina</h1>
                    </div >
            <div class="card mt-4">
                <div class="status-box warning">
                    <p>No hay nóminas activas ni históricas para visualizar.</p>
                </div>
            </div>
        `;
        return;
    }

    // State for selected payroll in this view
    if (window.selectedEntryRunId === undefined) {
        const best = window.getBestActivePayroll();
        window.selectedEntryRunId = hasActive ? best.id : getRunId(state.payrollHistory[0]);
    }

    const currentRunId = window.selectedEntryRunId;
    let isHistorical = false;

    // First try to find in active payrolls
    let run = hasActive ? state.activePayrolls.find(p => p.id == currentRunId) : null;

    if (!run) {
        run = (state.payrollHistory || []).find(h => getRunId(h) == currentRunId);
        if (run) isHistorical = true;
    }

    const searchWarning = state.globalSearchQuery ? `
        <div class="status-box warning no-print" style="margin-bottom: 20px; font-size: 0.9rem;">
            <i class="fas fa-exclamation-triangle"></i> 
            <strong>Aviso:</strong> Filtrando por: "<strong>${state.globalSearchQuery}</strong>". <span style="text-decoration: underline; cursor: pointer;" onclick="document.getElementById('global-search').value = ''; state.globalSearchQuery = ''; renderSection('payroll-entry');">Limpiar</span>
        </div>
    ` : '';

    if (!run) {
        // Fallback to first active or first historical
        run = hasActive ? state.activePayrolls[0] : state.payrollHistory[0];
        window.selectedEntryRunId = getRunId(run);
        isHistorical = !hasActive || getRunId(run) != state.activePayrolls[0].id;
    }

    if (window.selectedEntryDept === undefined) {
        window.selectedEntryDept = 'all';
    }
    const filterDept = window.selectedEntryDept;

    const debits = {}; // key: "Account|Activity", value: amount
    let totalCredits = {
        tss: 0,
        isr: 0,
        disc: 0,
        fixedDisc: 0,
        net: 0
    };

    // Aggregation Logic
    if (isHistorical && run.results) {
        // Historical Case: Use saved results for credits
        run.results.forEach(res => {
            const dept = res.dept || res.department || 'Sin clasificar';
            if (!window.hasDepartmentAccess(dept)) return;
            if (filterDept !== 'all' && dept !== filterDept) return;
            
            totalCredits.tss += (res.tss || 0);
            totalCredits.isr += (res.isr || 0);
            totalCredits.disc += (res.disc || 0);
            totalCredits.fixedDisc += (res.fixedDisc !== undefined ? (res.fixedDisc || 0) : Math.max(0, +((res.brute || 0) - (res.tss || 0) - (res.isr || 0) - (res.disc || 0) - (res.net || 0)).toFixed(2)));
            totalCredits.net += (res.net || 0);

            const empType = res.type || (empCheck ? empCheck.type : '');
            
            if (empType === 'fixed') {
                const op = res.operation || (empCheck ? empCheck.operation : 'Sin Cuenta') || 'Sin Cuenta';
                const act = res.activity || (empCheck ? empCheck.activity : '-') || '-';
                const key = `${op}|${act}`;
                debits[key] = (debits[key] || 0) + (res.base || 0) + (res.vacations || 0);
            }

            const inc = res.incentives || res.inc || 0;
            if (inc > 0) {
                const incKey = `${state.settings.payrollAccounts?.incentives || 'Incentivos Pendiente'}|-`;
                debits[incKey] = (debits[incKey] || 0) + inc;
            }
            
            const ot = res.overtime || res.ot || 0;
            if (ot > 0) {
                const otKey = `${state.settings.payrollAccounts?.overtime || 'Horas Extras Pendiente'}|-`;
                debits[otKey] = (debits[otKey] || 0) + ot;
            }
            
            const chr = res.christmas || res.chr || 0;
            if (chr > 0) {
                const chrKey = `${state.settings.payrollAccounts?.christmas || 'Navidad Pendiente'}|-`;
                debits[chrKey] = (debits[chrKey] || 0) + chr;
            }
        });

        // For Historical Debits (Mobile and Global accounts)
        // Mobile: Add all dailyLogs unconditionally just as they were saved.
        const getResForLog = (l) => {
            let emp = null;
            if (l.empReg) emp = state.employees.find(e => String(e.regNumber) === String(l.empReg));
            if (!emp) emp = state.employees.find(e => window.normalizeName(`${e.firstName} ${e.lastName}`) === window.normalizeName(l.employee));
            
            let resMatch = null;
            if (emp) {
                const safeId = emp.idNumber ? String(emp.idNumber).trim() : '';
                // Only trust idNumber if it looks like a real CEDULA (length >= 9) to prevent collisions on "-", "0", "N/A"
                if (safeId.length >= 9) {
                    resMatch = run.results.find(r => r.idNumber === safeId);
                }
                if (!resMatch) {
                    resMatch = run.results.find(r => window.normalizeName(r.fullName) === window.normalizeName(`${emp.firstName} ${emp.lastName}`));
                }
            }
            if (!resMatch) resMatch = run.results.find(r => window.normalizeName(r.fullName) === window.normalizeName(l.employee));
            
            return { resMatch, emp };
        };

        const logs = run.dailyLogs || [];
        logs.forEach(l => {
            if (l.status === 'anulado') return;
            
            const { resMatch, emp } = getResForLog(l);
            let dept = 'Sin clasificar';
            
            if (resMatch) {
                dept = resMatch.dept || resMatch.department || 'Sin clasificar';
            } else if (emp) {
                dept = emp.department || 'Sin clasificar';
            }
            
            if (!window.hasDepartmentAccess(dept)) return;
            if (filterDept !== 'all' && dept !== filterDept) return;
            const key = `${l.op || 'Sin Cuenta'}|${l.act || '-'}`;
            debits[key] = (debits[key] || 0) + (parseFloat(l.amount) || 0);
        });

    } else {
        // Active Case or Fallback: Calculate fresh
        window.getVisibleEmployees(run?.periodType).filter(e => {
            if (e.active === false) return false;
            if (filterDept !== 'all' && e.department !== filterDept) return false;
            return true;
        }).forEach(emp => {
            const data = calculateEmployeePayrollData(emp, run);
            const empFullName = `${emp.firstName} ${emp.lastName} `;

            totalCredits.tss += data.tss;
            totalCredits.isr += data.isr;
            totalCredits.disc += data.disc;
            totalCredits.fixedDisc += (data.fixedDisc || 0);
            totalCredits.net += data.net;

            if (emp.type === 'fixed') {
                const key = `${emp.operation || 'Sin Cuenta'}|${emp.activity || '-'}`;
                debits[key] = (debits[key] || 0) + (data.base || 0) + (data.vacations || 0);
            } else {
                const normalizedEmpName = window.normalizeName(empFullName);
                const logs = (run.dailyLogs || []).filter(l => {
                    if (l.status === 'anulado') return false;
                    const logName = window.normalizeName(l.employee);
                    const nameMatches = (logName === normalizedEmpName);
                    const nameSimilar = logName.includes(normalizedEmpName) || normalizedEmpName.includes(logName);

                    if (l.empReg && emp.regNumber) {
                        if (String(l.empReg) === String(emp.regNumber)) {
                            if (!nameSimilar && logName !== '') return false;
                            return true;
                        }
                        return false;
                    }
                    return nameMatches;
                });
                logs.forEach(l => {
                    const key = `${l.op || 'Sin Cuenta'}|${l.act || '-'}`;
                    debits[key] = (debits[key] || 0) + (parseFloat(l.amount) || 0);
                });
            }

            if (data.inc > 0) {
                const incKey = `${state.settings.payrollAccounts?.incentives || 'Incentivos Pendiente'}|-`;
                debits[incKey] = (debits[incKey] || 0) + data.inc;
            }
            if (data.ot > 0) {
                const otKey = `${state.settings.payrollAccounts?.overtime || 'Horas Extras Pendiente'}|-`;
                debits[otKey] = (debits[otKey] || 0) + data.ot;
            }
            if (data.chr > 0) {
                const chrKey = `${state.settings.payrollAccounts?.christmas || 'Navidad Pendiente'}|-`;
                debits[chrKey] = (debits[chrKey] || 0) + data.chr;
            }
        });
    }

    const totalDebitAmount = Object.values(debits).reduce((a, b) => a + b, 0);
    const totalCreditAmount = totalCredits.tss + totalCredits.isr + totalCredits.disc + totalCredits.fixedDisc + totalCredits.net;

    const getAccNum = (name) => {
        const op = state.operations.find(o => o.name === name);
        return op ? op.account : name;
    };

    const getActVal = (name) => {
        if (name === '-') return '-';
        const act = state.activities.find(a => a.name === name);
        return act ? act.value : name;
    };

    if (window.payrollEntryViewMode === undefined) {
        window.payrollEntryViewMode = 'summary';
    }
    const viewMode = window.payrollEntryViewMode;

    container.innerHTML = `
            <div class="header-action">
                    <div>
                        <h1>Entrada de Nómina</h1>
                        <div class="mt-2 no-print" style="display: flex; gap: 5px;">
                            <button class="btn ${viewMode === 'summary' ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="window.payrollEntryViewMode = 'summary'; renderSection('payroll-entry')">
                                <i class="fas fa-list"></i> Resumen (Diario)
                            </button>
                            <button class="btn ${viewMode === 'detail' ? 'btn-primary' : 'btn-secondary'} btn-sm" onclick="window.payrollEntryViewMode = 'detail'; renderSection('payroll-entry')">
                                <i class="fas fa-user-tag"></i> Detalle por Trabajador
                            </button>
                        </div>
                    </div>
                    <div style="display: flex; gap: 10px; align-items: flex-end;">
                        <div class="no-print">
                            <label style="display: block; font-size: 0.8rem; margin-bottom: 4px;">Seleccionar Departamento:</label>
                            <select class="form-control" style="width: 200px;" onchange="window.selectedEntryDept = this.value; renderSection('payroll-entry')">
                                <option value="all" ${filterDept === 'all' ? 'selected' : ''}>Todos los Departamentos</option>
                                ${(state.departments || []).map(d => `<option value="${d.name}" ${filterDept === d.name ? 'selected' : ''}>${d.name}</option>`).join('')}
                            </select>
                        </div>
                        <div class="no-print">
                            <label style="display: block; font-size: 0.8rem; margin-bottom: 4px;">Seleccionar Nómina:</label>
                            <select class="form-control" style="width: 250px;" onchange="window.selectedEntryRunId = this.value; renderSection('payroll-entry')">
                                ${(state.activePayrolls || []).length > 0 ? `<optgroup label="Nóminas Abiertas">` : ''}
                                ${(state.activePayrolls || []).map(p => `<option value="${p.id}" ${currentRunId == p.id ? 'selected' : ''}>${p.name}</option>`).join('')}
                                ${(state.activePayrolls || []).length > 0 ? `</optgroup>` : ''}
                                
                                ${(state.payrollHistory || []).length > 0 ? `<optgroup label="Histórico">` : ''}
                                ${(state.payrollHistory || []).map(h => {
        const rid = getRunId(h);
        return `<option value="${rid}" ${currentRunId == rid ? 'selected' : ''}>${h.payrollName || h.name} (${h.periodStart})</option>`;
    }).join('')}
                            </select>
                        </div>
                        <button class="btn btn-secondary no-print" onclick="downloadPayrollEntryExcel()">
                            <i class="fas fa-file-excel"></i> Exportar Excel
                        </button>
                        <button class="btn btn-primary no-print" onclick="window.print()">
                            <i class="fas fa-print"></i> Imprimir
                        </button>
                    </div>
                </div >

            <div class="card mt-4 print-area" id="journal-entry-container">
                <div style="text-align: center; margin-bottom: 25px;">
                    <h2 style="margin: 0; color: var(--primary);">${viewMode === 'summary' ? 'ENTRADA DE DIARIO - NÓMINA' : 'CARGOS POR TRABAJADOR - NÓMINA'}</h2>
                    <p style="margin: 5px 0; font-weight: 600;">${run.name || run.payrollName}</p>
                    <p class="text-gray" style="font-size: 0.9rem;">Fecha de Proceso: ${new Date().toLocaleDateString()}</p>
                </div>

                ${viewMode === 'summary' ? `
                        <table class="journal-table" id="payroll-journal-table">
                            <thead>
                                <tr>
                                    <th class="description-col">DESCRIPCION</th>
                                    <th class="account-col">CUENTA CONTABLE</th>
                                    <th class="activity-col">ACTIVIDAD</th>
                                    <th class="amount-col">DEBITO</th>
                                    <th class="amount-col">CREDITO</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${Object.entries(debits).map(([key, amount]) => {
        const [accountName, activity] = key.split('|');
        return `
                                        <tr>
                                            <td>EXPENSE: ${accountName}</td>
                                            <td>${getAccNum(accountName)}</td>
                                            <td class="activity-col">${getActVal(activity)}</td>
                                            <td class="amount-col">$${amount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                            <td class="amount-col"></td>
                                        </tr>
                                    `;
    }).join('')}

                                ${totalCredits.tss > 0 ? (() => {
                                    const sfsRate = state.settings.sfs_rate || 0.0304;
                                    const afpRate = state.settings.afp_rate || 0.0287;
                                    const totalRate = sfsRate + afpRate;
                                    const sfsRatio = totalRate > 0 ? (sfsRate / totalRate) : (0.0304 / 0.0591);
                                    const afpRatio = totalRate > 0 ? (afpRate / totalRate) : (0.0287 / 0.0591);
                                    
                                    const sfsAmt = totalCredits.tss * sfsRatio;
                                    const afpAmt = totalCredits.tss * afpRatio;
                                    
                                    return `
                                    <tr>
                                        <td>RETENCION SFS</td>
                                        <td>${getAccNum(state.settings.payrollAccounts?.sfs) || 'Pendiente Config.'}</td>
                                        <td class="activity-col"></td>
                                        <td class="amount-col"></td>
                                        <td class="amount-col">$${sfsAmt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                    <tr>
                                        <td>RETENCION AFP</td>
                                        <td>${getAccNum(state.settings.payrollAccounts?.afp) || 'Pendiente Config.'}</td>
                                        <td class="activity-col"></td>
                                        <td class="amount-col"></td>
                                        <td class="amount-col">$${afpAmt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                    `;
                                })() : ''}

                                ${totalCredits.isr > 0 ? `
                                    <tr>
                                        <td>RETENCION ISR</td>
                                        <td>${getAccNum(state.settings.payrollAccounts?.isr) || 'Pendiente Config.'}</td>
                                        <td class="activity-col"></td>
                                        <td class="amount-col"></td>
                                        <td class="amount-col">$${totalCredits.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                ` : ''}

                                ${totalCredits.disc > 0 ? `
                                    <tr>
                                        <td>DESCUENTOS / CXC</td>
                                        <td>${getAccNum(state.settings.payrollAccounts?.discounts) || 'Pendiente Config.'}</td>
                                        <td class="activity-col"></td>
                                        <td class="amount-col"></td>
                                        <td class="amount-col">$${totalCredits.disc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                ` : ''}

                                ${totalCredits.fixedDisc > 0 ? `
                                    <tr>
                                        <td>DESCUENTO FIJO ADICIONAL</td>
                                        <td>${getAccNum(state.settings.payrollAccounts?.fixedDiscount) || 'Pendiente Config.'}</td>
                                        <td class="activity-col"></td>
                                        <td class="amount-col"></td>
                                        <td class="amount-col">$${totalCredits.fixedDisc.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    </tr>
                                ` : ''}

                                <tr>
                                    <td style="font-weight: bold;">NOMINA POR PAGAR</td>
                                    <td>${getAccNum(state.settings.payrollAccounts?.payable) || 'Pendiente Config.'}</td>
                                    <td class="activity-col"></td>
                                    <td class="amount-col"></td>
                                    <td class="amount-col" style="font-weight: bold;">$${totalCredits.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                            </tbody>
                            <tfoot>
                                <tr>
                                    <td colspan="3" style="text-align: right; padding-right: 20px;">CUADRE</td>
                                    <td class="amount-col" style="color: var(--success)">$${totalDebitAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    <td class="amount-col" style="color: var(--success)">$${totalCreditAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                            </tfoot>
                        </table>
                    ` : `
                        <table class="data-table" id="payroll-journal-table">
                            <thead>
                                <tr>
                                    <th>EMPLEADO</th>
                                    <th>CUENTA CONTABLE</th>
                                    <th>ACTIVIDAD</th>
                                    <th class="text-right">MONTO CARGADO</th>
                                </tr>
                            </thead>
                            <tbody>
                                ${(() => {
            const rows = [];
            if (isHistorical && run.results) {
                run.results.forEach(res => {
                    const emp = state.employees.find(e => (e.idNumber && res.idNumber && e.idNumber === res.idNumber) || (`${e.firstName} ${e.lastName}`.trim().toLowerCase() === (res.fullName || '').trim().toLowerCase()));
                    if (emp && !window.hasDepartmentAccess(emp.department)) return;
                    const dept = res.dept || res.department || (emp ? emp.department : 'Sin clasificar');
                    if (filterDept !== 'all' && dept !== filterDept) return;
                    const rType = (res.type || (emp ? emp.type : '')).toLowerCase();
                    const isFixed = rType.includes('fix') || rType.includes('fij') || rType.includes('mensual');

                    if (isFixed) {
                        rows.push({
                            name: res.fullName,
                            acc: getAccNum(res.operation || 'Sin Cuenta'),
                            act: getActVal(res.activity || '-'),
                            amt: (res.base || 0) + (res.vacations || 0)
                        });
                    } else {
                        const normalizedEmpName = window.normalizeName(res.fullName);
                        const logs = (run.dailyLogs || []).filter(l => {
                            if (l.status === 'anulado') return false;
                            const logName = window.normalizeName(l.employee);
                            const nameMatches = (logName === normalizedEmpName);
                            const nameSimilar = logName.includes(normalizedEmpName) || normalizedEmpName.includes(logName);
                            if (l.empReg && emp && emp.regNumber) {
                                if (String(l.empReg) === String(emp.regNumber)) {
                                    if (!nameSimilar && logName !== '') return false;
                                    return true;
                                }
                                return false;
                            }
                            return nameMatches;
                        });
                        logs.forEach(l => {
                            rows.push({
                                name: l.employee.trim(),
                                acc: getAccNum(l.op),
                                act: getActVal(l.act),
                                amt: parseFloat(l.amount)
                            });
                        });
                    }
                });
                // Global amounts (distributed per employee who had them)
                run.results.forEach(res => {
                    const empCheck = state.employees.find(e => (e.idNumber && res.idNumber && e.idNumber === res.idNumber) || (`${e.firstName} ${e.lastName}`.trim().toLowerCase() === (res.fullName || '').trim().toLowerCase()));
                    if (empCheck && !window.hasDepartmentAccess(empCheck.department)) return;
                    const dept = res.dept || res.department || (empCheck ? empCheck.department : 'Sin clasificar');
                    if (filterDept !== 'all' && dept !== filterDept) return;
                    if (res.incentives > 0) rows.push({ name: res.fullName, acc: getAccNum(state.settings.payrollAccounts?.incentives || 'Incentivos'), act: '-', amt: res.incentives });
                    if (res.overtime > 0) rows.push({ name: res.fullName, acc: getAccNum(state.settings.payrollAccounts?.overtime || 'Horas Extras'), act: '-', amt: res.overtime });
                    if (res.christmas > 0) rows.push({ name: res.fullName, acc: getAccNum(state.settings.payrollAccounts?.christmas || 'Navidad'), act: '-', amt: res.christmas });
                });
            } else {
                window.getVisibleEmployees(run?.periodType).filter(e => { if (e.active === false) return false; if (filterDept !== 'all' && e.department !== filterDept) return false; return true; }).forEach(emp => {
                    const data = calculateEmployeePayrollData(emp, run);
                    const empFullName = `${emp.firstName} ${emp.lastName}`;
                    if (emp.type === 'fixed') {
                        rows.push({ name: empFullName, acc: getAccNum(emp.operation || 'Sin Cuenta'), act: getActVal(emp.activity || '-'), amt: (data.base || 0) + (data.vacations || 0) });
                    } else {
                        const logs = (run.dailyLogs || []).filter(l => {
                            if (l.status === 'anulado') return false;
                            if (l.empReg && emp.regNumber && String(l.empReg) === String(emp.regNumber)) return true;
                            return (l.employee || '').trim().toLowerCase() === empFullName.trim().toLowerCase();
                        });
                        logs.forEach(l => {
                            rows.push({ name: l.employee.trim(), acc: getAccNum(l.op), act: getActVal(l.act), amt: parseFloat(l.amount) });
                        });
                    }
                    if (data.inc > 0) rows.push({ name: empFullName, acc: getAccNum(state.settings.payrollAccounts?.incentives || 'Incentivos'), act: '-', amt: data.inc });
                    if (data.ot > 0) rows.push({ name: empFullName, acc: getAccNum(state.settings.payrollAccounts?.overtime || 'Horas Extras'), act: '-', amt: data.ot });
                    if (data.chr > 0) rows.push({ name: empFullName, acc: getAccNum(state.settings.payrollAccounts?.christmas || 'Navidad'), act: '-', amt: data.chr });
                });
            }
            return rows.sort((a, b) => a.name.localeCompare(b.name)).map(r => `
                                        <tr>
                                            <td>${r.name}</td>
                                            <td>${r.acc}</td>
                                            <td>${r.act}</td>
                                            <td class="td-numeric">$${r.amt.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                        </tr>
                                    `).join('');
        })()}
                            </tbody>
                            <tfoot>
                                <tr style="font-weight: bold;">
                                    <td colspan="3" class="text-right">TOTAL CARGOS:</td>
                                    <td class="td-numeric">$${totalDebitAmount.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                            </tfoot>
                        </table>
                    `}

                <div style="margin-top: 50px; display: grid; grid-template-columns: repeat(3, 1fr); gap: 30px; text-align: center;">
                    <div style="border-top: 1px solid #777; padding-top: 10px;">Hecho Por</div>
                    <div style="border-top: 1px solid #777; padding-top: 10px;">Revisado Por</div>
                    <div style="border-top: 1px solid #777; padding-top: 10px;">Autorizado Por</div>
                </div>
            </div>
        `;
};

window.downloadPayrollEntryExcel = () => {
    const table = document.getElementById('payroll-journal-table');
    if (!table) return;
    const runId = window.selectedEntryRunId;
    let runName = 'Nomina';
    if (state.activePayroll && state.activePayroll.id === runId) runName = state.activePayroll.name;
    else {
        const h = (state.payrollHistory || []).find(x => x.id === runId);
        if (h) runName = h.name;
    }
    const filename = `Entrada_Diario_${runName.replace(/\s+/g, '_')}.xls`;

    let html = table.outerHTML;
    const uri = 'data:application/vnd.ms-excel;base64,';
    const template = '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40"><head><!--[if gte mso 9]><xml><x:ExcelWorkbook><x:ExcelWorksheets><x:ExcelWorksheet><x:Name>{worksheet}</x:Name><x:WorksheetOptions><x:DisplayGridlines/></x:WorksheetOptions></x:ExcelWorksheet></x:ExcelWorksheets></x:ExcelWorkbook></xml><![endif]--></head><body><table>{table}</table></body></html>';
    const base64 = (s) => window.btoa(unescape(encodeURIComponent(s)));
    const format = (s, c) => s.replace(/{(\w+)}/g, (m, p) => c[p]);
    const ctx = { worksheet: 'Entrada de Diario', table: html };
    const link = document.createElement("a");
    link.download = filename;
    link.href = uri + base64(format(template, ctx));
    link.click();
};

document.addEventListener('click', (e) => {
    const container = document.getElementById('dept-multi-select');
    if (container && !container.contains(e.target)) {
        container.classList.remove('active');
    }
    const activeMultiSelects = document.querySelectorAll('.multi-select-container.active');
    activeMultiSelects.forEach(ms => {
        if (!ms.contains(e.target)) {
            ms.classList.remove('active');
            window.cashBreakdownOpenDropdown = null;
            window.activeDropdownId = null;
        }
    });
    const showMultiSelects = document.querySelectorAll('.multi-select-content.show');
    showMultiSelects.forEach(ms => {
        if (!ms.parentElement.contains(e.target)) {
            ms.classList.remove('show');
            window.activeDropdownId = null;
        }
    });
});

// --- Module: Christmas Salary ---
const renderChristmasSalary = (container) => {
    // Persistent state for dates in this session
    if (!window.christmasSalaryFilters) {
        window.christmasSalaryFilters = {
            startDate: `${new Date().getFullYear()}-01-01`,
            endDate: new Date().toISOString().split('T')[0]
        };
    }
    const filters = window.christmasSalaryFilters;

    // Calculate data for each employee
    let baseEmployees = window.getVisibleEmployees().filter(e => e.active !== false);

    // Add missing employees from history
    (state.payrollHistory || []).forEach(run => {
        const runDate = run.closedAt ? run.closedAt.split('T')[0] : (run.periodEnd || '');
        if (runDate >= filters.startDate && runDate <= filters.endDate) {
            (run.results || []).forEach(r => {
                if (!window.hasDepartmentAccess(r.dept)) return;
                const rName = (r.fullName || r.employeeName || '').trim();
                if (!rName) return;
                
                const rId = String(r.idNumber || '').trim();
                const rReg = String(r.regNumber || '').trim();
                
                const exists = baseEmployees.some(emp => {
                    let empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
                    if (empName.endsWith('undefined')) empName = empName.replace('undefined', '').trim();
                    const sameName = rName.toLowerCase() === empName.toLowerCase() || window.normalizeName(rName) === window.normalizeName(empName);
                    const empId = String(emp.idNumber || '').trim();
                    const empReg = String(emp.regNumber || '').trim();
                    const sameId = (rId === empId && empId !== '');
                    const sameReg = (rReg === empReg && empReg !== '');
                    return sameName || sameId || sameReg;
                });
                
                const isDeactivated = (state.employees || []).some(emp => {
                    if (emp.active !== false) return false;
                    let empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
                    if (empName.endsWith('undefined')) empName = empName.replace('undefined', '').trim();
                    const sameName = rName.toLowerCase() === empName.toLowerCase() || window.normalizeName(rName) === window.normalizeName(empName);
                    const empId = String(emp.idNumber || '').trim();
                    const empReg = String(emp.regNumber || '').trim();
                    const sameId = (rId === empId && empId !== '');
                    const sameReg = (rReg === empReg && empReg !== '');
                    return sameName || sameId || sameReg;
                });
                
                if (!exists && !isDeactivated) {
                    baseEmployees.push({
                        firstName: rName,
                        lastName: '',
                        idNumber: rId,
                        regNumber: rReg,
                        department: r.dept || 'Sin Departamento'
                    });
                }
            });
        }
    });

    const christmasData = baseEmployees.map(emp => {
        try {
            const empId = String(emp.idNumber || '').trim();
            let empName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
            if (empName.endsWith('undefined')) empName = empName.replace('undefined', '').trim();

            const startDate = filters.startDate;
            const endDate = filters.endDate;

            // Sum earnings from history within this specific range
            let accumulated = 0;
            let payrollsCounted = 0;
            let detailList = [];

            state.payrollHistory.forEach(run => {
                const runDate = run.closedAt ? run.closedAt.split('T')[0] : (run.periodEnd || '');
                if (runDate >= startDate && runDate <= endDate) {
                    const res = run.results.find(r => {
                        const rName = (r.fullName || r.employeeName || '').trim().toLowerCase();
                        const rId = String(r.idNumber || '').trim();
                        const rReg = String(r.regNumber || '').trim();
                        const empReg = String(emp.regNumber || '').trim();
                        
                        const sameId = (rId === empId && empId !== '');
                        const sameReg = (rReg === empReg && empReg !== '');
                        const sameName = rName === empName.toLowerCase() || window.normalizeName(rName) === window.normalizeName(empName);

                        // Strict: Must match ID AND (Name or part of Name), or Name exactly
                        if (sameName) return true;
                        if (sameId || sameReg) {
                            // If IDs match, verify name isn't completely different (e.g. BENA vs JONATHAN)
                            const nRName = normalizeName(rName);
                            const nEmpName = normalizeName(empName);
                            return nRName.includes(nEmpName) || nEmpName.includes(nRName) || nRName.length < 3;
                        }
                        return false;
                    });
                    if (res) {
                        // ROBUST SUM: Try brute, fallback to individual fields if 0 or missing
                        let amount = parseFloat(res.brute) || 0;
                        if (amount === 0) {
                            amount = (parseFloat(res.base) || 0) +
                                (parseFloat(res.incentives || res.inc) || 0) +
                                (parseFloat(res.overtime || res.ot) || 0) +
                                (parseFloat(res.vacations) || 0);
                        }

                        // Subtract already paid Christmas bonuses in this period to avoid double counting
                        amount -= (parseFloat(res.christmas || res.chr) || 0);

                        accumulated += amount;
                        payrollsCounted++;
                        detailList.push(`${run.payrollName} (${runDate}): $${amount.toFixed(2)} [Matching: ${res.fullName || res.employeeName}]`);
                    }
                }
            });

            const calculated = accumulated / 12;

            return {
                id: empId,
                name: empName,
                department: emp.department || 'Sin Departamento',
                startDate: startDate,
                endDate: endDate,
                accumulated: accumulated,
                calculated: calculated,
                agreement: 'si',
                manualAmount: calculated.toFixed(2),
                payrollsCounted: payrollsCounted,
                detailList: detailList
            };
        } catch (e) {
            console.error("Error calculation:", e);
            return { name: emp.firstName + ' (Error)', startDate: '-', endDate: '-', accumulated: 0, calculated: 0, agreement: 'si', manualAmount: '0.00' };
        }
    });

    window.lastChristmasData = christmasData;

    container.innerHTML = `
            <div class="header-action no-print">
            <h1>Salario de Navidad (Regalía Pascual)</h1>
            <div class="action-group" style="gap: 10px">
                <select id="chr-payment-mode" class="form-control" style="width: 250px">
                    <option value="current">Agregar a Nómina Abierta</option>
                    <option value="new">Crear Nómina Especial Solo Regalía</option>
                </select>
                <button class="btn btn-primary" id="process-christmas-btn">
                    <i class="fas fa-check-circle"></i> Procesar Pagos Seleccionados
                </button>
            </div>
        </div >
        
        <div class="card mt-4 no-print">
            <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: 15px; align-items: flex-end;">
                <div class="form-group mb-0">
                    <label>Desde (Inicio Acumulación)</label>
                    <input type="date" id="chr-start-date" class="form-control" value="${filters.startDate}">
                </div>
                <div class="form-group mb-0">
                    <label>Hasta (Fin Acumulación)</label>
                    <input type="date" id="chr-end-date" class="form-control" value="${filters.endDate}">
                </div>
                <button class="btn btn-secondary" style="height: 42px;" id="chr-refresh-btn">
                    <i class="fas fa-sync-alt"></i> Recalcular con Fechas
                </button>
                <button class="btn btn-info" style="height: 42px;" onclick="window.renderChristmasReportByDepartment()">
                    <i class="fas fa-sitemap"></i> Reporte por Depto
                </button>
                <button class="btn btn-warning" style="height: 42px;" onclick="
                    const chrData = window.lastChristmasData || [];
                    let msg = 'Debug Christmas Data:\\n';
                    let count = 0;
                    chrData.forEach(emp => {
                        const ename = (emp.name || '').toUpperCase();
                        if (ename.includes('MELLO') || ename.includes('YODLEN') || emp.department === 'FINCA GUAYUBIN' || emp.department === 'DEPARTAMENTO LOGISTICA BRAVO' || ename.includes('BRAVO') || ename.includes('GUAYUBIN')) {
                            msg += emp.name + ' (' + emp.department + ') - Acc: ' + emp.accumulated + ' Calc: ' + emp.calculated + ' Details: ' + (emp.detailList ? emp.detailList.length : 0) + '\\n';
                            count++;
                        }
                    });
                    alert(msg || 'No data found in lastChristmasData!');
                "><i class="fas fa-bug"></i> Debug Bravo/Guayubin</button>
            </div>
        </div>

        <div class="card mt-4">
            <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 20px;">
                <h3>Calculadora de Regalía</h3>
                <p class="text-gray" style="font-size: 0.9rem;">Periodo: 12va parte de lo ganado en el rango seleccionado.</p>
            </div>
            <table class="data-table">
                <thead>
                    <tr>
                        <th style="width: 40px"><input type="checkbox" id="select-all-chr"></th>
                        <th>Empleado</th>
                        <th>Rango de Cálculo</th>
                        <th style="text-align: right">Historicos</th>
                        <th style="text-align: right">Acumulado</th>
                        <th style="text-align: right">Calculado (1/12)</th>
                        <th>¿OK?</th>
                        <th style="text-align: right">Monto Pagar</th>
                    </tr>
                </thead>
                <tbody>
                    ${christmasData.map((d, i) => `
                        <tr>
                            <td><input type="checkbox" class="chr-select" data-index="${i}"></td>
                            <td>
                                <strong>${d.name}</strong><br>
                                <small class="text-gray" title="${d.detailList.join('\\n')}">${d.payrollsCounted} nóminas incluidas</small>
                            </td>
                            <td>
                                <div style="display: flex; flex-direction: column; gap: 2px;">
                                    <small>Desde: <strong>${d.startDate}</strong></small>
                                    <small>Hasta: <strong>${d.endDate}</strong></small>
                                </div>
                            </td>
                            <td style="text-align: right">
                                <button class="btn-icon" onclick="alert('Detalle de nóminas:\\n\\n${d.detailList.join('\\n') || 'Ninguna nómina encontrada en este rango'}')" title="Ver detalle">
                                    <i class="fas fa-search-plus"></i>
                                </button>
                            </td>
                            <td style="text-align: right">$${d.accumulated.toFixed(2)}</td>
                            <td style="text-align: right; font-weight: bold; color: var(--primary);">$${d.calculated.toFixed(2)}</td>
                            <td>
                                <select class="form-control chr-agreement" data-index="${i}" style="width: 65px; padding: 2px 5px; height: 30px;">
                                    <option value="si">SÍ</option>
                                    <option value="no">NO</option>
                                </select>
                            </td>
                            <td style="text-align: right">
                                <input type="number" class="form-control chr-manual-amount" data-index="${i}" 
                                       value="${d.manualAmount}" style="width: 100px; text-align: right; height: 30px;" disabled>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>

        <div class="card mt-4">
            <h3>Historial de Pagos de Regalía</h3>
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Fecha Pago</th>
                        <th>Empleado</th>
                        <th>Periodo Cubierto</th>
                        <th style="text-align: right">Monto</th>
                        <th style="width: 50px"></th>
                    </tr>
                </thead>
                <tbody>
                    ${(state.christmasSalary || []).slice().reverse().map((p, idx, arr) => `
                        <tr>
                            <td>${p.date}</td>
                            <td>${p.employeeName}</td>
                            <td><small>${p.periodStart} al ${p.periodEnd}</small></td>
                            <td style="text-align: right; font-weight: bold">$${parseFloat(p.amount).toFixed(2)}</td>
                            <td>
                                <button class="btn-icon delete admin-only" onclick="deleteChristmasPayment(${arr.length - 1 - idx})" title="Eliminar registro">
                                    <i class="fas fa-trash"></i>
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                    ${(!state.christmasSalary || state.christmasSalary.length === 0) ? '<tr><td colspan="5" style="text-align:center">No hay pagos registrados</td></tr>' : ''}
                </tbody>
            </table>
        </div>
        `;

    // Agreement logic
    container.querySelectorAll('.chr-agreement').forEach(select => {
        select.onchange = (e) => {
            const idx = e.target.dataset.index;
            const input = container.querySelector(`.chr-manual-amount[data-index="${idx}"]`);
            input.disabled = (e.target.value === 'si');
            if (e.target.value === 'si') input.value = christmasData[idx].calculated.toFixed(2);
        };
    });

    // Events for filters
    document.getElementById('chr-refresh-btn').onclick = () => {
        window.christmasSalaryFilters.startDate = document.getElementById('chr-start-date').value;
        window.christmasSalaryFilters.endDate = document.getElementById('chr-end-date').value;
        renderSection('christmas-salary');
    };

    document.getElementById('select-all-chr').onclick = (e) => {
        container.querySelectorAll('.chr-select').forEach(c => c.checked = e.target.checked);
    };

    document.getElementById('process-christmas-btn').onclick = () => {
        const selected = Array.from(container.querySelectorAll('.chr-select:checked')).map(c => parseInt(c.dataset.index));
        if (selected.length === 0) return alert('Seleccione empleados.');

        const mode = document.getElementById('chr-payment-mode').value;
        if (mode === 'current' && !state.activePayroll) return alert('Abra una nómina primero.');

        if (!confirm(`¿Procesar pagos para ${selected.length} empleados?`)) return;

        const payments = selected.map(idx => {
            const data = christmasData[idx];
            const emp = state.employees.find(e => `${e.firstName} ${e.lastName}` === data.name);
            const amtElem = container.querySelector(`.chr-manual-amount[data-index="${idx}"]`);
            const amt = parseFloat(amtElem.value) || 0;
            return {
                employeeName: data.name,
                empReg: emp ? emp.regNumber : null,
                amount: amt,
                date: new Date().toISOString().split('T')[0],
                periodStart: data.startDate,
                periodEnd: data.endDate,
                reason: `Regalía Pascual`,
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            };
        });

        if (mode === 'current') {
            state.christmasSalary.push(...payments);
        } else {
            const newPayroll = {
                id: Date.now(),
                name: `REGALÍA PASCUAL ${new Date().getFullYear()}`,
                periodType: 'Especial (Navidad)',
                startDate: payments[0].periodStart,
                endDate: payments[0].periodEnd,
                status: 'open',
                dailyLogs: [],
                isChristmasOnly: true,
            };
            state.activePayroll = newPayroll;
            state.christmasSalary.push(...payments);
        }
        saveState();
        alert('Procesado correctamente.');
        renderSection('christmas-salary');
    };
};

window.deleteChristmasPayment = (index) => {
    if (!confirm('¿Seguro que desea eliminar este registro de pago? El cálculo volverá a incluir este periodo.')) return;
    state.christmasSalary.splice(index, 1);
    saveState();
    renderSection('christmas-salary');
};


window.toggleChristmasDeptReport = (deptName) => {
    if (!window.currentChristmasDeptFilter) return;
    const idx = window.currentChristmasDeptFilter.indexOf(deptName);
    if (idx > -1) window.currentChristmasDeptFilter.splice(idx, 1);
    else window.currentChristmasDeptFilter.push(deptName);
    window.renderChristmasReportByDepartment();
};

window.selectAllChristmasDeptsReport = (all) => {
    if (all) {
        window.currentChristmasDeptFilter = [...(window.allChristmasDeptsReport || [])];
    } else {
        window.currentChristmasDeptFilter = [];
    }
    window.renderChristmasReportByDepartment();
};

window.renderChristmasReportByDepartment = () => {
    const container = document.getElementById('content-area');
    const filters = window.christmasSalaryFilters || { startDate: `${new Date().getFullYear()}-01-01`, endDate: new Date().toISOString().split('T')[0] };

    const depts = {};
    
    // Original departments
    state.employees.forEach(e => {
        if (window.hasDepartmentAccess(e.department)) {
            const d = e.department || 'Sin Departamento';
            if (!depts[d]) depts[d] = [];
        }
    });

    // Departments from dynamic history employees
    const christmasData = window.lastChristmasData || [];
    christmasData.forEach(emp => {
        if (emp.department && !depts[emp.department] && window.hasDepartmentAccess(emp.department)) {
            depts[emp.department] = [];
        }
    });

    christmasData.forEach(emp => {
        if (emp.calculated > 0) {
            const deptName = emp.department || 'Sin Departamento';
            if (!depts[deptName]) depts[deptName] = [];
            
            if (!depts[deptName].some(e => e.name === emp.name)) {
                depts[deptName].push({
                    name: emp.name,
                    idNumber: emp.id || '-',
                    accumulated: emp.accumulated,
                    calculated: emp.calculated
                });
            }
        }
    });

    const sortedDepts = Object.keys(depts).sort((a, b) => a.localeCompare(b));
    window.allChristmasDeptsReport = sortedDepts;

    if (!window.currentChristmasDeptFilter) {
        window.currentChristmasDeptFilter = [...sortedDepts];
    }
    const currentFilter = window.currentChristmasDeptFilter;

    let reportHtml = `
        <div class="header-action no-print">
            <h1>Reporte Salario de Navidad por Departamento</h1>
            <div>
                <button class="btn btn-secondary" onclick="renderSection('christmas-salary')">
                    <i class="fas fa-arrow-left"></i> Volver
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir
                </button>
            </div>
        </div>

        <div class="no-print mb-4 mt-3" style="background: var(--glass-bg); padding: 15px; border-radius: 8px; border: 1px solid rgba(0,0,0,0.1);">
            <div class="multi-select-container" style="max-width: 400px; position: relative;">
                <div class="multi-select-header" onclick="window.activeDropdownId = window.activeDropdownId === 'christmas-dept-select' ? null : 'christmas-dept-select'; this.nextElementSibling.classList.toggle('show')" style="cursor: pointer; padding: 10px; background: var(--card-bg, #1e1e2f); color: white; border: 1px solid rgba(255,255,255,0.2); border-radius: 5px;">
                    Filtrar Departamentos (${currentFilter.length} seleccionados) <i class="fas fa-chevron-down" style="float: right; margin-top: 4px;"></i>
                </div>
                <div class="multi-select-content ${window.activeDropdownId === 'christmas-dept-select' ? 'show' : ''}" style="display: none; position: absolute; z-index: 100; background: var(--card-bg, #1e1e2f); color: white; border: 1px solid rgba(255,255,255,0.2); border-radius: 5px; width: 100%; max-height: 300px; overflow-y: auto; margin-top: 5px; box-shadow: 0 4px 6px rgba(0,0,0,0.3);">
                    <div class="multi-select-actions" style="padding: 10px; border-bottom: 1px solid rgba(255,255,255,0.1); display: flex; gap: 10px;">
                        <button class="btn btn-sm btn-secondary" onclick="window.selectAllChristmasDeptsReport(true)" style="flex: 1;">Todos</button>
                        <button class="btn btn-sm btn-secondary" onclick="window.selectAllChristmasDeptsReport(false)" style="flex: 1;">Ninguno</button>
                    </div>
                    ${sortedDepts.map(d => `
                        <div class="multi-select-item" onclick="window.toggleChristmasDeptReport('${d}')" style="padding: 8px 10px; cursor: pointer; border-bottom: 1px solid rgba(255,255,255,0.05); display: flex; align-items: center; transition: background 0.2s;" onmouseover="this.style.background='rgba(255,255,255,0.05)'" onmouseout="this.style.background='transparent'">
                            <input type="checkbox" ${currentFilter.includes(d) ? 'checked' : ''} onclick="event.stopPropagation(); window.toggleChristmasDeptReport('${d}')" style="margin: 0; cursor: pointer;">
                            <span style="margin-left: 8px;">${d}</span>
                        </div>
                    `).join('')}
                </div>
            </div>
            <style>
                .multi-select-content.show { display: block !important; }
            </style>
        </div>

        <div class="card mt-4 print-area">
            <h2 style="text-align: center; margin-bottom: 5px;">Reporte Salario de Navidad por Departamento</h2>
            <p style="text-align: center; font-weight: 500; color: var(--gray); margin-bottom: 20px;">
                Rango de Cálculo: ${filters.startDate} al ${filters.endDate}
            </p>
    `;

    let totalGenCalculated = 0;
    const deptsToRender = sortedDepts.filter(d => currentFilter.includes(d));

    if (deptsToRender.length === 0) {
        reportHtml += `<p style="text-align: center; margin-top: 30px;">No hay datos para mostrar con los filtros seleccionados.</p>`;
    }

    deptsToRender.forEach(deptName => {
        let deptTotal = 0;
        let rows = '';

        depts[deptName].sort((a, b) => a.name.localeCompare(b.name)).forEach(emp => {
            deptTotal += emp.calculated;
            totalGenCalculated += emp.calculated;

            rows += `
                <tr>
                    <td>${emp.name}</td>
                    <td>${emp.idNumber || '-'}</td>
                    <td class="td-numeric">$${emp.accumulated.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    <td class="td-numeric" style="font-weight: bold; color: var(--primary);">$${emp.calculated.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                </tr>
            `;
        });

        reportHtml += `
            <h3 style="margin-top: 30px; margin-bottom: 10px; color: var(--accent-color); border-bottom: 2px solid var(--accent-color); padding-bottom: 5px;">
                Departamento: ${deptName}
            </h3>
            <table class="data-table" style="table-layout: fixed; width: 100%;">
                <thead>
                    <tr>
                        <th style="width: 40%;">Empleado</th>
                        <th style="width: 20%;">Cédula</th>
                        <th class="text-right" style="width: 20%;">Total Acumulado</th>
                        <th class="text-right" style="width: 20%;">Navidad Calculada (1/12)</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows || '<tr><td colspan="4" style="text-align:center">No hay empleados con cálculo mayor a 0</td></tr>'}
                </tbody>
                <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #ddd;">
                    <tr>
                        <td colspan="2" class="text-right">SUBTOTAL ${deptName}:</td>
                        <td class="td-numeric"></td>
                        <td class="td-numeric">$${deptTotal.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                    </tr>
                </tfoot>
            </table>
        `;
    });

    if (totalGenCalculated > 0) {
        reportHtml += `
            <div style="margin-top: 30px; text-align: right; padding: 15px; background: var(--glass-bg); border-radius: 8px; border: 2px solid var(--accent-color);">
                <span style="font-size: 1.2rem; font-weight: bold; color: var(--gray);">TOTAL GENERAL NAVIDAD: </span>
                <span style="font-size: 1.5rem; font-weight: bold; color: var(--success); margin-left: 10px;">
                    $${totalGenCalculated.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                </span>
            </div>
        `;
    }

    reportHtml += `</div>`;
    container.innerHTML = reportHtml;
};

window.quickAddChristmasSalary = (empName) => {
    switchSection('christmas-salary');
};

// --- Utilities ---
const showModal = (title, bodyHtml, onConfirm) => {
    const modal = document.getElementById('modal-container');
    const modalContent = modal.querySelector('.modal-content');
    if (modalContent) modalContent.style.maxWidth = '';

    document.getElementById('modal-title').innerText = title;
    document.getElementById('modal-body').innerHTML = bodyHtml;

    const confirmBtn = document.getElementById('modal-confirm-btn');
    const cancelBtn = document.getElementById('modal-cancel-btn');
    confirmBtn.style.display = '';
    confirmBtn.innerText = 'Guardar';
    cancelBtn.innerText = 'Cancelar';

    confirmBtn.onclick = onConfirm;
    cancelBtn.onclick = hideModal;
    document.querySelector('.close-modal').onclick = hideModal;

    modal.classList.remove('hidden');
};

const hideModal = () => {
    document.getElementById('modal-container').classList.add('hidden');
};

window.editDailyLog = (index) => {
    const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
    const log = activePayroll.dailyLogs[index];
    const bounds = getPayrollBounds(activePayroll.id);
    showModal('Editar Registro Diario', `
            < div class="form-row" >
                    <div class="form-group">
                        <label>Fecha</label>
                        <input type="date" id="edit-reg-date" class="form-control" value="${log.date}"
                               ${bounds ? `min="${bounds.min}" max="${bounds.max}"` : ''}>
                    </div>
                    <div class="form-group">
                        <label>Empleado</label>
                        <select id="edit-reg-emp" class="form-control">
                            ${window.getVisibleEmployees().filter(e => e.type === 'mobile').map(e => `
                                <option value="${e.firstName} ${e.lastName}" ${window.normalizeName(log.employee) === window.normalizeName(e.firstName + ' ' + e.lastName) ? 'selected' : ''}>
                                    ${e.firstName} ${e.lastName}
                                </option>`).join('')}
                        </select>
                    </div>
                </div >
                <div class="form-row">
                    <div class="form-group">
                        <label>Operación</label>
                        <select id="edit-reg-op" class="form-control">
                            ${state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => `<option value="${o.name}" ${log.op === o.name ? 'selected' : ''}>${o.name}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Actividad</label>
                        <select id="edit-reg-act" class="form-control">
                            ${state.activities.map(a => `<option value="${a.name}" ${log.act === a.name ? 'selected' : ''}>${a.name}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Monto Real del Día ($)</label>
                        <input type="number" id="edit-reg-amount" class="form-control" value="${log.amount}">
                    </div>
                    <div class="form-group">
                        <label>¿Aplicar Descuento TSS?</label>
                        <select id="edit-reg-tss" class="form-control">
                            <option value="si" ${log.applyTSS === 'si' ? 'selected' : ''}>Sí — Descontar TSS</option>
                            <option value="no" ${log.applyTSS === 'no' ? 'selected' : ''}>No — Sin descuento TSS</option>
                        </select>
                    </div>
                </div>
        `, () => {
        const updatedLog = {
            date: document.getElementById('edit-reg-date').value,
            employee: document.getElementById('edit-reg-emp').value,
            op: document.getElementById('edit-reg-op').value,
            act: document.getElementById('edit-reg-act').value,
            amount: document.getElementById('edit-reg-amount').value,
            applyTSS: document.getElementById('edit-reg-tss').value
        };

        if (updatedLog.employee && updatedLog.amount) {
            const employee = state.employees.find(e => `${e.firstName} ${e.lastName}` === updatedLog.employee);
            updatedLog.employee = updatedLog.employee.trim();
            updatedLog.empReg = employee ? employee.regNumber : (log.empReg || null);
            updatedLog.op = updatedLog.op.trim();
            updatedLog.act = updatedLog.act.trim();
            
            // Audit Trail
            updatedLog.modifiedAt = new Date().toISOString();
            updatedLog.modifiedBy = window.globalState.globalUser ? window.globalState.globalUser.name : (window.globalState.currentUser?.name || 'Desconocido');
            updatedLog.modifyCount = (log.modifyCount || 0) + 1;
            
            activePayroll.dailyLogs[index] = { ...log, ...updatedLog };
            saveState();
            renderSection('daily-registration');
            hideModal();
            alert('Registro actualizado');
        }
    });
};

window.annulDailyLog = (index) => {
    if (confirm('¿Seguro que desea anular este registro diario?')) {
        const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
        const log = activePayroll.dailyLogs[index];
        log.status = 'anulado';
        if (log.amount !== undefined) log.originalAmount = log.amount;
        log.amount = 0;
        log.annulledAt = new Date().toISOString();
        log.annulledBy = state.currentUser ? state.currentUser.name : 'Sistema';
        saveState();
        renderSection('daily-registration');
    }
};

window.editEmployee = (index) => {
    const emp = state.employees[index];
    showModal('Editar Empleado', `
                <div class="form-row">
                    <div class="form-group">
                        <label>Nº de Registro</label>
                        <input type="number" id="edit-emp-reg" class="form-control" value="${emp.regNumber || ''}">
                    </div>
                    <div class="form-group">
                        <label>Género</label>
                        <select id="edit-emp-gender" class="form-control">
                            <option value="">Seleccionar...</option>
                            <option value="M" ${emp.gender === 'M' ? 'selected' : ''}>Masculino</option>
                            <option value="F" ${emp.gender === 'F' ? 'selected' : ''}>Femenino</option>
                        </select>
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Nombres</label>
                        <input type="text" id="edit-emp-fn" class="form-control" value="${emp.firstName}">
                    </div>
                    <div class="form-group">
                        <label>Apellidos</label>
                        <input type="text" id="edit-emp-ln" class="form-control" value="${emp.lastName}">
                    </div>
                </div >
                <div class="form-row">
                    <div class="form-group">
                        <label>Cédula o Pasaporte</label>
                        <input type="text" id="edit-emp-id" class="form-control" value="${emp.idNumber}">
                    </div>
                    <div class="form-group">
                        <label>Tipo de Empleado</label>
                        <select id="edit-emp-type" class="form-control">
                            <option value="fixed" ${emp.type === 'fixed' ? 'selected' : ''}>Fijo</option>
                            <option value="mobile" ${emp.type === 'mobile' ? 'selected' : ''}>Móvil</option>
                        </select>
                    </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Teléfono</label>
                        <input type="text" id="edit-emp-phone" class="form-control" value="${emp.phone || ''}">
                    </div>
                    <div class="form-group">
                        <label>Frecuencia de Nómina</label>
                        <select id="edit-emp-frequency" class="form-control">
                            <option value="">Todas (Cualquier Nómina)</option>
                            <option value="Semanal" ${(emp.payrollFrequency || '').toLowerCase() === 'semanal' ? 'selected' : ''}>Semanal</option>
                            <option value="Bisemanal" ${(emp.payrollFrequency || '').toLowerCase() === 'bisemanal' ? 'selected' : ''}>Bisemanal</option>
                            <option value="Quincenal" ${(emp.payrollFrequency || '').toLowerCase() === 'quincenal' ? 'selected' : ''}>Quincenal</option>
                            <option value="Mensual" ${(emp.payrollFrequency || '').toLowerCase() === 'mensual' ? 'selected' : ''}>Mensual</option>
                            ${state.periods.filter(p => !['semanal', 'bisemanal', 'quincenal', 'mensual'].includes(p.name.toLowerCase())).map(p => `<option value="${p.name}" ${(emp.payrollFrequency || '').toLowerCase() === p.name.toLowerCase() ? 'selected' : ''}>${p.name}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="form-group" id="edit-emp-tss-calc-group" style="display: ${emp.type === 'fixed' ? 'block' : 'none'};">
                    <label>Cálculo de TSS</label>
                    <select id="edit-emp-calc-tss" class="form-control">
                        <option value="auto" ${emp.calcTSS !== false ? 'selected' : ''}>Automático</option>
                        <option value="manual" ${emp.calcTSS === false ? 'selected' : ''}>No calcular (Manual)</option>
                    </select>
                </div>
                <div class="form-group">
                    <label>Salario a Ganar</label>
                    <input type="number" id="edit-emp-salary" class="form-control" value="${emp.salary}" ${emp.type === 'mobile' ? 'disabled' : ''}>
                </div>
                <div class="form-group">
                    <label>Dirección</label>
                    <input type="text" id="edit-emp-address" class="form-control" value="${emp.address || ''}">
                </div>
                <div class="form-group">
                    <label>Fecha de Ingreso</label>
                    <input type="date" id="edit-emp-hire-date" class="form-control" value="${emp.hireDate || ''}">
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Departamento</label>
                        <select id="edit-emp-dept" class="form-control">
                            <option value="">Seleccionar...</option>
                            ${state.departments.map(d => `<option value="${d.name}" ${emp.department === d.name ? 'selected' : ''}>${d.name}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Operación Defecto</label>
                        <select id="edit-emp-op" class="form-control">
                            <option value="">Seleccionar...</option>
                            ${state.operations.filter(o => o.active !== false && (o.useInLabor === undefined || o.useInLabor)).map(o => `<option value="${o.name}" ${emp.operation === o.name ? 'selected' : ''}>${o.name}</option>`).join('')}
                        </select>
                    </div>
                </div>
                <div class="form-row">
                    <div class="form-group">
                        <label>Actividad Defecto</label>
                        <select id="edit-emp-act" class="form-control">
                            <option value="">Seleccionar...</option>
                            ${state.activities.map(a => `<option value="${a.name}" ${emp.activity === a.name ? 'selected' : ''}>${a.name}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Método de Pago</label>
                        <select id="edit-emp-payment-method" class="form-control">
                            <option value="cash" ${emp.paymentMethod === 'cash' ? 'selected' : ''}>Efectivo</option>
                            <option value="transfer" ${emp.paymentMethod === 'transfer' ? 'selected' : ''}>Transferencia</option>
                        </select>
                    </div>
                </div>
                <div class="form-row" id="edit-bank-info-row" style="display: ${emp.paymentMethod === 'transfer' ? 'flex' : 'none'};">
                    <div class="form-group">
                        <label>Banco</label>
                        <select id="edit-emp-bank" class="form-control">
                            <option value="">Seleccionar...</option>
                            ${state.banks.map(b => `<option value="${b.name}" ${emp.bankName === b.name ? 'selected' : ''}>${b.name}</option>`).join('')}
                        </select>
                    </div>
                    <div class="form-group">
                        <label>Número de Cuenta</label>
                        <input type="text" id="edit-emp-account-number" class="form-control" value="${emp.accountNumber || ''}">
                    </div>
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                        <input type="checkbox" id="edit-emp-active" ${emp.active !== false ? 'checked' : ''}> Empleado Activo (Aparece en Nómina)
                    </label>
                </div>
                <div class="form-group">
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer;">
                        <input type="checkbox" id="edit-emp-isr" ${emp.applyISR !== false ? 'checked' : ''}> Aplicar Retención de ISR (Impuesto Sobre la Renta)
                    </label>
                </div>
                <div class="form-group" id="edit-emp-fixed-isr-group" style="display: ${emp.applyISR !== false ? 'none' : 'block'}; margin-left: 20px;">
                    <label>Monto Fijo de ISR a Retener (Dejar en blanco para no retener nada)</label>
                    <input type="number" id="edit-emp-fixed-isr" class="form-control" placeholder="0.00" value="${emp.fixedISR || ''}">
                </div>
                <div class="form-group">
                    <label>Descuento Fijo Adicional (Opcional)</label>
                    <input type="number" id="edit-emp-fixed-discount" class="form-control" placeholder="0.00" value="${emp.fixedDiscount || ''}">
                </div>
        `, () => {
        const updatedEmp = {
            regNumber: document.getElementById('edit-emp-reg').value,
            gender: document.getElementById('edit-emp-gender').value,
            firstName: document.getElementById('edit-emp-fn').value,
            lastName: document.getElementById('edit-emp-ln').value,
            idNumber: document.getElementById('edit-emp-id').value,
            type: document.getElementById('edit-emp-type').value,
            payrollFrequency: document.getElementById('edit-emp-frequency') ? document.getElementById('edit-emp-frequency').value : '',
            phone: document.getElementById('edit-emp-phone') ? document.getElementById('edit-emp-phone').value : '',
            salary: document.getElementById('edit-emp-salary').value,
            address: document.getElementById('edit-emp-address').value,
            hireDate: document.getElementById('edit-emp-hire-date').value,
            department: document.getElementById('edit-emp-dept').value,
            operation: document.getElementById('edit-emp-op').value,
            activity: document.getElementById('edit-emp-act').value,
            paymentMethod: document.getElementById('edit-emp-payment-method').value,
            bankName: document.getElementById('edit-emp-bank').value,
            accountNumber: document.getElementById('edit-emp-account-number').value,
            active: document.getElementById('edit-emp-active').checked,
            applyISR: document.getElementById('edit-emp-isr').checked,
            calcTSS: document.getElementById('edit-emp-calc-tss') ? document.getElementById('edit-emp-calc-tss').value === 'auto' : true,
            fixedISR: (document.getElementById('edit-emp-fixed-isr') && document.getElementById('edit-emp-fixed-isr').value !== '') ? parseFloat(String(document.getElementById('edit-emp-fixed-isr').value).replace(',', '.')) : null,
            fixedDiscount: (document.getElementById('edit-emp-fixed-discount') && document.getElementById('edit-emp-fixed-discount').value !== '') ? parseFloat(String(document.getElementById('edit-emp-fixed-discount').value).replace(',', '.')) : null
        };

        if (updatedEmp.firstName && updatedEmp.idNumber) {
            state.employees[index] = { ...emp, ...updatedEmp };
            saveState();
            renderSection('employees');
            hideModal();
        }
    });

    const typeSelect = document.getElementById('edit-emp-type');
    const salaryInput = document.getElementById('edit-emp-salary');
    const editIsrCheckbox = document.getElementById('edit-emp-isr');
    const editFixedIsrGroup = document.getElementById('edit-emp-fixed-isr-group');
    if (editIsrCheckbox && editFixedIsrGroup) {
        editIsrCheckbox.onchange = () => {
            editFixedIsrGroup.style.display = editIsrCheckbox.checked ? 'none' : 'block';
        };
    }

    const editTssCalcGroup = document.getElementById('edit-emp-tss-calc-group');
    typeSelect.onchange = () => {
        salaryInput.disabled = (typeSelect.value === 'mobile');
        if (salaryInput.disabled) salaryInput.value = '';
        if (editTssCalcGroup) editTssCalcGroup.style.display = typeSelect.value === 'fixed' ? 'block' : 'none';
    };

    // Conditional payment method logic
    const editPMethodSelect = document.getElementById('edit-emp-payment-method');
    const editBankInfoRow = document.getElementById('edit-bank-info-row');
    editPMethodSelect.addEventListener('change', () => {
        editBankInfoRow.style.display = editPMethodSelect.value === 'transfer' ? 'flex' : 'none';
    });
};

window.toggleEmployeeStatus = (index) => {
    const emp = state.employees[index];
    emp.active = (emp.active === false) ? true : false;
    saveState();
    renderSection('employees');
};

window.printEmployeeRecord = (index) => {
    const emp = state.employees[index];
    if (!emp) return;

    const printWindow = window.open('', '_blank', 'width=800,height=800');
    
    let salaryHtml = '';
    if (emp.type === 'fixed') {
        const formatMoney = (amount) => {
            return parseFloat(amount || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        };
        salaryHtml = `
            <div class="info-group">
                <span class="label">Salario Fijo:</span>
                <span class="value">RD$ ${formatMoney(emp.salary)}</span>
            </div>
        `;
    } else {
        salaryHtml = `
            <div class="info-group">
                <span class="label">Tipo de Salario:</span>
                <span class="value">Móvil (Por rendimiento/tarea)</span>
            </div>
        `;
    }

    const html = `
        <!DOCTYPE html>
        <html>
        <head>
            <title>Récord de Empleado - ${emp.firstName} ${emp.lastName}</title>
            <style>
                body {
                    font-family: 'Arial', sans-serif;
                    padding: 40px;
                    color: #333;
                    line-height: 1.6;
                }
                .header {
                    text-align: center;
                    border-bottom: 2px solid #2563eb;
                    padding-bottom: 20px;
                    margin-bottom: 30px;
                }
                .header h1 {
                    margin: 0 0 10px 0;
                    color: #1e3a8a;
                }
                .header p {
                    margin: 0;
                    color: #6b7280;
                    font-size: 1.1em;
                }
                .section {
                    margin-bottom: 30px;
                }
                .section-title {
                    font-size: 1.2em;
                    color: #2563eb;
                    border-bottom: 1px solid #e5e7eb;
                    padding-bottom: 5px;
                    margin-bottom: 15px;
                }
                .grid {
                    display: grid;
                    grid-template-columns: 1fr 1fr;
                    gap: 15px;
                }
                .info-group {
                    display: flex;
                    flex-direction: column;
                }
                .info-group .label {
                    font-size: 0.9em;
                    font-weight: bold;
                    color: #4b5563;
                }
                .info-group .value {
                    font-size: 1.1em;
                    color: #111827;
                }
                .footer {
                    margin-top: 50px;
                    text-align: center;
                    font-size: 0.85em;
                    color: #9ca3af;
                    border-top: 1px solid #e5e7eb;
                    padding-top: 20px;
                }
                @media print {
                    body {
                        padding: 0;
                    }
                    .no-print {
                        display: none;
                    }
                }
            </style>
        </head>
        <body>
            <div class="no-print" style="margin-bottom: 20px; text-align: right;">
                <button onclick="window.print()" style="padding: 10px 20px; background-color: #2563eb; color: white; border: none; border-radius: 5px; cursor: pointer; font-weight: bold;">Imprimir Documento</button>
            </div>
            
            <div class="header">
                <h1>Récord de Empleado</h1>
                <p>Sistema de Gestión de Nómina</p>
            </div>

            <div class="section">
                <div class="section-title">Información Principal</div>
                <div class="grid">
                    <div class="info-group">
                        <span class="label">Número Único de Registro:</span>
                        <span class="value" style="font-size: 1.3em; font-weight: bold; color: #dc2626;">${emp.regNumber || 'N/A'}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Estado en el Sistema:</span>
                        <span class="value">${emp.active !== false ? 'Activo' : 'Inactivo'}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Nombre Completo:</span>
                        <span class="value">${emp.firstName} ${emp.lastName}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Cédula/Pasaporte:</span>
                        <span class="value">${emp.idNumber || 'N/A'}</span>
                    </div>
                </div>
            </div>

            <div class="section">
                <div class="section-title">Datos Personales</div>
                <div class="grid">
                    <div class="info-group">
                        <span class="label">Género:</span>
                        <span class="value">${emp.gender === 'M' ? 'Masculino' : (emp.gender === 'F' ? 'Femenino' : 'No especificado')}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Teléfono:</span>
                        <span class="value">${emp.phone || 'N/A'}</span>
                    </div>
                    <div class="info-group" style="grid-column: 1 / -1;">
                        <span class="label">Dirección:</span>
                        <span class="value">${emp.address || 'N/A'}</span>
                    </div>
                </div>
            </div>

            <div class="section">
                <div class="section-title">Información Laboral</div>
                <div class="grid">
                    <div class="info-group">
                        <span class="label">Fecha de Ingreso:</span>
                        <span class="value">${emp.hireDate ? new Date(emp.hireDate).toLocaleDateString() : 'N/A'}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Departamento:</span>
                        <span class="value">${emp.department || 'N/A'}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Operación Asignada:</span>
                        <span class="value">${emp.operation || 'N/A'}</span>
                    </div>
                    <div class="info-group">
                        <span class="label">Actividad/Puesto:</span>
                        <span class="value">${emp.activity || 'N/A'}</span>
                    </div>
                </div>
            </div>

            <div class="section">
                <div class="section-title">Información de Pago</div>
                <div class="grid">
                    <div class="info-group">
                        <span class="label">Tipo de Empleado:</span>
                        <span class="value">${emp.type === 'fixed' ? 'Fijo' : 'Móvil'}</span>
                    </div>
                    ${salaryHtml}
                    <div class="info-group">
                        <span class="label">Método de Pago:</span>
                        <span class="value">${emp.paymentMethod === 'transfer' ? 'Transferencia' : 'Efectivo'}</span>
                    </div>
                    ${emp.paymentMethod === 'transfer' ? `
                    <div class="info-group">
                        <span class="label">Banco / Cuenta:</span>
                        <span class="value">${emp.bankName || 'N/A'} - ${emp.accountNumber || 'N/A'}</span>
                    </div>
                    ` : ''}
                </div>
            </div>

            <div class="footer">
                Documento generado por NóminaApp el ${new Date().toLocaleString()}<br>
                Registrado en sistema por: ${emp.createdBy || 'Sistema'}
            </div>
        </body>
        </html>
    `;

    printWindow.document.write(html);
    printWindow.document.close();
};

window.editOperation = (index) => {
    const op = state.operations[index];
    showModal('Editar Operación', `
            < div class="form-group" >
                    <label>Nombre de la Operación</label>
                    <input type="text" id="edit-op-name" class="form-control" value="${op.name}">
                </div>
                <div class="form-group">
                    <label>Número de Cuenta Contable</label>
                    <input type="text" id="edit-op-account" class="form-control" value="${op.account}">
                </div>
                <div class="form-group">
                    <label>Propósitos de la Operación:</label>
                    <div style="display: flex; flex-direction: column; gap: 8px; margin-top: 5px;">
                        <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                            <input type="checkbox" id="edit-op-use-acc" ${(op.useInAccounting === undefined || op.useInAccounting) ? 'checked' : ''}> Utilizar en contabilidad
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; font-weight: normal; cursor: pointer;">
                            <input type="checkbox" id="edit-op-use-labor" ${(op.useInLabor === undefined || op.useInLabor) ? 'checked' : ''}> Utilizar en empleados fijos y móviles
                        </label>
                    </div>
                </div>
        `, () => {
        const name = document.getElementById('edit-op-name').value;
        const account = document.getElementById('edit-op-account').value;
        const useInAccounting = document.getElementById('edit-op-use-acc').checked;
        const useInLabor = document.getElementById('edit-op-use-labor').checked;
        if (name && account) {
            const oldName = op.name;
            if (oldName && oldName !== name) {
                // Cascade update operation name
                if (state.employees) {
                    state.employees.forEach(emp => {
                        if (emp.operation === oldName) emp.operation = name;
                    });
                }
                const updateLogsAndResults = (payrolls) => {
                    if (!payrolls) return;
                    payrolls.forEach(p => {
                        if (p.dailyLogs) {
                            p.dailyLogs.forEach(log => {
                                if (log.op === oldName) log.op = name;
                            });
                        }
                        if (p.results) {
                            p.results.forEach(res => {
                                if (res.operation === oldName) res.operation = name;
                            });
                        }
                    });
                };
                updateLogsAndResults(state.activePayrolls);
                updateLogsAndResults(state.payrollHistory);
            }

            state.operations[index] = { ...op, name, account, useInAccounting, useInLabor };
            saveState();
            renderSection('operations');
            hideModal();
        }
    });
};

window.editActivity = (index) => {
    const act = state.activities[index];
    showModal('Editar Actividad', `
            < div class="form-group" >
                    <label>Nombre de la Actividad</label>
                    <input type="text" id="edit-act-name" class="form-control" value="${act.name}">
                </div>
                <div class="form-group">
                    <label>Valor / Número (Otro objetivo)</label>
                    <input type="number" id="edit-act-value" class="form-control" value="${act.value || 0}">
                </div>
                <div class="form-group">
                    <label>Salario Diario (Para Registro Diario)</label>
                    <input type="number" id="edit-act-daily-salary" class="form-control" value="${act.dailySalary || 0}">
                </div>
        `, () => {
        const name = document.getElementById('edit-act-name').value;
        const value = document.getElementById('edit-act-value').value;
        const dailySalary = document.getElementById('edit-act-daily-salary').value;
        if (name) {
            const oldName = act.name;
            if (oldName && oldName !== name) {
                // Cascade update activity name
                if (state.employees) {
                    state.employees.forEach(emp => {
                        if (emp.activity === oldName) emp.activity = name;
                    });
                }
                const updateLogsAndResults = (payrolls) => {
                    if (!payrolls) return;
                    payrolls.forEach(p => {
                        if (p.dailyLogs) {
                            p.dailyLogs.forEach(log => {
                                if (log.act === oldName) log.act = name;
                            });
                        }
                        if (p.results) {
                            p.results.forEach(res => {
                                if (res.activity === oldName) res.activity = name;
                            });
                        }
                    });
                };
                updateLogsAndResults(state.activePayrolls);
                updateLogsAndResults(state.payrollHistory);
            }

            state.activities[index] = { ...act, name, value: parseFloat(value) || 0, dailySalary: parseFloat(dailySalary) || 0 };
            saveState();
            renderSection('activities');
            hideModal();
        }
    });
};

window.deleteItem = (key, index) => {
    if (confirm('¿Seguro que desea eliminar este registro?')) {
        state[key].splice(index, 1);
        saveState();
        renderSection(key);
    }
};

// --- Quick Action Helpers ---
window.quickAddIncentive = (employeeName) => {
    showModal('Aplicar Incentivo', `
            < div class="form-group" >
                <label>Fecha</label>
                <input type="date" id="inc-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
                <label>Empleado</label>
                <input type="text" id="inc-emp" class="form-control" value="${employeeName}" readonly>
            </div>
            <div class="form-group">
                <label>Monto</label>
                <input type="number" id="inc-amount" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Motivo</label>
                <input type="text" id="inc-reason" class="form-control" placeholder="Ej: Bono por meta">
            </div>
        `, () => {
        // Extract regNumber
        let empReg = null;
        let empNameFinal = document.getElementById('inc-emp').value;
        if (empNameFinal.includes('[') && empNameFinal.includes(']')) {
            const match = empNameFinal.match(/\[(\d+)\]/);
            if (match) {
                empReg = match[1];
                empNameFinal = empNameFinal.split('] ')[1] || empNameFinal;
            }
        }

        const inc = {
            id: Date.now().toString(36) + Math.random().toString(36).substring(2),
            date: document.getElementById('inc-date').value,
            employeeName: empNameFinal,
            empReg: empReg,
            amount: document.getElementById('inc-amount').value,
            reason: document.getElementById('inc-reason').value,
            operation: state.settings.payrollAccounts?.incentives || ''
        };
        if (inc.employeeName && inc.amount && inc.date) {
            const bounds = getPayrollBounds();
            if (bounds && (inc.date < bounds.min || inc.date > bounds.max)) {
                alert(`La fecha debe estar dentro del rango de la nómina(${bounds.min} a ${bounds.max})`);
                return;
            }

            if (!state.incentives) state.incentives = [];
            state.incentives.push(inc);
            saveState();
            renderSection('employees');
            hideModal();
            alert('Incentivo registrado');
        }
    });
};

window.quickAddOvertime = (employeeName) => {
    let empReg = null;
    let empNameFinal = employeeName;
    if (employeeName.includes('[') && employeeName.includes(']')) {
        const match = employeeName.match(/\[(\d+)\]/);
        if (match) {
            empReg = match[1];
            empNameFinal = employeeName.split('] ')[1] || employeeName;
        }
    }

    const employee = state.employees.find(e => {
        if (empReg) return String(e.regNumber) === String(empReg);
        return `${e.firstName} ${e.lastName} ` === empNameFinal;
    });
    if (!employee || employee.type !== 'fixed') {
        alert('Solo empleados fijos aplican para horas extras automáticas.');
        return;
    }

    showModal('Registrar Horas Extras', `
            < div class="form-group" >
                <label>Fecha</label>
                <input type="date" id="ot-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
            </div>
            <div class="form-group">
                <label>Empleado</label>
                <input type="text" id="ot-emp" class="form-control" value="${employeeName}" readonly data-salary="${employee.salary}">
            </div>
            <div class="form-row">
                <div class="form-group">
                    <label>Horas</label>
                    <input type="number" id="ot-hours" class="form-control" placeholder="0">
                </div>
                <div class="form-group">
                    <label>Factor</label>
                    <input type="number" id="ot-factor" class="form-control" value="1.35" step="0.01">
                </div>
            </div>
            <div class="form-row">
                <div class="form-group" style="display: flex; align-items: center; margin-top: 15px;">
                    <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: bold;">
                        <input type="checkbox" id="ot-apply-tss"> Calcular retención de TSS
                    </label>
                </div>
            </div>
        `, () => {
        const salary = parseFloat(employee.salary);
        const hours = parseFloat(document.getElementById('ot-hours').value);
        const factor = parseFloat(document.getElementById('ot-factor').value);
        const date = document.getElementById('ot-date').value;
        const applyTSS = document.getElementById('ot-apply-tss') ? document.getElementById('ot-apply-tss').checked : false;

        if (hours && date) {
            const bounds = getPayrollBounds();
            if (bounds && (date < bounds.min || date > bounds.max)) {
                alert(`La fecha debe estar dentro del rango de la nómina(${bounds.min} a ${bounds.max})`);
                return;
            }

            const hourlyRate = (salary / 23.83) / 8;
            const extraPay = hourlyRate * hours * factor;
            state.overtime.push({
                id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                date,
                employeeName: empNameFinal,
                empReg: empReg,
                hours,
                factor,
                amount: extraPay.toFixed(2),
                applyTSS,
                operation: state.settings.payrollAccounts?.overtime || '',
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            });
            saveState();
            renderSection('employees');
            hideModal();
            alert('Horas extras registradas');
        }
    });
};

window.quickAddDiscount = (employeeName) => {
    let empReg = null;
    let empNameFinal = employeeName;
    if (employeeName.includes('[') && employeeName.includes(']')) {
        const match = employeeName.match(/\[(\d+)\]/);
        if (match) {
            empReg = match[1];
            empNameFinal = employeeName.split('] ')[1] || employeeName;
        }
    }
    showModal('Crear Descuento', `
            < div class="form-group" >
                <label>Empleado</label>
                <input type="text" id="disc-emp" class="form-control" value="${employeeName}" readonly>
            </div>
            <div class="form-group">
                <label>Monto</label>
                <input type="number" id="disc-amount" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Concepto / Motivo</label>
                <input type="text" id="disc-reason" class="form-control">
            </div>
        `, () => {
        const d = {
            id: Date.now().toString(36) + Math.random().toString(36).substring(2),
            employeeName: empNameFinal,
            empReg: empReg,
            amount: document.getElementById('disc-amount').value,
            reason: document.getElementById('disc-reason').value,
            operation: state.settings.payrollAccounts?.discounts || '',
            createdBy: window.globalState.currentUser?.name || 'Desconocido'
        };
        if (d.employeeName && d.amount) {
            state.discounts.push(d);
            saveState();
            renderSection('employees');
            hideModal();
            alert('Descuento registrado');
        }
    });
};

window.quickAddChristmasSalary = (employeeName) => {
    let empReg = null;
    let empNameFinal = employeeName;
    if (employeeName.includes('[') && employeeName.includes(']')) {
        const match = employeeName.match(/\[(\d+)\]/);
        if (match) {
            empReg = match[1];
            empNameFinal = employeeName.split('] ')[1] || employeeName;
        }
    }
    showModal('Salario de Navidad', `
            < div class="form-group" >
                <label>Empleado</label>
                <input type="text" id="chr-emp" class="form-control" value="${employeeName}" readonly>
            </div>
            <div class="form-group">
                <label>Monto (Monto Total a Pagar)</label>
                <input type="number" id="chr-amount" class="form-control" placeholder="0.00">
            </div>
            <div class="form-group">
                <label>Fecha de Pago Estimada</label>
                <input type="date" id="chr-date" class="form-control" value="${new Date().getFullYear()}-12-20">
            </div>
        `, () => {
        const amount = document.getElementById('chr-amount').value;
        const date = document.getElementById('chr-date').value;
        if (amount && date) {
            state.christmasSalary.push({
                id: Date.now().toString(36) + Math.random().toString(36).substring(2),
                employeeName: empNameFinal,
                empReg: empReg,
                amount,
                date,
                operation: state.settings.payrollAccounts?.christmas || '',
                createdBy: window.globalState.currentUser?.name || 'Desconocido'
            });
            saveState();
            renderSection('employees');
            hideModal();
            alert('Salario de Navidad registrado');
        }
    });
};

window.viewBenefitsHistory = async () => {
    try {
        const snapshot = await firebase.firestore().collection('benefitsHistory').orderBy('fechaRegistro', 'desc').get();
        const history = snapshot.docs.map(doc => ({ id: doc.id, ...doc.data() }));
        window.currentBenefitsHistoryList = history;
        
        let html = `
            <table class="data-table">
                <thead>
                    <tr>
                        <th>Fecha Reg.</th>
                        <th>Empleado</th>
                        <th>Salida</th>
                        <th>Total (RD$)</th>
                        <th>Acciones</th>
                    </tr>
                </thead>
                <tbody>
        `;
        
        if (history.length === 0) {
            html += `<tr><td colspan="5" style="text-align:center">No hay registros</td></tr>`;
        } else {
            history.forEach(record => {
                const regDate = record.fechaRegistro && record.fechaRegistro.toDate ? record.fechaRegistro.toDate().toLocaleDateString() : 'N/A';
                const total = parseFloat(record.total || 0).toLocaleString('en-US', { minimumFractionDigits: 2 });
                let dEnd = 'N/A';
                if (record.dateEnd) {
                    if (typeof record.dateEnd === 'string') {
                        dEnd = record.dateEnd.split('T')[0];
                    } else if (record.dateEnd.toDate) {
                        dEnd = record.dateEnd.toDate().toLocaleDateString();
                    } else if (record.dateEnd instanceof Date) {
                        dEnd = record.dateEnd.toISOString().split('T')[0];
                    }
                }
                html += `
                    <tr>
                        <td>${regDate}</td>
                        <td>${record.employeeName || 'Desconocido'}</td>
                        <td>${dEnd}</td>
                        <td>${total}</td>
                        <td>
                            <button class="btn btn-sm btn-primary" onclick="window.printHistoricalBenefits('${record.id}')" title="Imprimir" style="margin-right: 5px;">
                                <i class="fas fa-print"></i>
                            </button>
                            <button class="btn btn-sm btn-danger" onclick="window.revertBenefits('${record.id}', '${record.employeeId || ''}', '${record.idNumber || ''}')" title="Reversar">
                                <i class="fas fa-undo"></i>
                            </button>
                        </td>
                    </tr>
                `;
            });
        }
        
        html += `</tbody></table>`;
        showModal('Historial de Prestaciones', html, () => { hideModal(); });
        document.getElementById('modal-confirm-btn').style.display = 'none';
        document.getElementById('modal-cancel-btn').innerText = 'Cerrar';
    } catch (e) {
        alert("Error al cargar historial: " + e.message);
    }
};

window.printHistoricalBenefits = (docId) => {
    if (!window.currentBenefitsHistoryList) return;
    const record = window.currentBenefitsHistoryList.find(r => r.id === docId);
    if (!record) return;

    const fmt = (num) => 'RD$' + parseFloat(num || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const formatDate = (ds) => {
        if(!ds) return '-';
        const d = (typeof ds === 'string') ? new Date(ds) : (ds.toDate ? ds.toDate() : ds);
        return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
    };

    document.getElementById('rep-cedula').innerText = record.idNumber || '';
    document.getElementById('rep-nombre').innerText = record.employeeName || 'Desconocido';
    document.getElementById('rep-ingreso').innerText = formatDate(record.dateStart);
    document.getElementById('rep-salida').innerText = formatDate(record.dateEnd);
    document.getElementById('rep-tiempo').innerText = record.timeElapsed || '-';
    document.getElementById('rep-spd').innerText = fmt(record.SPD);
    document.getElementById('rep-salario').innerText = fmt(record.salaryMonthly) + ' Mensual';

    document.getElementById('rep-preaviso').innerHTML = parseFloat(record.montoPreaviso) > 0 ? `${fmt(record.montoPreaviso)} (${record.diasPreaviso || 0} días)` : 'RD$0.00';
    document.getElementById('rep-cesantia').innerHTML = parseFloat(record.montoCesantia) > 0 ? `${fmt(record.montoCesantia)} (${record.diasCesantia || 0} días)` : 'RD$0.00';
    document.getElementById('rep-vacaciones').innerHTML = parseFloat(record.montoVacaciones) > 0 ? `${fmt(record.montoVacaciones)} (${record.diasVacaciones || 0} días)` : '0.00';

    document.getElementById('rep-subtotal').innerText = fmt(record.subTotal);

    // Calculate regalia days string if needed or just output amount
    let regaliaStr = record.montoRegalia > 0 ? fmt(record.montoRegalia) : 'RD$0.00';
    document.getElementById('rep-regalia').innerHTML = regaliaStr;
    document.getElementById('rep-total').innerText = fmt(record.total);

    const end = (typeof record.dateEnd === 'string') ? new Date(record.dateEnd) : (record.dateEnd && record.dateEnd.toDate ? record.dateEnd.toDate() : new Date());
    const monthNames = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
    document.getElementById('rep-fecha-doc').innerText = `DADO A LOS ${end.getDate().toString().padStart(2, '0')} DÍAS DEL MES DE ${monthNames[end.getMonth()]} DEL AÑO ${end.getFullYear()}`;

    document.getElementById('benefits-report-area').style.display = 'block';
    
    // Hide the modal so it doesn't print over the report
    hideModal();

    setTimeout(() => {
        window.print();
        document.getElementById('benefits-report-area').style.display = 'none';
    }, 500);
};

window.revertBenefits = async (docId, employeeId, idNumber) => {
    if (!confirm("¿Seguro que desea reversar este registro? El empleado volverá a estar activo (se quitará su fecha de salida) y el registro se eliminará.")) return;
    try {
        await firebase.firestore().collection('benefitsHistory').doc(docId).delete();
        const empIndex = state.employees.findIndex(e => (employeeId && e.id === employeeId) || (idNumber && e.idNumber === idNumber));
        if (empIndex > -1) {
            state.employees[empIndex].active = true;
            state.employees[empIndex].terminationDate = null;
            saveState();
        }
        alert("Registro reversado exitosamente.");
        hideModal();
        if (state.currentSection === 'benefits') renderSection('benefits');
    } catch (e) {
        alert("Error al reversar: " + e.message);
    }
};

// --- Module: Benefits (Prestaciones Laborales) ---
const renderBenefits = (container) => {
    container.innerHTML = `
        <div class="header-action hidden-print">
            <h1>Cálculo de Prestaciones Laborales</h1>
            <div>
                <button class="btn btn-secondary" onclick="window.viewBenefitsHistory()" style="margin-right: 10px;">
                    <i class="fas fa-history"></i> Histórico
                </button>
                <button class="btn btn-primary" id="btn-register-benefits" style="display:none; margin-right: 10px; background-color: var(--success);">
                    <i class="fas fa-save"></i> Registrar Prestaciones
                </button>
                <button class="btn btn-primary" onclick="window.printBenefitsReport()" id="btn-print-benefits" style="display:none;">
                    <i class="fas fa-print"></i> Imprimir Liquidación
                </button>
            </div>
        </div>
        
        <div class="card mt-4 hidden-print" id="benefits-form-card">
            <div class="form-row">
                <div class="form-group">
                    <label>Escriba el Empleado a Buscar</label>
                    <input list="ben-emp-list" id="ben-emp-search" class="form-control" placeholder="Buscar por nombre o cédula...">
                    <datalist id="ben-emp-list">
                        ${window.getVisibleEmployees().filter(e => e.active !== false).map(e => `<option value="${((e.idNumber ? e.idNumber + ' - ' : '') + (e.firstName || '') + ' ' + (e.lastName || '')).trim()}"></option>`).join('')}
                    </datalist>
                </div>
            </div>
            
            <div id="ben-warning-msg" style="display: none; padding: 15px; margin-bottom: 20px; border-radius: 4px; background-color: #f8d7da; color: #721c24; border: 1px solid #f5c6cb;"></div>
            
            <div id="ben-details-section" style="display: none;">
                <div class="form-row">
                    <div class="form-group">
                        <label>Fecha de Ingreso</label>
                        <input type="date" id="ben-hire-date" class="form-control" readonly>
                    </div>
                    <div class="form-group">
                        <label>Fecha de Salida</label>
                        <input type="date" id="ben-exit-date" class="form-control" value="${new Date().toISOString().split('T')[0]}">
                    </div>
                </div>
                
                <div class="form-row">
                    <div class="form-group">
                        <label>Salario Promedio Mensual Registrado (RD$)</label>
                        <input type="number" id="ben-salary" class="form-control">
                    </div>
                    <div class="form-group" style="display: flex; flex-direction: column; justify-content: center;">
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; margin-top: 10px;">
                            <input type="checkbox" id="ben-preaviso"> El empleador ya dio el Preaviso (No pagar)
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; margin-top: 10px;">
                            <input type="checkbox" id="ben-cesantia-omitir"> Omitir Cesantía (Desahucio no aplica u otra causa)
                        </label>
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; margin-top: 10px;">
                            <input type="checkbox" id="ben-vacaciones-tomadas"> El empleado ya tomó sus vacaciones este año (No pagar)
                        </label>
                    </div>
                </div>
                
                <button class="btn btn-primary mt-4" id="btn-calculate-benefits" style="width: 100%;">
                    <i class="fas fa-calculator"></i> Calcular Prestaciones
                </button>
            </div>
        </div>

        <div id="benefits-report-area" style="display: none;" class="mt-4 card printable-page">
            <div class="report-header" style="text-align: center; margin-bottom: 20px;">
                <img src="https://upload.wikimedia.org/wikipedia/commons/thumb/1/1b/Coat_of_arms_of_the_Dominican_Republic.svg/150px-Coat_of_arms_of_the_Dominican_Republic.svg.png" alt="Escudo RD" style="height: 80px; margin-bottom: 10px;">
                <h1 style="font-size: 24px; margin: 0; font-family: 'Times New Roman', Times, serif;">República Dominicana</h1>
                <h2 style="font-size: 18px; margin: 0; font-family: 'Times New Roman', Times, serif; font-weight: normal;">Ministerio de Trabajo</h2>
            </div>
            
            <hr style="border: 0; border-top: 1px solid #ccc; margin: 15px 0;">
            <p style="text-align: center; font-size: 12px; font-family: 'Times New Roman', Times, serif;">Cálculo Prestaciones Laborales y Derechos Adquiridos</p>
            <hr style="border: 0; border-top: 1px solid #ccc; margin: 15px 0 25px 0;">
            
            <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; font-family: 'Arial', sans-serif; font-size: 13px;">
                <tr>
                    <td style="padding: 5px; font-weight: bold; width: 30%;">Cédula:</td>
                    <td id="rep-cedula" style="padding: 5px;">-</td>
                    <td style="padding: 5px;"></td>
                    <td style="padding: 5px;"></td>
                </tr>
                <tr>
                    <td style="padding: 5px; font-weight: bold;">Nombre del Solicitante:</td>
                    <td id="rep-nombre" style="padding: 5px;" colspan="3">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; font-weight: bold;">Lugar de Trabajo o Empleador:</td>
                    <td id="rep-empleador" style="padding: 5px; text-transform: uppercase;" colspan="3">${state.settings.companyName || 'NÓMINAAPP'}</td>
                </tr>
                <tr>
                    <td style="padding: 5px; font-weight: bold;">Fecha de Ingreso:</td>
                    <td id="rep-ingreso" style="padding: 5px;">-</td>
                    <td style="padding: 5px; font-weight: bold;">Fecha de Salida:</td>
                    <td id="rep-salida" style="padding: 5px;">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; font-weight: bold;">Tiempo Laborado:</td>
                    <td id="rep-tiempo" style="padding: 5px;">-</td>
                    <td style="padding: 5px; font-weight: bold;">Salario Promedio Diario:</td>
                    <td id="rep-spd" style="padding: 5px;">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; font-weight: bold;">Salario Actual:</td>
                    <td id="rep-salario" style="padding: 5px;">- Mensual</td>
                    <td colspan="2"></td>
                </tr>
            </table>

            <hr style="border: 0; border-top: 1px solid #ccc; margin: 25px 0;">
            <h2 style="text-align: center; font-size: 22px; font-family: 'Times New Roman', Times, serif; font-weight: normal; margin-bottom: 25px;">Prestaciones Laborales y Derechos Adquiridos</h2>
            <hr style="border: 0; border-top: 1px solid #ccc; margin: 0 0 25px 0;">

            <table style="width: 100%; border-collapse: collapse; font-family: 'Arial', sans-serif; font-size: 13px;">
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold; width: 50%;">Salario Preaviso (art. 76 C.T.):</td>
                    <td id="rep-preaviso" style="padding: 5px; text-align: left;">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold;">Cesantía (Art. 80 C.T. antes 29/05/1992):</td>
                    <td style="padding: 5px; text-align: left;">RD$0.00</td>
                </tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold;">Cesantía (Art.80 C.T. después 29/05/1992):</td>
                    <td id="rep-cesantia" style="padding: 5px; text-align: left;">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold;">Salario Vacaciones (art.177 C.T.):</td>
                    <td id="rep-vacaciones" style="padding: 5px; text-align: left;">-</td>
                </tr>
                <tr><td colspan="2" style="height: 20px;"></td></tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold; font-size: 15px;">SubTotal a Recibir:</td>
                    <td id="rep-subtotal" style="padding: 5px; text-align: left; font-size: 16px;">-</td>
                </tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold;">Salario Navidad (art.219 C.T.):</td>
                    <td id="rep-regalia" style="padding: 5px; text-align: left;">-</td>
                </tr>
                <tr><td colspan="2" style="height: 30px;"></td></tr>
                <tr>
                    <td style="padding: 5px; text-align: right; font-weight: bold; font-size: 20px;">Total a Recibir:</td>
                    <td id="rep-total" style="padding: 5px; text-align: left; font-size: 20px; font-weight: bold;">-</td>
                </tr>
            </table>

            <div style="margin-top: 50px; font-family: 'Arial', sans-serif; font-size: 10px; text-align: justify; line-height: 1.4;">
                <strong>NOTA:</strong> ESTOS CÁLCULOS HAN SIDO REALIZADOS EN BASE A LAS INFORMACIONES SUMINISTRADAS POR LA PARTE INTERESADA. POR TANTO, LOS MISMOS NO SE IMPONEN A LA PARTE CONTRARIA NI AL JUEZ DE TRABAJO Y NO APLICAN EN LOS CASOS DE TRABAJADORAS PROTEGIDAS POR LA MATERNIDAD, TRABAJADORES PROTEGIDOS POR EL FUERO SINDICAL, TRABAJADORES CON VIH, NI PARA LOS DEMÁS CASOS EN LOS QUE LAS NORMAS LABORALES PROHIBEN LA TERMINACIÓN DEL CONTRATO DE TRABAJO.
                <div style="text-align: center; margin-top: 15px; font-weight: bold; font-size: 11px;" id="rep-fecha-doc"></div>
            </div>

            <div style="margin-top: 60px; display: flex; justify-content: space-between; font-family: 'Arial', sans-serif; font-size: 12px;">
                <div style="width: 40%; border-top: 1px solid black; text-align: center; padding-top: 5px;">
                    Inspector(a) de Trabajo
                </div>
                <div style="width: 40%; border-top: 1px solid black; text-align: center; padding-top: 5px;">
                    Representante Local de Trabajo o Supervisor(a)
                </div>
            </div>
        </div>
    `;

    const empSearch = document.getElementById('ben-emp-search');
    const detailsSection = document.getElementById('ben-details-section');
    const btnCalculate = document.getElementById('btn-calculate-benefits');
    const btnPrint = document.getElementById('btn-print-benefits');
    const reportArea = document.getElementById('benefits-report-area');

    let currentSelectedEmployee = null;

    empSearch.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase().trim();

        // Buscar coincidencia exacta por el string completo del datalist o id
        let emp = state.employees.find(emp => {
            if (emp.active === false) return false;
            const fName = emp.firstName || '';
            const lName = emp.lastName || '';
            const datalistStr = `${emp.idNumber ? emp.idNumber + ' - ' : ''}${fName} ${lName}`.trim().toLowerCase();
            return datalistStr === query || (emp.idNumber && String(emp.idNumber).toLowerCase() === query);
        });

        // Si no hay exacta, buscar coincidencia parcial
        if (!emp) {
            emp = state.employees.find(emp => {
                if (emp.active === false) return false;
                const fName = (emp.firstName || '').toLowerCase();
                const lName = (emp.lastName || '').toLowerCase();
                const full = `${fName} ${lName}`;
                return fName.includes(query) || lName.includes(query) || full.includes(query);
            });
        }

        const warningMsg = document.getElementById('ben-warning-msg');
        
        if (!emp || query.length === 0) {
            detailsSection.style.display = 'none';
            reportArea.style.display = 'none';
            btnPrint.style.display = 'none';
            warningMsg.style.display = 'none';
            currentSelectedEmployee = null;
            return;
        }

        currentSelectedEmployee = emp;

        // Si ya tiene prestaciones registradas pendientes (tiene terminationDate)
        if (emp.terminationDate) {
            warningMsg.style.display = 'block';
            warningMsg.innerHTML = '<i class="fas fa-exclamation-triangle"></i> Este empleado ya tiene prestaciones laborales registradas y fecha de salida programada.';
            detailsSection.style.display = 'none';
            reportArea.style.display = 'none';
            btnPrint.style.display = 'none';
            return;
        }

        warningMsg.style.display = 'none';

        document.getElementById('ben-hire-date').value = emp.hireDate;
        document.getElementById('ben-salary').value = emp.salary || 0;

        // Si es movil destajero que no tiene sueldo, sugerir poner sueldo prop.
        if (emp.type === 'mobile' && (!emp.salary || emp.salary == 0)) {
            // Replace annoying alert with a console log or non-blocking notification
            console.warn("Atención: El empleado seleccionado es Móvil y no tiene salario base. Por favor inserte manualmente el Promedio Mensual devengado en los últimos 12 meses.");
            warningMsg.style.display = 'block';
            warningMsg.innerHTML = '<i class="fas fa-info-circle"></i> <strong>Atención:</strong> El empleado seleccionado es Móvil y no tiene salario base. Por favor inserte manualmente el Promedio Mensual devengado en los últimos 12 meses.';
        }

        detailsSection.style.display = 'block';
        reportArea.style.display = 'none';
        btnPrint.style.display = 'none';
    });

    btnCalculate.addEventListener('click', () => {
        if (!currentSelectedEmployee) return;

        const dateStartStr = document.getElementById('ben-hire-date').value;
        const dateEndStr = document.getElementById('ben-exit-date').value;
        const salaryMonthly = parseFloat(document.getElementById('ben-salary').value) || 0;
        const omitPreaviso = document.getElementById('ben-preaviso').checked;
        const omitCesantia = document.getElementById('ben-cesantia-omitir').checked;
        const omitVacaciones = document.getElementById('ben-vacaciones-tomadas').checked;

        if (!dateStartStr || !dateEndStr || salaryMonthly <= 0) {
            alert('Asegúrese de proveer fecha de salida válida y un salario mayor a 0.');
            return;
        }

        const [sY, sM, sD] = dateStartStr.split('-');
        const start = new Date(sY, sM - 1, sD);

        const [eY, eM, eD] = dateEndStr.split('-');
        const end = new Date(eY, eM - 1, eD);

        if (end < start) {
            alert('La fecha de salida no puede ser menor a la de ingreso');
            return;
        }

        // --- CÁLCULOS LÓGICA MIN. TRABAJO ---
        function calculateDRLaborTime(dStart, dEnd) {
            if (dEnd < dStart) return { years: 0, months: 0, days: 0 };
            if (dStart.getFullYear() === dEnd.getFullYear() && dStart.getMonth() === dEnd.getMonth()) {
                let d = dEnd.getDate() - dStart.getDate() + 1;
                let daysInM = new Date(dStart.getFullYear(), dStart.getMonth() + 1, 0).getDate();
                if (dStart.getDate() === 1 && dEnd.getDate() === daysInM) return { years: 0, months: 1, days: 0 };
                return { years: 0, months: 0, days: d };
            }
            let yFull = 0, mFull = 0;
            for (let y = dStart.getFullYear() + 1; y < dEnd.getFullYear(); y++) yFull++;
            let stY = dStart.getFullYear(), enY = dEnd.getFullYear();
            let dInS = new Date(stY, dStart.getMonth() + 1, 0).getDate();
            let isSFull = (dStart.getDate() === 1);
            let isEFull = (dEnd.getDate() === new Date(enY, dEnd.getMonth() + 1, 0).getDate());
            let sLoop = isSFull ? dStart.getMonth() : dStart.getMonth() + 1;
            let eLoop = isEFull ? dEnd.getMonth() : dEnd.getMonth() - 1;
            if (stY === enY) {
                for (let m = sLoop; m <= eLoop; m++) mFull++;
            } else {
                for (let m = sLoop; m <= 11; m++) mFull++;
                for (let m = 0; m <= eLoop; m++) mFull++;
            }
            yFull += Math.floor(mFull / 12);
            mFull = mFull % 12;
            let dTotal = 0;
            if (!isSFull) dTotal += dInS - dStart.getDate() + 1;
            if (!isEFull) dTotal += dEnd.getDate();
            if (dTotal >= 30) {
                mFull += Math.floor(dTotal / 30);
                dTotal = dTotal % 30;
            }
            if (mFull >= 12) {
                yFull += Math.floor(mFull / 12);
                mFull = mFull % 12;
            }
            return { years: yFull, months: mFull, days: dTotal };
        }

        const laborTime = calculateDRLaborTime(start, end);
        let diffYears = laborTime.years;
        let diffMonths = laborTime.months;
        let diffDays = laborTime.days;

        let totalMonthsWorked = (diffYears * 12) + diffMonths;

        // 2. SPD
        const SPD = salaryMonthly / 23.83;

        // 3. Preaviso (Art 76)
        let diasPreaviso = 0;
        if (!omitPreaviso) {
            if (totalMonthsWorked >= 3 && totalMonthsWorked < 6) diasPreaviso = 7;
            else if (totalMonthsWorked >= 6 && totalMonthsWorked < 12) diasPreaviso = 14;
            else if (totalMonthsWorked >= 12) diasPreaviso = 28;
        }
        const montoPreaviso = diasPreaviso * SPD;

        // 4. Cesantía (Art 80)
        let diasCesantia = 0;
        if (!omitCesantia) {
            if (diffYears >= 1 && diffYears < 5) diasCesantia += diffYears * 21;
            else if (diffYears >= 5) diasCesantia += diffYears * 23;

            if (diffMonths >= 3 && diffMonths < 6) diasCesantia += 6;
            else if (diffMonths >= 6 && diffMonths < 12) diasCesantia += 13;
        }

        const montoCesantia = diasCesantia * SPD;

        // 5. Vacaciones (Art 177)
        let diasVacaciones = 0;
        if (!omitVacaciones) {
            if (diffYears === 0) {
                if (diffMonths >= 5 && diffMonths < 6) diasVacaciones = 6;
                else if (diffMonths >= 6 && diffMonths < 7) diasVacaciones = 7;
                else if (diffMonths >= 7 && diffMonths < 8) diasVacaciones = 8;
                else if (diffMonths >= 8 && diffMonths < 9) diasVacaciones = 9;
                else if (diffMonths >= 9 && diffMonths < 10) diasVacaciones = 10;
                else if (diffMonths >= 10 && diffMonths < 11) diasVacaciones = 11;
                else if (diffMonths >= 11 && diffMonths < 12) diasVacaciones = 12;
            } else {
                if (diffYears >= 1 && diffYears < 5) diasVacaciones = 14;
                else if (diffYears >= 5) diasVacaciones = 18;
            }
        }
        const montoVacaciones = diasVacaciones * SPD;

        // 6. Regalía Pascual (Art 219) - Proporcional al año de salida
        const inicioAno = new Date(end.getFullYear(), 0, 1);
        let startDateRegalia = start > inicioAno ? start : inicioAno;

        let montoSumaSalariosEsteAno = 0;
        let dCursor = new Date(startDateRegalia);

        while (dCursor <= end) {
            let year = dCursor.getFullYear();
            let month = dCursor.getMonth();
            let daysInMonth = new Date(year, month + 1, 0).getDate();

            let startOfMonthWorked = (dCursor.getTime() === new Date(year, month, 1).getTime());
            let endOfMonthWorked = false;
            let endMonthDay = daysInMonth;

            if (end.getFullYear() === year && end.getMonth() === month) {
                endMonthDay = end.getDate();
                if (end.getDate() === daysInMonth) endOfMonthWorked = true;
            } else {
                endOfMonthWorked = true;
            }

            let daysWorkedInMonth = endMonthDay - dCursor.getDate() + 1;

            if (startOfMonthWorked && endOfMonthWorked) {
                montoSumaSalariosEsteAno += salaryMonthly;
            } else {
                montoSumaSalariosEsteAno += (salaryMonthly / daysInMonth) * daysWorkedInMonth;
            }
            dCursor = new Date(year, month + 1, 1);
        }

        const montoRegalia = montoSumaSalariosEsteAno / 12;

        // Totales
        const subTotal = montoPreaviso + montoCesantia + montoVacaciones;
        const total = subTotal + montoRegalia;

        // Formato visual temporal Regalía
        const regaliaTime = calculateDRLaborTime(startDateRegalia, end);
        let regDaysStr = `(${regaliaTime.months} meses${regaliaTime.days > 0 ? ' y ' + regaliaTime.days + ' día(s)' : ''})`;

        // --- RENDERIZADO DEL INFORME ---
        const fmt = (num) => 'RD$' + parseFloat(num).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
        const formatDate = (ds) => {
            const d = new Date(ds);
            return `${d.getDate().toString().padStart(2, '0')}/${(d.getMonth() + 1).toString().padStart(2, '0')}/${d.getFullYear()}`;
        };

        document.getElementById('rep-cedula').innerText = currentSelectedEmployee.idNumber;
        document.getElementById('rep-nombre').innerText = `${currentSelectedEmployee.firstName} ${currentSelectedEmployee.lastName}`;
        document.getElementById('rep-ingreso').innerText = formatDate(start);
        document.getElementById('rep-salida').innerText = formatDate(end);
        document.getElementById('rep-tiempo').innerText = `${diffYears} años , ${diffMonths} meses y ${diffDays} días`;
        document.getElementById('rep-spd').innerText = fmt(SPD);
        document.getElementById('rep-salario').innerText = fmt(salaryMonthly) + ' Mensual';

        document.getElementById('rep-preaviso').innerHTML = montoPreaviso > 0 ? `${fmt(montoPreaviso)} (${diasPreaviso} días)` : 'RD$0.00';
        document.getElementById('rep-cesantia').innerHTML = montoCesantia > 0 ? `${fmt(montoCesantia)} (${diasCesantia} días)` : 'RD$0.00';
        document.getElementById('rep-vacaciones').innerHTML = montoVacaciones > 0 ? `${fmt(montoVacaciones)} (${diasVacaciones} días)` : '0.00';

        document.getElementById('rep-subtotal').innerText = fmt(subTotal);

        document.getElementById('rep-regalia').innerHTML = montoRegalia > 0 ? `${fmt(montoRegalia)} ${regDaysStr}` : 'RD$0.00';
        document.getElementById('rep-total').innerText = fmt(total);

        // Fecha de doc texto
        const monthNames = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
        document.getElementById('rep-fecha-doc').innerText = `DADO A LOS ${end.getDate().toString().padStart(2, '0')} DÍAS DEL MES DE ${monthNames[end.getMonth()]} DEL AÑO ${end.getFullYear()}`;

        reportArea.style.display = 'block';
        btnPrint.style.display = 'inline-block';
        const btnRegister = document.getElementById('btn-register-benefits');
        btnRegister.style.display = 'inline-block';

        // Almacenar data globalmente para guardar
        window.currentCalculatedBenefits = {
            employeeId: currentSelectedEmployee.id || currentSelectedEmployee.idNumber || '',
            idNumber: currentSelectedEmployee.idNumber || '',
            employeeName: `${currentSelectedEmployee.firstName || ''} ${currentSelectedEmployee.lastName || ''}`.trim(),
            dateStart: start.toISOString(),
            dateEnd: end.toISOString(),
            timeElapsed: `${diffYears} años , ${diffMonths} meses y ${diffDays} días`,
            SPD: SPD || 0,
            salaryMonthly: salaryMonthly || 0,
            montoPreaviso: montoPreaviso || 0,
            diasPreaviso: diasPreaviso || 0,
            montoCesantia: montoCesantia || 0,
            diasCesantia: diasCesantia || 0,
            montoVacaciones: montoVacaciones || 0,
            diasVacaciones: diasVacaciones || 0,
            montoRegalia: montoRegalia || 0,
            subTotal: subTotal || 0,
            total: total || 0,
            fechaRegistro: firebase.firestore.FieldValue.serverTimestamp()
        };
    });

    document.getElementById('btn-register-benefits').addEventListener('click', async () => {
        if (!window.currentCalculatedBenefits || !currentSelectedEmployee) return;
        if (confirm(`¿Desea registrar las prestaciones de ${currentSelectedEmployee.firstName} por un total de RD$${window.currentCalculatedBenefits.total.toLocaleString('en-US', { minimumFractionDigits: 2 })} y deshabilitar al empleado de futuras nóminas?`)) {
            try {
                const registerBtn = document.getElementById('btn-register-benefits');
                registerBtn.disabled = true;
                registerBtn.innerHTML = '<i class="fas fa-spinner fa-spin"></i> Registrando...';

                // Registrar historial
                await firebase.firestore().collection('benefitsHistory').add({
                    ...window.currentCalculatedBenefits,
                    fechaRegistro: firebase.firestore.FieldValue.serverTimestamp()
                });

                // Set terminationDate in employee state. Employee will be automatically disabled when their final payroll is closed.
                const empIndex = state.employees.findIndex(e => e.id === (currentSelectedEmployee.id || currentSelectedEmployee.idNumber) || e.idNumber === currentSelectedEmployee.idNumber);
                if (empIndex > -1) {
                    let exitD = window.currentCalculatedBenefits.dateEnd;
                    if (exitD instanceof Date) {
                        exitD = exitD.toISOString().split('T')[0];
                    } else if (typeof exitD === 'string') {
                        exitD = exitD.split('T')[0];
                    }
                    state.employees[empIndex].terminationDate = exitD;
                    saveState();
                }

                alert('Prestaciones registradas exitosamente. El empleado cobrará sus días trabajados en su última nómina y será inactivado al cerrarla.');


                // Limpiar vista
                document.getElementById('ben-emp-search').value = '';
                detailsSection.style.display = 'none';
                reportArea.style.display = 'none';
                btnPrint.style.display = 'none';
                registerBtn.style.display = 'none';
                registerBtn.disabled = false;
                registerBtn.innerHTML = '<i class="fas fa-save"></i> Registrar Prestaciones';
                currentSelectedEmployee = null;
                window.currentCalculatedBenefits = null;

                // Actualizar UI general re-renderizando
                switchSection('benefits');
            } catch (e) {
                console.error("Error al registrar prestaciones:", e);
                alert("Error al registrar las prestaciones: " + (e.message || String(e)));
                const registerBtn = document.getElementById('btn-register-benefits');
                registerBtn.disabled = false;
                registerBtn.innerHTML = '<i class="fas fa-save"></i> Registrar Prestaciones';
            }
        }
    });

};

// --- Module: Vacations ---
const renderVacations = (container) => {
    // 1. Lógica para determinar Vacaciones Pendientes
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const msInDay = 24 * 60 * 60 * 1000;
    const currentYear = today.getFullYear();

    // Arrays para las tablas
    const pendingVacations = [];
    const activeTakenVacations = [];

    state.employees.forEach(emp => {
        if (emp.active === false) return; // Skip inactivos
        if (!emp.hireDate) return;

        // Validar Retornos Activos (Vacaciones Tomadas)
        const pendingReturn = state.vacations.find(v => v.employeeId === emp.idNumber && v.type === 'Tomada' && !v.returned);
        if (pendingReturn) {
            const returnDate = new Date(pendingReturn.returnDate);
            returnDate.setHours(0, 0, 0, 0);

            const diffDays = Math.round((returnDate - today) / msInDay);
            let statusBadge = '';
            if (diffDays < 0) {
                statusBadge = '<span class="status-badge inactive">Atrasado</span>';
            } else if (diffDays <= 1) {
                statusBadge = '<span class="status-badge" style="background-color: var(--warning); color: black;">Mañana</span>';
            } else {
                statusBadge = `<span class="status-badge" style="background-color: var(--accent-color);">${diffDays} días rest.</span>`;
            }

            activeTakenVacations.push({
                ...emp,
                vacData: pendingReturn,
                statusBadge,
                diffDays
            });
            return; // Si está de vacaciones, no evaluar "Pendientes"
        }

        // Evaluar Pendientes (Aniversario)
        let hireDate = new Date(emp.hireDate);
        hireDate.setHours(0, 0, 0, 0);
        let yearsWorked = currentYear - hireDate.getFullYear();

        if (yearsWorked > 0) {
            let anniversaryThisYear = new Date(currentYear, hireDate.getMonth(), hireDate.getDate());
            let daysUntilAnniversary = Math.round((anniversaryThisYear - today) / msInDay);

            // Verificar si YÁ se le registró vacaciones este año
            const yaRegistrado = state.vacations.some(v => v.employeeId === emp.idNumber && v.periodYear === currentYear);

            if (!yaRegistrado) {
                let alertPending = false;
                let badge = '';

                if (daysUntilAnniversary < 0) {
                    alertPending = true;
                    badge = '<span class="status-badge inactive">Atrasado</span>';
                } else if (daysUntilAnniversary <= 7) {
                    alertPending = true;
                    badge = `<span class="status-badge" style="background-color: var(--warning); color: black;">En ${daysUntilAnniversary} día(s)</span>`;
                }

                if (alertPending) {
                    pendingVacations.push({
                        ...emp,
                        yearsWorked,
                        anniversaryThisYear,
                        badge
                    });
                }
            }
        }
    });

    container.innerHTML = `
        <div class="header-action">
            <h1>Control de Vacaciones</h1>
        </div>
        
        <!-- Alertas de Pendientes -->
        <div class="card mt-4" style="border-left: 4px solid var(--warning);">
            <h3><i class="fas fa-exclamation-triangle" style="color: var(--warning);"></i> Vacaciones Pendientes (Próximas o Atrasadas)</h3>
            <table class="data-table mt-2">
                <thead>
                    <tr>
                        <th>Cédula</th>
                        <th>Nombre</th>
                        <th>Fecha Ingreso</th>
                        <th>Aniversario</th>
                        <th>Años Cumplidos</th>
                        <th>Estado</th>
                    </tr>
                </thead>
                <tbody>
                    ${pendingVacations.length === 0 ? '<tr><td colspan="6" style="text-align:center; color: var(--text-secondary);">No hay vacaciones pendientes o próximas (7 días).</td></tr>' : ''}
                    ${pendingVacations.map(p => `
                        <tr>
                            <td>${p.idNumber}</td>
                            <td>${p.firstName} ${p.lastName}</td>
                            <td>${p.hireDate}</td>
                            <td>${p.anniversaryThisYear.toLocaleDateString()}</td>
                            <td>${p.yearsWorked}</td>
                            <td>${p.badge}</td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>

        <!-- Registro de Vacaciones -->
        <div class="card mt-4">
            <h3><i class="fas fa-plus"></i> Registrar Nueva Vacación</h3>
            <div class="form-row mt-3">
                <div class="form-group" style="flex: 2;">
                    <label>Buscar Empleado (Sólo Activos)</label>
                    <input list="vac-emp-list" id="vac-emp-search" class="form-control" placeholder="Escriba nombre o cédula...">
                    <datalist id="vac-emp-list">
                        ${window.getVisibleEmployees().filter(e => e.active !== false).map(e => `<option value="${e.firstName} ${e.lastName}">[${e.idNumber}] ${e.firstName} ${e.lastName}</option>`).join('')}
                    </datalist>
                </div>
                <div class="form-group">
                    <label>Periodo (Año)</label>
                    <input type="number" id="vac-period" class="form-control" value="${currentYear}">
                </div>
            </div>

            <div id="vac-details-section" style="display: none; padding-top: 15px; border-top: 1px solid var(--border-color); margin-top: 15px;">
                <div class="form-row">
                    <div class="form-group">
                        <label>Salario Base (RD$)</label>
                        <input type="number" id="vac-salary" class="form-control" readonly>
                    </div>
                    <div class="form-group">
                        <label>Años en la Empresa</label>
                        <input type="number" id="vac-years" class="form-control" readonly>
                    </div>
                    <div class="form-group">
                        <label>Días Correspondientes</label>
                        <input type="number" id="vac-days" class="form-control" readonly>
                    </div>
                    <div class="form-group">
                        <label>Monto a Pagar (RD$)</label>
                        <input type="text" id="vac-amount" class="form-control" readonly style="color: var(--success); font-weight: bold;">
                    </div>
                </div>

                <div class="form-row">
                    <div class="form-group">
                        <label>Modalidad</label>
                        <select id="vac-type" class="form-control">
                            <option value="Tomada">Tomada (Descanso Físico)</option>
                            <option value="Pagada">Pagada (Sigue Trabajando)</option>
                        </select>
                    </div>
                    <div class="form-group vac-dates-group">
                        <label>Fecha de Salida</label>
                        <input type="date" id="vac-out-date" class="form-control">
                    </div>
                    <div class="form-group vac-dates-group">
                        <label>Fecha de Retorno</label>
                        <input type="date" id="vac-in-date" class="form-control">
                    </div>
                </div>
                
                <div class="form-row">
                    <div class="form-group" style="display: flex; align-items: center; margin-top: 15px;">
                        <label style="display: flex; align-items: center; gap: 8px; cursor: pointer; font-weight: bold;">
                            <input type="checkbox" id="vac-apply-tss" checked> Calcular retención de TSS
                        </label>
                    </div>
                </div>
                
                <button class="btn btn-primary mt-3" id="btn-save-vacation" style="width: 100%;">
                    <i class="fas fa-save"></i> Registrar Vacación
                </button>
            </div>
        </div>

        <!-- Alertas de Retorno -->
        <div class="card mt-4" style="border-left: 4px solid var(--accent-color);">
            <h3><i class="fas fa-plane-arrival" style="color: var(--accent-color);"></i> Retornos Próximos o Atrasados (Descanso Físico)</h3>
            <table class="data-table mt-2">
                <thead>
                    <tr>
                        <th>Cédula</th>
                        <th>Nombre</th>
                        <th>Fecha Salida</th>
                        <th>Fecha Retorno</th>
                        <th>Estado</th>
                        <th>Acción</th>
                    </tr>
                </thead>
                <tbody>
                    ${activeTakenVacations.length === 0 ? '<tr><td colspan="6" style="text-align:center; color: var(--text-secondary);">No hay empleados actualmente en descanso físico de vacaciones.</td></tr>' : ''}
                    ${activeTakenVacations.map((p, idx) => `
                        <tr>
                            <td>${p.idNumber}</td>
                            <td>${p.firstName} ${p.lastName}</td>
                            <td>${p.vacData.outDate}</td>
                            <td>${p.vacData.returnDate}</td>
                            <td>${p.statusBadge}</td>
                            <td>
                                <button class="btn btn-primary btn-sm" onclick="window.markVacationReturned('${p.vacData.id}')">
                                    <i class="fas fa-check"></i> Marcar Retorno
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>

        <!-- Historial de Vacaciones -->
        <div class="card mt-4">
            <h3><i class="fas fa-history"></i> Historial de Vacaciones Registradas</h3>
            <table class="data-table mt-2">
                <thead>
                    <tr>
                        <th>Cédula</th>
                        <th>Nombre</th>
                        <th>Periodo</th>
                        <th>Modalidad</th>
                        <th>Monto (RD$)</th>
                        <th>Acción</th>
                    </tr>
                </thead>
                <tbody>
                    ${(!state.vacations || state.vacations.length === 0) ? '<tr><td colspan="6" style="text-align:center; color: var(--text-secondary);">No hay historial de vacaciones registradas.</td></tr>' : ''}
                    ${(state.vacations || []).slice().reverse().map(v => `
                        <tr>
                            <td>${v.employeeId}</td>
                            <td>${v.employeeName}</td>
                            <td>${v.periodYear}</td>
                            <td>${v.type}</td>
                            <td>${v.totalPay ? v.totalPay.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00'}</td>
                            <td>
                                <button class="btn btn-secondary btn-sm" onclick="window.printVacation('${v.id}')">
                                    <i class="fas fa-print"></i> Imprimir
                                </button>
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
            </table>
        </div>
    `;

    // Interacción del Formulario
    const vacSearch = document.getElementById('vac-emp-search');
    const detailsSection = document.getElementById('vac-details-section');
    const vacType = document.getElementById('vac-type');
    let currentVacEmp = null;
    let currentVacCalc = {};

    vacSearch.addEventListener('input', (e) => {
        const query = e.target.value.toLowerCase();
        let emp = state.employees.find(emp => emp.idNumber === query && emp.active !== false);

        if (!emp) {
            emp = state.employees.find(emp =>
                emp.active !== false &&
                (emp.firstName.toLowerCase().includes(query) ||
                    emp.lastName.toLowerCase().includes(query) ||
                    `${emp.firstName} ${emp.lastName}`.toLowerCase().includes(query))
            );
        }

        if (!emp || query.length === 0) {
            detailsSection.style.display = 'none';
            currentVacEmp = null;
            return;
        }

        currentVacEmp = emp;

        // Cálculos Pre-rellenados
        let hireDate = new Date(emp.hireDate);
        hireDate.setHours(0, 0, 0, 0);
        let yearsWorked = currentYear - hireDate.getFullYear();
        if (yearsWorked < 1 && (today.getMonth() > hireDate.getMonth() || (today.getMonth() === hireDate.getMonth() && today.getDate() >= hireDate.getDate()))) {
            yearsWorked = 1; // Si cumplió el primer año ya
        }

        let days = 0;
        if (yearsWorked >= 1 && yearsWorked < 5) days = 14;
        else if (yearsWorked >= 5) days = 18;
        // Si no ha cumplido el año, no deberia tener pero por defecto 0.

        const salary = parseFloat(emp.salary) || 0;
        const spd = salary / 23.83;
        const totalPay = spd * days;

        const salaryInput = document.getElementById('vac-salary');
        salaryInput.value = salary;
        
        // Si es empleado móvil, dejar editar el salario
        if (emp.type === 'mobile') {
            salaryInput.readOnly = false;
            salaryInput.style.backgroundColor = 'var(--bg-color)';
            salaryInput.style.border = '1px solid var(--accent-color)';
        } else {
            salaryInput.readOnly = true;
            salaryInput.style.backgroundColor = 'transparent';
            salaryInput.style.border = '1px solid var(--border-color)';
        }

        document.getElementById('vac-years').value = yearsWorked;
        document.getElementById('vac-days').value = days;
        document.getElementById('vac-amount').value = totalPay > 0 ? totalPay.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00';

        currentVacCalc = {
            yearsWorked, days, spd, totalPay, salary
        };

        detailsSection.style.display = 'block';
    });

    // Recalcular si el usuario cambia el salario manualmente (para móviles)
    document.getElementById('vac-salary').addEventListener('input', (e) => {
        if (!currentVacEmp) return;
        
        const newSalary = parseFloat(e.target.value) || 0;
        const days = parseInt(document.getElementById('vac-days').value) || 0;
        const spd = newSalary / 23.83;
        const totalPay = spd * days;

        document.getElementById('vac-amount').value = totalPay > 0 ? totalPay.toLocaleString('en-US', { minimumFractionDigits: 2 }) : '0.00';
        
        currentVacCalc.salary = newSalary;
        currentVacCalc.spd = spd;
        currentVacCalc.totalPay = totalPay;
    });

    vacType.addEventListener('change', (e) => {
        const type = e.target.value;
        const datesGroups = document.querySelectorAll('.vac-dates-group');
        datesGroups.forEach(g => {
            g.style.display = type === 'Tomada' ? 'block' : 'none';
        });
    });

    // Guardar
    document.getElementById('btn-save-vacation').addEventListener('click', () => {
        if (!currentVacEmp) return;

        const periodYear = parseInt(document.getElementById('vac-period').value);
        const type = document.getElementById('vac-type').value;
        const outDate = document.getElementById('vac-out-date').value;
        const returnDate = document.getElementById('vac-in-date').value;
        const applyTSS = document.getElementById('vac-apply-tss') ? document.getElementById('vac-apply-tss').checked : false;

        if (type === 'Tomada' && (!outDate || !returnDate)) {
            alert("Debe proveer fechas de salida y retorno para vacaciones tomadas.");
            return;
        }

        if (currentVacCalc.days === 0) {
            if (!confirm("Este empleado aparentemente no ha cumplido el primer año (0 días correspondientes). ¿Desea guardarlo de todas formas?")) return;
        }

        const newVac = {
            id: 'vac_' + Date.now().toString(36),
            employeeId: currentVacEmp.idNumber,
            employeeName: `${currentVacEmp.firstName} ${currentVacEmp.lastName}`,
            periodYear,
            type,
            days: currentVacCalc.days,
            spd: currentVacCalc.spd,
            totalPay: currentVacCalc.totalPay,
            outDate: type === 'Tomada' ? outDate : null,
            returnDate: type === 'Tomada' ? returnDate : null,
            returned: type === 'Tomada' ? false : true, // Pagada es True por defecto
            applyTSS: applyTSS,
            createdAt: new Date().toISOString()
        };

        state.vacations.push(newVac);
        saveState();
        alert("Vacación Registrada Exitosamente.");
        renderSection('vacations'); // Refresh
    });
};

window.markVacationReturned = (vacId) => {
    if (confirm("¿Confirmar que este empleado ya ha retornado a la empresa?")) {
        const index = state.vacations.findIndex(v => v.id === vacId);
        if (index > -1) {
            state.vacations[index].returned = true;
            saveState();
            renderSection('vacations');
        }
    }
};

window.printBenefitsReport = () => {
    window.print();
};

window.printVacation = (vacId) => {
    const vac = state.vacations.find(v => v.id === vacId);
    if (!vac) return;

    const contentArea = document.getElementById('content-area');
    
    contentArea.innerHTML = `
        <div class="no-print" style="padding: 20px; display: flex; gap: 15px; background: var(--sidebar-bg); border-bottom: 1px solid var(--border-color);">
            <button class="btn btn-secondary" onclick="renderSection('vacations')">
                <i class="fas fa-arrow-left"></i> Volver
            </button>
            <button class="btn btn-primary" onclick="window.print()">
                <i class="fas fa-print"></i> Imprimir Comprobante
            </button>
            <div style="flex: 1; text-align: right; color: var(--text-secondary); align-self: center;">
                Vista Previa de Comprobante de Vacaciones
            </div>
        </div>
        <div class="pay-slips-container" style="display: flex; justify-content: center; padding: 20px;">
            <div class="pay-slip" style="width: 100%; max-width: 600px; padding: 30px; border: 1px solid #ddd; background: #fff; color: #000; font-family: sans-serif;">
                <div style="text-align: center; margin-bottom: 20px; border-bottom: 2px solid #333; padding-bottom: 10px;">
                    <h1 style="margin: 0; font-size: 24px; color: #000;">${state.settings.companyName || 'NóminaApp'}</h1>
                    <p style="margin: 5px 0 0; font-weight: bold; font-size: 16px; color: #000;">COMPROBANTE DE VACACIONES</p>
                </div>
                
                <table style="width: 100%; border-collapse: collapse; margin-bottom: 20px; color: #000;">
                    <tr>
                        <td style="padding: 5px 0;"><strong>Empleado:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.employeeName.toUpperCase()}</td>
                    </tr>
                    <tr>
                        <td style="padding: 5px 0;"><strong>Cédula / Documento:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.employeeId}</td>
                    </tr>
                    <tr>
                        <td style="padding: 5px 0;"><strong>Periodo (Año):</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.periodYear}</td>
                    </tr>
                    <tr>
                        <td style="padding: 5px 0;"><strong>Fecha de Pago:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${new Date(vac.createdAt || Date.now()).toLocaleDateString()}</td>
                    </tr>
                    <tr>
                        <td style="padding: 5px 0;"><strong>Modalidad:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.type === 'Tomada' ? 'Descanso Físico (Tomada)' : 'Pagada'}</td>
                    </tr>
                    ${vac.type === 'Tomada' ? `
                    <tr>
                        <td style="padding: 5px 0;"><strong>Fecha de Salida:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.outDate || 'N/A'}</td>
                    </tr>
                    <tr>
                        <td style="padding: 5px 0;"><strong>Fecha de Reingreso:</strong></td>
                        <td style="padding: 5px 0; text-align: right;">${vac.returnDate || 'N/A'}</td>
                    </tr>
                    ` : ''}
                </table>

                <div style="border-top: 1px dashed #ccc; padding-top: 15px; margin-bottom: 20px;">
                    <h3 style="margin: 0 0 10px 0; font-size: 16px; text-transform: uppercase; color: #000;">Cálculo Identificado</h3>
                    <table style="width: 100%; border-collapse: collapse; color: #000;">
                        <tr>
                            <td style="padding: 3px 0;">Días Correspondientes:</td>
                            <td style="padding: 3px 0; text-align: right;">${vac.days || 0} días</td>
                        </tr>
                        <tr>
                            <td style="padding: 3px 0;">Salario Promedio Diario (SPD):</td>
                            <td style="padding: 3px 0; text-align: right;">RD$ ${(vac.spd || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        <tr>
                            <td style="padding: 10px 0; font-weight: bold; font-size: 16px;">Monto Bruto:</td>
                            <td style="padding: 10px 0; text-align: right; font-weight: bold; font-size: 16px;">RD$ ${(vac.totalPay || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        ${vac.applyTSS ? `
                        <tr>
                            <td style="padding: 3px 0; color: #d32f2f;">Retención TSS:</td>
                            <td style="padding: 3px 0; text-align: right; color: #d32f2f;">- RD$ ${((vac.totalPay || 0) * (state.settings.tss_rate || 0)).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        <tr>
                            <td style="padding: 10px 0; font-weight: bold; font-size: 18px;">Monto Neto a Recibir:</td>
                            <td style="padding: 10px 0; text-align: right; font-weight: bold; font-size: 18px;">RD$ ${((vac.totalPay || 0) * (1 - (state.settings.tss_rate || 0))).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        ` : `
                        <tr>
                            <td style="padding: 10px 0; font-weight: bold; font-size: 18px;">Monto a Cobrar:</td>
                            <td style="padding: 10px 0; text-align: right; font-weight: bold; font-size: 18px;">RD$ ${(vac.totalPay || 0).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                        `}
                    </table>
                </div>

                <div style="margin-top: 60px; display: flex; justify-content: space-between;">
                    <div style="text-align: center; width: 45%;">
                        <div style="border-bottom: 1px solid #000; height: 30px;"></div>
                        <p style="margin-top: 5px; font-size: 12px; color: #000;">Firma de Empleado</p>
                    </div>
                    <div style="text-align: center; width: 45%;">
                        <div style="border-bottom: 1px solid #000; height: 30px;"></div>
                        <p style="margin-top: 5px; font-size: 12px; color: #000;">Firma del Empleador / RRHH</p>
                    </div>
                </div>
            </div>
        </div>
    `;
};

// --- Module: Individual Pay Slips (Volantes de Pago) ---
const renderPaySlips = (historyIndex = null, activePayrollId = null, optionalDeptFilter = null) => {
    const isHistorical = historyIndex !== null;
    let run = null;
    if (isHistorical) {
        run = state.payrollHistory[historyIndex];
    } else if (activePayrollId) {
        run = (state.activePayrolls || []).find(p => p.id == activePayrollId);
    }

    if (!run) {
        alert("No se encontró la nómina seleccionada.");
        return;
    }

    const contentArea = document.getElementById('content-area');
    contentArea.innerHTML = '<div class="loading-spinner"><div class="spinner"></div></div>';

    setTimeout(() => {
        let html = `
            <div class="no-print" style="padding: 20px; display: flex; gap: 15px; background: var(--sidebar-bg); border-bottom: 1px solid var(--border-color);">
                <button class="btn btn-secondary" onclick="${isHistorical ? `window.viewHistoricalPayroll(${historyIndex})` : 'renderSection(\'reports\')'}">
                    <i class="fas fa-arrow-left"></i> Volver
                </button>
                <button class="btn btn-primary" onclick="window.print()">
                    <i class="fas fa-print"></i> Imprimir Todo
                </button>
                <div style="flex: 1; text-align: right; color: var(--text-secondary); align-self: center;">
                    Vista Previa de Volantes de Pago - <strong>${run.name || run.payrollName}</strong>
                    ${optionalDeptFilter ? ` <br><span style="font-size: 0.8rem;">Filtrado por: ${optionalDeptFilter.join(', ')}</span>` : ''}
                </div>
            </div>
            <div class="pay-slips-container">
        `;

        let results = isHistorical ? run.results : [];

        if (!isHistorical) {
            // If active, we need to calculate results for all visible employees
            const employees = window.getVisibleEmployees(run?.periodType).filter(e => e.active !== false);
            results = employees.map(emp => {
                const res = calculateEmployeePayrollData(emp, run);
                return {
                    ...res,
                    fullName: `${emp.firstName} ${emp.lastName}`,
                    idNumber: emp.idNumber,
                    type: emp.type,
                    dept: emp.department
                };
            }).filter(r => r.net > 0.005);
        }

        // Apply department filter if provided
        if (optionalDeptFilter && Array.isArray(optionalDeptFilter)) {
            const normalizedFilter = optionalDeptFilter.map(d => d.trim().toLowerCase());
            results = results.filter(r => {
                const rDept = (r.dept || 'Sin Departamento').trim().toLowerCase();
                return normalizedFilter.includes(rDept);
            });
        }

        results.forEach(res => {
            const resFixed = res.fixedDisc !== undefined ? (res.fixedDisc || 0) : Math.max(0, +((res.brute || 0) - (res.tss || 0) - (res.isr || 0) - (res.disc || 0) - (res.net || 0)).toFixed(2));
            const dateHeaders = isHistorical ? { min: run.periodStart, max: run.periodEnd } : getPayrollBounds(activePayrollId);
            const periodLabel = isHistorical ? run.periodStart.substring(0, 7) : dateHeaders.min.substring(0, 7);
            const [year, month] = periodLabel.split('-');
            const monthNames = ["ENERO", "FEBRERO", "MARZO", "ABRIL", "MAYO", "JUNIO", "JULIO", "AGOSTO", "SEPTIEMBRE", "OCTUBRE", "NOVIEMBRE", "DICIEMBRE"];
            const formattedMonth = monthNames[parseInt(month) - 1];

            html += `
                <div class="pay-slip">
                    <div class="pay-slip-header">
                        <div class="pay-slip-company">
                            <h1>${state.settings.companyName || 'NóminaApp'}</h1>
                            <p>COMPROBANTE DE NÓMINA</p>
                        </div>
                        <div class="pay-slip-title">
                            <h2>Bolante de Pago</h2>
                            <p>PERÍODO: ${formattedMonth} ${year}</p>
                            <p>TIPO: ${res.type === 'fixed' ? 'FIJO' : 'MÓVIL'}</p>
                        </div>
                    </div>

                    <div class="pay-slip-employee-info">
                        <div class="info-item">
                            <label>Empleado</label>
                            <span>${res.fullName.toUpperCase()}</span>
                        </div>
                        <div class="info-item">
                            <label>Cédula</label>
                            <span>${res.idNumber || 'N/A'}</span>
                        </div>
                        <div class="info-item">
                            <label>Departamento</label>
                            <span>${(res.dept || 'GENERAL').toUpperCase()}</span>
                        </div>
                        ${res.type === 'mobile' ? `
                        <div class="info-item">
                            <label>Días Pagados</label>
                            <span>${res.daysPaid || 0}</span>
                        </div>` : ''}
                    </div>

                    <div class="pay-slip-grid">
                        <div class="grid-section">
                            <h3>Ingresos</h3>
                            <table class="grid-table">
                                <tr>
                                    <td>Sueldo Base</td>
                                    <td>$${res.base.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                </tr>
                                ${res.incentives > 0 || res.inc > 0 ? `<tr><td>Incentivos</td><td>$${(res.incentives || res.inc || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${res.overtime > 0 || res.ot > 0 ? `<tr><td>Horas Extras</td><td>$${(res.overtime || res.ot || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${res.vacations > 0 ? `<tr><td>Vacaciones</td><td>$${res.vacations.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${res.christmas > 0 || res.chr > 0 ? `<tr><td>Navidad</td><td>$${(res.christmas || res.chr || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                            </table>
                        </div>
                        <div class="grid-section">
                            <h3>Deducciones</h3>
                            <table class="grid-table">
                                ${res.tss > 0 ? `<tr><td>Ret. TSS</td><td>$${res.tss.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${res.isr > 0 ? `<tr><td>Ret. ISR</td><td>$${res.isr.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${(res.disc > 0 || res.discounts > 0) ? `<tr><td>Descuentos (Préstamos)</td><td>$${(res.disc || res.discounts || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${resFixed > 0 ? `<tr><td>Descuento Fijo</td><td>$${resFixed.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td></tr>` : ''}
                                ${res.tss <= 0 && res.isr <= 0 && (res.disc || 0) <= 0 && resFixed <= 0 ? '<tr><td>Sin deducciones</td><td>$0.00</td></tr>' : ''}
                            </table>
                        </div>
                    </div>

                    <div class="pay-slip-total">
                        <div class="total-label">
                            <span>TOTAL A PAGAR</span>
                            <span>Neto recibido</span>
                        </div>
                        <div class="total-amount">
                            <span class="currency">DOP</span>
                            <span class="value">${res.net.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                        </div>
                    </div>

                    <div class="pay-slip-footer">
                        <div class="signature-line">FIRMA DEL EMPLEADO</div>
                        <div>${state.settings.companyName || 'NóminaApp'} · ${year}</div>
                    </div>
                </div>
            `;
        });

        html += '</div>';
        contentArea.innerHTML = html;
    }, 150);
};
window.renderPaySlips = renderPaySlips;


// --- Module: Cash Breakdown Report ---
const renderCashBreakdownReport = (container, historyIndex = null) => {
    let payroll = null;
    const isHistorical = historyIndex !== null;

    if (isHistorical) {
        payroll = state.payrollHistory[historyIndex];
    } else {
        const selectedPayrollId = window.currentReportPayrollId || (state.activePayrolls && state.activePayrolls[0] ? state.activePayrolls[0].id : null);
        payroll = (state.activePayrolls || []).find(p => String(p.id) === String(selectedPayrollId));
    }

    if (!payroll) {
        container.innerHTML = `
            <div class="no-print" style="padding: 20px;">
                <button class="btn btn-secondary" onclick="switchSection('reports')">
                    <i class="fas fa-arrow-left"></i> Volver a Reportes
                </button>
            </div>
            <div class="card mt-4">
                <p style="text-align: center; color: var(--text-secondary);">No se encontró la nómina para generar el desglose.</p>
            </div>
        `;
        return;
    }

    // Initialize Filters
    const allResults = isHistorical ? (payroll.results || []) : window.getVisibleEmployees(payroll?.periodType).filter(e => e.active !== false).map(emp => ({
        ...calculateEmployeePayrollData(emp, payroll),
        fullName: `${emp.firstName} ${emp.lastName}`,
        idNumber: emp.idNumber,
        dept: emp.department,
        op: emp.operation,
        paymentMethod: emp.paymentMethod || 'cash'
    }));

    const distinctDepts = [...new Set(allResults.map(r => r.dept || 'GENERAL'))].sort();
    const distinctOps = [...new Set(allResults.map(r => r.op || 'ADMIN'))].sort();

    if (!window.cashBreakdownFilter || window.cashBreakdownLastPayroll !== (isHistorical ? `hist_${historyIndex}` : `active_${payroll.id}`)) {
        window.cashBreakdownFilter = {
            depts: [...distinctDepts],
            ops: [...distinctOps]
        };
        window.cashBreakdownLastPayroll = isHistorical ? `hist_${historyIndex}` : `active_${payroll.id}`;
        window.cashBreakdownOpenDropdown = null;
    }

    const filter = window.cashBreakdownFilter;

    let results = allResults.filter(res => {
        // Payment Method Check
        let pMethod = res.paymentMethod;
        if (!pMethod) {
            const emp = state.employees.find(e => (e.idNumber && res.idNumber && e.idNumber === res.idNumber) || (`${e.firstName} ${e.lastName}`.trim().toLowerCase() === (res.fullName || '').trim().toLowerCase()));
            pMethod = emp ? (emp.paymentMethod || 'cash') : 'cash';
        }
        if (pMethod !== 'cash' || res.net <= 0.005) return false;

        // Dept and Op Check
        const rDept = res.dept || 'GENERAL';
        const rOp = res.op || 'ADMIN';
        return filter.depts.includes(rDept) && filter.ops.includes(rOp);
    });

    const denominations = [2000, 1000, 500, 200, 100, 50, 25, 10, 5, 1];
    const globalCount = {};
    denominations.forEach(d => globalCount[d] = 0);

    const breakdownData = results.map(r => {
        let remaining = Math.round(r.net * 100) / 100; // Round to nearest cent
        const individualBreakdown = {};
        denominations.forEach(d => {
            const count = Math.floor(remaining / d);
            individualBreakdown[d] = count;
            globalCount[d] += count;
            remaining = Math.round((remaining % d) * 100) / 100;
        });
        return { ...r, breakdown: individualBreakdown, netRounded: Math.round(r.net * 100) / 100 };
    });

    const totalCashNeeded = results.reduce((sum, r) => sum + (Math.round(r.net * 100) / 100), 0);

    const toggleFilter = (type, value) => {
        window.cashBreakdownOpenDropdown = type;
        const idx = window.cashBreakdownFilter[type].indexOf(value);
        if (idx === -1) window.cashBreakdownFilter[type].push(value);
        else window.cashBreakdownFilter[type].splice(idx, 1);
        renderCashBreakdownReport(container, historyIndex);
    };
    window.toggleCashBreakdownFilter = toggleFilter;

    const selectAllFilters = (type, select) => {
        window.cashBreakdownOpenDropdown = type;
        window.cashBreakdownFilter[type] = select ? (type === 'depts' ? [...distinctDepts] : [...distinctOps]) : [];
        renderCashBreakdownReport(container, historyIndex);
    };
    window.selectAllCashBreakdownFilters = selectAllFilters;

    let html = `
        <div class="no-print" style="padding: 20px; display: flex; gap: 15px; background: var(--sidebar-bg); border-bottom: 1px solid var(--border-color);">
            <button class="btn btn-secondary" onclick="window.cashBreakdownOpenDropdown = null; ${isHistorical ? `window.viewHistoricalPayroll(${historyIndex})` : "switchSection('reports')"}" >
                <i class="fas fa-arrow-left"></i> Volver
            </button>
            <button class="btn btn-primary" onclick="window.print()">
                <i class="fas fa-print"></i> Imprimir Reporte
            </button>
            <div style="flex: 1; text-align: right; color: var(--text-secondary); align-self: center; display: flex; gap: 10px; justify-content: flex-end; align-items: center;">
                <!-- Dept Filter -->
                <div class="multi-select-container no-print ${window.cashBreakdownOpenDropdown === 'depts' ? 'active' : ''}" style="text-align: left;">
                    <div class="multi-select-btn" onclick="window.cashBreakdownOpenDropdown = window.cashBreakdownOpenDropdown === 'depts' ? null : 'depts'; this.parentElement.classList.toggle('active')">
                        <i class="fas fa-building"></i> Dept: ${filter.depts.length === distinctDepts.length ? 'Todos' : (filter.depts.length === 0 ? 'Ninguno' : `${filter.depts.length}`)}
                    </div>
                    <div class="multi-select-content">
                        <div class="multi-select-actions">
                            <span onclick="window.selectAllCashBreakdownFilters('depts', true)">Todos</span>
                            <span onclick="window.selectAllCashBreakdownFilters('depts', false)">Ninguno</span>
                        </div>
                        ${distinctDepts.map(d => `
                            <div class="multi-select-item" onclick="window.toggleCashBreakdownFilter('depts', '${d}')">
                                <input type="checkbox" ${filter.depts.includes(d) ? 'checked' : ''} onclick="event.stopPropagation(); window.toggleCashBreakdownFilter('depts', '${d}')">
                                <span>${d}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <!-- Op Filter -->
                <div class="multi-select-container no-print ${window.cashBreakdownOpenDropdown === 'ops' ? 'active' : ''}" style="text-align: left;">
                    <div class="multi-select-btn" onclick="window.cashBreakdownOpenDropdown = window.cashBreakdownOpenDropdown === 'ops' ? null : 'ops'; this.parentElement.classList.toggle('active')">
                        <i class="fas fa-cogs"></i> Op: ${filter.ops.length === distinctOps.length ? 'Todas' : (filter.ops.length === 0 ? 'Ninguna' : `${filter.ops.length}`)}
                    </div>
                    <div class="multi-select-content">
                        <div class="multi-select-actions">
                            <span onclick="window.selectAllCashBreakdownFilters('ops', true)">Todas</span>
                            <span onclick="window.selectAllCashBreakdownFilters('ops', false)">Ninguna</span>
                        </div>
                        ${distinctOps.map(o => `
                            <div class="multi-select-item" onclick="window.toggleCashBreakdownFilter('ops', '${o}')">
                                <input type="checkbox" ${filter.ops.includes(o) ? 'checked' : ''} onclick="event.stopPropagation(); window.toggleCashBreakdownFilter('ops', '${o}')">
                                <span>${o}</span>
                            </div>
                        `).join('')}
                    </div>
                </div>

                <div style="margin-left: 10px;">
                    Reporte de Desglose de Efectivo - <strong>${payroll.payrollName || payroll.name || 'Nómina'}</strong>
                </div>
            </div>
        </div>
        <div class="print-area" style="padding: 20px;">
            <div class="card">
                <h1 style="text-align: center; margin-bottom: 10px;">${state.settings.companyName || 'NóminaApp'}</h1>
                <h2 style="text-align: center; color: var(--accent-color); margin-bottom: 20px;">Desglose de Efectivo (Denominaciones)</h2>
                
                <div style="display: flex; justify-content: space-between; align-items: flex-start; margin-bottom: 20px; width: 100%; flex-wrap: wrap; gap: 10px;" class="report-header-flex">
                    <div style="flex: 1; min-width: 300px;">
                        <p><strong>Nómina:</strong> ${payroll.payrollName || payroll.name || 'N/A'}</p>
                        <p><strong>Periodo:</strong> ${payroll.periodStart} al ${payroll.periodEnd}</p>
                        <p><strong>Cantidad de Empleados:</strong> ${results.length}</p>
                    </div>
                    <div style="text-align: right; min-width: 180px;">
                        <h3 style="margin-bottom: 2px; font-size: 0.95rem;">Total en Efectivo</h3>
                        <div style="font-size: 1.1rem; font-weight: bold; color: var(--success); white-space: nowrap;">
                            RD$ ${totalCashNeeded.toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </div>
                    </div>
                </div>

                <h3>Resumen de Billetes y Monedas</h3>
                <table class="data-table mt-2 summary-table" style="max-width: 300px; margin-left: 0;">
                    <thead>
                        <tr>
                            <th>Denominación</th>
                            <th style="text-align: center;">Cant.</th>
                            <th style="text-align: right;">Total</th>
                        </tr>
                    </thead>
                    <tbody>
                        ${denominations.map(d => `
                            <tr>
                                <td>RD$ ${d}</td>
                                <td style="text-align: center;">${globalCount[d]}</td>
                                <td style="text-align: right;">$${(d * globalCount[d]).toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                            </tr>
                        `).join('')}
                    </tbody>
                    <tfoot>
                        <tr style="font-weight: bold; border-top: 2px solid var(--border-color);">
                            <td colspan="2">TOTAL</td>
                            <td style="text-align: right;">$${totalCashNeeded.toLocaleString('en-US', { minimumFractionDigits: 2 })}</td>
                        </tr>
                    </tfoot>
                </table>

                <h3 class="mt-4">Detalle por Empleado</h3>
                <div class="breakdown-table-container">
                    <table class="data-table mt-2 breakdown-detail-table">
                        <thead>
                            <tr>
                                <th style="width: 18%;">Empleado</th>
                                <th style="width: 12%;">Neto</th>
                                ${denominations.map(d => `<th title="Billetes de ${d}" style="text-align: center; width: 7%;">${d}</th>`).join('')}
                            </tr>
                        </thead>
                        <tbody>
                            ${breakdownData.map(r => `
                                <tr>
                                    <td style="font-weight: 500; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;">${r.fullName}</td>
                                    <td style="font-weight: bold;">$${(Math.round(r.net * 100) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                                    ${denominations.map(d => `<td style="text-align: center;">${r.breakdown[d] || ''}</td>`).join('')}
                                </tr>
                            `).join('')}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    `;


    container.innerHTML = html;
};

window.renderCashBreakdownReport = renderCashBreakdownReport;

// --- Module: Excel Export ---
const exportPayrollToExcel = (historyIndex = null, activePayrollId = null) => {
    const isHistorical = historyIndex !== null;
    let run = null;
    if (isHistorical) {
        run = state.payrollHistory[historyIndex];
    } else if (activePayrollId) {
        run = (state.activePayrolls || []).find(p => p.id == activePayrollId);
    }

    if (!run) {
        alert("No se encontró la nómina para exportar.");
        return;
    }

    const results = isHistorical ? run.results : [];
    if (!isHistorical) {
        const employees = window.getVisibleEmployees(run?.periodType).filter(e => e.active !== false);
        employees.forEach(emp => {
            const res = calculateEmployeePayrollData(emp, run);
            if (res.net > 0.005) {
                results.push({
                    ...res,
                    fullName: `${emp.firstName} ${emp.lastName} `,
                    idNumber: emp.idNumber,
                    dept: emp.department
                });
            }
        });
    }

    if (results.length === 0) {
        alert("No hay datos para exportar.");
        return;
    }

    const data = results.map(r => {
        const rFixed = r.fixedDisc !== undefined ? (r.fixedDisc || 0) : Math.max(0, +((r.brute || 0) - (r.tss || 0) - (r.isr || 0) - (r.disc || 0) - (r.net || 0)).toFixed(2));
        const rLoan = r.disc || r.discounts || 0;
        return {
        "Empleado": r.fullName.toUpperCase(),
        "Cédula": r.idNumber || 'N/A',
        "Departamento": (r.dept || 'GENERAL').toUpperCase(),
        "Sueldo Base": r.base,
        "Incentivos": r.incentives || r.inc || 0,
        "Horas Extras": r.overtime || r.ot || 0,
        "Navidad": r.christmas || r.chr || 0,
        "Total Bruto": r.brute,
        "Ret. TSS": r.tss,
        "Ret. ISR": r.isr,
        "Descuentos Variados": rLoan,
        "Descuento Fijo": rFixed,
        "Total Descuentos": rLoan + rFixed,
        "Total Neto": r.net,
        "Aporte SFS": r.empSfs || 0,
        "Aporte AFP": r.empAfp || 0,
        "Aporte SRL": r.empSrl || 0,
        "Aporte INFOTEP": r.empInfotep || 0
    }; });

    const ws = XLSX.utils.json_to_sheet(data);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, "Nómina");

    // Setting column widths for better Excel presentation
    const wscols = [
        { wch: 30 }, // Empleado
        { wch: 15 }, // Cédula
        { wch: 20 }, // Dept
        { wch: 12 }, // Base
        { wch: 12 }, // Inc
        { wch: 12 }, // OT
        { wch: 12 }, // Chr
        { wch: 15 }, // Brute
        { wch: 12 }, // TSS
        { wch: 12 }, // ISR
        { wch: 12 }, // Disc
        { wch: 15 }  // Net
    ];
    ws['!cols'] = wscols;

    const fileName = `Nomina_${run.payrollName || run.name}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    XLSX.writeFile(wb, fileName);
};
window.exportPayrollToExcel = exportPayrollToExcel;

// --- Module: Payroll Comparison ---
window.comparisonNomina1 = window.comparisonNomina1 || null;
window.comparisonNomina2 = window.comparisonNomina2 || null;

const renderPayrollComparison = (container) => {
    let html = `
        <div class="header-action">
            <h1>Comparación de Nóminas</h1>
        </div>
        <div class="card mt-4 no-print" style="background: var(--glass-bg);">
            <div style="display: flex; gap: 20px; align-items: center; flex-wrap: wrap;">
                <div class="form-group" style="flex: 1; min-width: 250px;">
                    <label>Nómina 1 (Base)</label>
                    <select class="form-control" onchange="window.comparisonNomina1 = this.value; renderSection('payroll-comparison')">
                        <option value="">Seleccione una nómina...</option>
                        <optgroup label="Nóminas Activas">
                            ${(state.activePayrolls || []).map(p => `<option value="active_${p.id}" ${window.comparisonNomina1 === 'active_' + p.id ? 'selected' : ''}>[Activa] ${p.name} (${p.periodType})</option>`).join('')}
                        </optgroup>
                        ${(state.payrollHistory || []).length > 0 ? `
                        <optgroup label="Histórico">
                            ${(state.payrollHistory || []).slice().reverse().map((p, idx) => {
                                const realIdx = state.payrollHistory.length - 1 - idx;
                                return `<option value="history_${realIdx}" ${window.comparisonNomina1 === 'history_' + realIdx ? 'selected' : ''}>[Cerrada] ${p.payrollName || p.name} (${p.periodEnd || p.date})</option>`
                            }).join('')}
                        </optgroup>
                        ` : ''}
                    </select>
                </div>
                <div class="form-group" style="flex: 1; min-width: 250px;">
                    <label>Nómina 2 (A Comparar)</label>
                    <select class="form-control" onchange="window.comparisonNomina2 = this.value; renderSection('payroll-comparison')">
                        <option value="">Seleccione una nómina...</option>
                        <optgroup label="Nóminas Activas">
                            ${(state.activePayrolls || []).map(p => `<option value="active_${p.id}" ${window.comparisonNomina2 === 'active_' + p.id ? 'selected' : ''}>[Activa] ${p.name} (${p.periodType})</option>`).join('')}
                        </optgroup>
                        ${(state.payrollHistory || []).length > 0 ? `
                        <optgroup label="Histórico">
                            ${(state.payrollHistory || []).slice().reverse().map((p, idx) => {
                                const realIdx = state.payrollHistory.length - 1 - idx;
                                return `<option value="history_${realIdx}" ${window.comparisonNomina2 === 'history_' + realIdx ? 'selected' : ''}>[Cerrada] ${p.payrollName || p.name} (${p.periodEnd || p.date})</option>`
                            }).join('')}
                        </optgroup>
                        ` : ''}
                    </select>
                </div>
                <div style="display: flex; align-items: flex-end; padding-bottom: 5px;">
                    <button class="btn btn-primary" onclick="window.print()" style="height: 42px;">
                        <i class="fas fa-print"></i> Imprimir Reporte
                    </button>
                </div>
            </div>
        </div>
    `;

    if (!window.comparisonNomina1 || !window.comparisonNomina2) {
        html += `<div class="card mt-4 text-center"><p class="text-gray">Seleccione dos nóminas para comparar.</p></div>`;
        container.innerHTML = html;
        return;
    }

    // Process selection
    const getPayrollData = (val) => {
        let name = '';
        let results = [];
        if (val.startsWith('active_')) {
            const id = val.replace('active_', '');
            const p = state.activePayrolls.find(x => String(x.id) === id);
            if (p) {
                name = `[Activa] ${p.name}`;
                results = window.getVisibleEmployees(p?.periodType).filter(e => e && e.active !== false).map(emp => {
                    const res = calculateEmployeePayrollData(emp, p);
                    return {
                        idNumber: emp.idNumber,
                        fullName: window.normalizeName(`${emp.firstName} ${emp.lastName}`),
                        dept: emp.department,
                        net: res.net || 0,
                        brute: res.brute || 0
                    };
                });
            }
        } else if (val.startsWith('history_')) {
            const idx = parseInt(val.replace('history_', ''));
            const p = state.payrollHistory[idx];
            if (p) {
                name = `[Cerrada] ${p.payrollName || p.name}`;
                results = (p.results || []).map(r => ({
                    idNumber: r.idNumber,
                    fullName: window.normalizeName(r.fullName),
                    dept: r.dept,
                    net: r.net || 0,
                    brute: r.brute || 0
                }));
            }
        }
        return { name, results };
    };

    const data1 = getPayrollData(window.comparisonNomina1);
    const data2 = getPayrollData(window.comparisonNomina2);

    if (!data1.name || !data2.name) {
         html += `<div class="card mt-4 text-center"><p class="text-gray">Error cargando una de las nóminas.</p></div>`;
         container.innerHTML = html;
         return;
    }

    // Group data by Department
    const deptTotals1 = {};
    const deptTotals2 = {};

    data1.results.forEach(r => {
        const d = r.dept && r.dept !== '-' ? r.dept : 'Sin Departamento';
        deptTotals1[d] = (deptTotals1[d] || 0) + (r.brute || 0);
    });

    data2.results.forEach(r => {
        const d = r.dept && r.dept !== '-' ? r.dept : 'Sin Departamento';
        deptTotals2[d] = (deptTotals2[d] || 0) + (r.brute || 0);
    });

    const allDepts = new Set([...Object.keys(deptTotals1), ...Object.keys(deptTotals2)]);

    const rows = [];
    let totalN1 = 0;
    let totalN2 = 0;

    allDepts.forEach(dept => {
        const val1 = deptTotals1[dept] || 0;
        const val2 = deptTotals2[dept] || 0;
        const diff = val2 - val1;
        const variation = val1 === 0 ? (val2 > 0 ? 100 : 0) : (diff / val1) * 100;

        totalN1 += val1;
        totalN2 += val2;

        if (val1 > 0 || val2 > 0) {
            rows.push({
                dept,
                val1,
                val2,
                diff,
                variation
            });
        }
    });

    rows.sort((a, b) => a.dept.localeCompare(b.dept));

    const totalDiff = totalN2 - totalN1;
    const totalVariation = totalN1 === 0 ? (totalN2 > 0 ? 100 : 0) : (totalDiff / totalN1) * 100;

    html += `
        <div class="card mt-4 print-area">
            <h2 style="text-align: center; margin-bottom: 20px;">Reporte Comparativo: ${data1.name} vs ${data2.name}</h2>
            
            <div class="stats-row mb-4">
                <div class="stat-card">
                    <span class="stat-label">Total ${data1.name}</span>
                    <span class="stat-value">$${totalN1.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                <div class="stat-card">
                    <span class="stat-label">Total ${data2.name}</span>
                    <span class="stat-value">$${totalN2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span>
                </div>
                <div class="stat-card" style="border-left: 4px solid ${totalDiff > 0 ? 'var(--danger)' : (totalDiff < 0 ? 'var(--success)' : 'var(--gray)')}">
                    <span class="stat-label">Variación General</span>
                    <span class="stat-value" style="color: ${totalDiff > 0 ? 'var(--danger)' : (totalDiff < 0 ? 'var(--success)' : 'inherit')}">
                        ${totalDiff > 0 ? '+' : ''}$${totalDiff.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} 
                        <small style="font-size: 0.9rem">(${totalVariation > 0 ? '+' : ''}${totalVariation.toFixed(2)}%)</small>
                    </span>
                </div>
            </div>

            <table class="data-table">
                <thead>
                    <tr>
                        <th>Departamento</th>
                        <th class="text-right">Bruto ${data1.name}</th>
                        <th class="text-right">Bruto ${data2.name}</th>
                        <th class="text-right">Diferencia ($)</th>
                        <th class="text-right">Variación (%)</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(r => `
                        <tr>
                            <td style="font-weight: bold">${r.dept}</td>
                            <td class="text-right">$${r.val1.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="text-right">$${r.val2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                            <td class="text-right" style="color: ${r.diff > 0 ? 'var(--danger)' : (r.diff < 0 ? 'var(--success)' : 'inherit')}; font-weight: bold;">
                                ${r.diff > 0 ? '+' : ''}$${r.diff.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                            </td>
                            <td class="text-right" style="color: ${r.variation > 0 ? 'var(--danger)' : (r.variation < 0 ? 'var(--success)' : 'inherit')}; font-weight: bold;">
                                ${r.variation > 0 ? '+' : ''}${r.variation.toFixed(2)}%
                            </td>
                        </tr>
                    `).join('')}
                </tbody>
                <tfoot style="display: table-row-group; font-weight: bold; border-top: 2px solid #333;">
                    <tr>
                        <td class="text-right">TOTALES:</td>
                        <td class="text-right">$${totalN1.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td class="text-right">$${totalN2.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
                        <td class="text-right" style="color: ${totalDiff > 0 ? 'var(--danger)' : (totalDiff < 0 ? 'var(--success)' : 'inherit')}">
                            ${totalDiff > 0 ? '+' : ''}$${totalDiff.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </td>
                        <td class="text-right" style="color: ${totalVariation > 0 ? 'var(--danger)' : (totalVariation < 0 ? 'var(--success)' : 'inherit')}">
                            ${totalVariation > 0 ? '+' : ''}${totalVariation.toFixed(2)}%
                        </td>
                    </tr>
                </tfoot>
            </table>
        </div>
    `;
    container.innerHTML = html;
};
window.renderPayrollComparison = renderPayrollComparison;

window.renderDailyLogsTable = () => {
    const tbody = document.getElementById('daily-logs-tbody');
    if (!tbody) return;
    const activePayroll = state.activePayrolls.find(p => p.id == window.selectedDailyPayrollId) || state.activePayrolls[0];
    if (!activePayroll) return;

    tbody.innerHTML = (activePayroll.dailyLogs || []).map((log, index) => {
        const isAnnulled = log.status === 'anulado';
        return `
        <tr style="${isAnnulled ? 'text-decoration: line-through; color: #888; opacity: 0.7; background-color: rgba(0,0,0,0.05);' : ''}">
            <td>LOG-${log.logNumber || (index + 1)}</td>
            <td>${log.date}</td>
            <td>${log.employee} ${isAnnulled ? '<strong>(ANULADO)</strong>' : ''}</td>
            <td style="font-weight: 500; font-family: monospace;">${log.empReg || '<span class="text-gray">N/A</span>'}</td>
            <td>${log.op}</td>
            <td>$${(isAnnulled ? 0 : parseFloat(log.amount)).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</td>
            <td>${log.applyTSS === 'si' ? '<span class="status-badge fixed">Sí</span>' : '<span class="status-badge mobile">No</span>'}</td>
            <td><small>${log.createdBy || 'Sistema'}</small></td>
            <td>
                ${!isAnnulled ? `
                <button class="btn-icon edit" onclick="editDailyLog(${index})" title="Editar">
                    <i class="fas fa-edit"></i>
                </button>
                <button class="btn-icon delete admin-only" onclick="annulDailyLog(${index})" title="Anular">
                    <i class="fas fa-ban"></i>
                </button>
                ` : '<span class="text-gray" style="font-size: 0.8rem;">Anulado</span>'}
            </td>
        </tr>
    `}).join('') + ((!activePayroll.dailyLogs || activePayroll.dailyLogs.length === 0) ? '<tr><td colspan="8" style="text-align:center">No hay registros diarios</td></tr>' : '');
};

// --- Initialization ---
document.addEventListener('DOMContentLoaded', () => {
    initRouter();
    document.getElementById('current-date').innerText = new Date().toLocaleDateString();

    // Global Search listener
    const globalSearch = document.getElementById('global-search');
    if (globalSearch) {
        globalSearch.addEventListener('input', (e) => {
            state.globalSearchQuery = e.target.value;
            // Re-render current section if it depends on getVisibleEmployees
            if (['employees', 'isr', 'dashboard', 'daily-registration', 'reports', 'payroll-entry'].includes(state.currentSection)) {
                renderSection(state.currentSection);
            }
        });
    }

    // Mobile menu logic
    const mobileMenuBtn = document.getElementById('mobile-menu-btn');
    const sidebar = document.getElementById('sidebar');
    const sidebarOverlay = document.getElementById('sidebar-overlay');

    const toggleSidebar = () => {
        if (sidebar && sidebarOverlay) {
            sidebar.classList.toggle('open');
            sidebarOverlay.classList.toggle('active');
        }
    };

    const closeSidebar = () => {
        if (sidebar && sidebarOverlay) {
            sidebar.classList.remove('open');
            sidebarOverlay.classList.remove('active');
        }
    };

    if (mobileMenuBtn) {
        mobileMenuBtn.addEventListener('click', toggleSidebar);
    }
    if (sidebarOverlay) {
        sidebarOverlay.addEventListener('click', closeSidebar);
    }

    // Attach closeSidebar to navItems so it closes when an item is clicked on mobile
    const navItemsList = document.querySelectorAll('.nav-item');
    navItemsList.forEach(item => {
        item.addEventListener('click', closeSidebar);
    });

    switchSection('dashboard');
});

// --- PWA Installation Logic ---
let deferredPrompt;
const installBtn = document.getElementById('install-pwa-btn');

window.addEventListener('beforeinstallprompt', (e) => {
    // Prevent the mini-infobar from appearing on mobile
    e.preventDefault();
    // Stash the event so it can be triggered later.
    deferredPrompt = e;
    // Update UI notify the user they can install the PWA
    if (installBtn) {
        installBtn.style.display = 'block';
    }
});

if (installBtn) {
    installBtn.addEventListener('click', async () => {
        if (!deferredPrompt) return;
        // Show the install prompt
        deferredPrompt.prompt();
        // Wait for the user to respond to the prompt
        const { outcome } = await deferredPrompt.userChoice;
        console.log(`User response to the install prompt: ${outcome} `);
        // We've used the prompt, and can't use it again, throw it away
        deferredPrompt = null;
        // Hide the install button
        installBtn.style.display = 'none';
    });
}

window.addEventListener('appinstalled', (event) => {
    console.log('ðŸ‘', 'appinstalled', event);
    // Clear the deferredPrompt so it can be garbage collected
    deferredPrompt = null;
    if (installBtn) installBtn.style.display = 'none';
});



