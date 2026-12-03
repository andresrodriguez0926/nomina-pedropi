// firebase-backend.js
// This file coordinates the transition from localStorage to Firebase Cloud Backend

// 1. Firebase Configuration (User must replace these with their own keys)
const firebaseConfig = {
    apiKey: "AIzaSyCH4VYJZ0gb8mdSAbxgA_1OdBfpRf4HmAM",
    authDomain: "nomina-pedropi.firebaseapp.com",
    projectId: "nomina-pedropi",
    storageBucket: "nomina-pedropi.firebasestorage.app",
    messagingSenderId: "153274946528",
    appId: "1:153274946528:web:29f9df992ad6eb30de9185"
};

// Initialize Firebase
if (typeof firebase !== 'undefined') {
    firebase.initializeApp(firebaseConfig);
    const db = firebase.firestore();
    // 2. Add User Management Logic (No Firebase Auth)
    window.registerSecondaryUser = async (email, password, name, role, allowedModules = [], allowedDepartments = [], canCreateEmployees = false) => {
        try {
            // Generar un UID simple localmente
            const uid = 'usr_' + Date.now().toString(36) + Math.random().toString(36).substr(2);

            // Save the user data locally and in Firestore (incluyendo contraseña para validación interna)
            const newUser = {
                uid: uid,
                email: email,
                password: password, // Almacenamiento interno simple
                name: name,
                role: role,
                allowedModules: allowedModules,
                allowedDepartments: allowedDepartments || [],
                canCreateEmployees: canCreateEmployees,
                createdAt: new Date().toISOString()
            };

            await db.collection('users').doc(uid).set(newUser);

            // Actualizar estado global inmediatamente
            if (!window.globalState.users) window.globalState.users = [];
            window.globalState.users.push(newUser);

            alert(`Usuario ${name} creado exitosamente como ${role}.`);
        } catch (error) {
            console.error("Error creating user:", error);
            alert("Error al crear usuario: " + error.message);
        }
    };

    window.updateUserAccess = async (uid, updatedData) => {
        try {
            await db.collection('users').doc(uid).update(updatedData);

            // Update local state instantly so UI reflects the change without waiting for snapshot
            if (window.globalState.users) {
                const index = window.globalState.users.findIndex(u => u.uid === uid);
                if (index !== -1) {
                    window.globalState.users[index] = { ...window.globalState.users[index], ...updatedData };
                }
            }
            alert("Usuario actualizado correctamente.");
        } catch (error) {
            console.error("Error updating user:", error);
            alert("Error al editar usuario: " + error.message);
        }
    };

    window.removeUserAccess = async (uid) => {
        try {
            await db.collection('users').doc(uid).update({ role: 'disabled' });
            alert("Acceso revocado. El usuario ya no podrá realizar acciones.");
        } catch (error) {
            console.error("Error removing user:", error);
            alert("Error al revocar acceso.");
        }
    };

    // DOM Elements (Login overlay removed by user request)
    const mainApp = document.getElementById('main-app');

    // Handle Internal Login State
    const initApp = (user) => {
        document.getElementById('login-overlay').style.display = 'none';
        document.getElementById('main-app').style.display = 'flex';

        window.globalState.currentUser = user;
        sessionStorage.setItem('activeSession', JSON.stringify(user));

        // Apply UI permissions based on Role and allowedModules
        const applyRolePermissions = (user) => {
            const role = user.role;
            const allowedModules = user.allowedModules || [];

            const sidebar = document.querySelector('.sidebar-nav ul');
            if (sidebar) {
                const elements = Array.from(sidebar.children);
                let currentHeader = null;
                let headerHasVisibleItems = false;

                elements.forEach(el => {
                    if (el.classList.contains('nav-header')) {
                        if (currentHeader) {
                            currentHeader.style.display = (role === 'admin' || headerHasVisibleItems) ? 'block' : 'none';
                        }
                        currentHeader = el;
                        headerHasVisibleItems = false;
                    } else if (el.classList.contains('nav-item')) {
                        const section = el.getAttribute('data-section');
                        if (!section) return; // Skip logout or items without section

                        let isVisible = false;
                        if (role === 'admin') {
                            isVisible = true;
                        } else {
                            if (section === 'users') {
                                isVisible = false;
                            } else if (allowedModules.length > 0) {
                                isVisible = allowedModules.includes(section);
                            } else {
                                isVisible = true;
                            }
                        }

                        el.style.display = isVisible ? 'block' : 'none';
                        if (isVisible) headerHasVisibleItems = true;
                    }
                });

                if (currentHeader) {
                    currentHeader.style.display = (role === 'admin' || headerHasVisibleItems) ? 'block' : 'none';
                }
            }

            // Hide reset button container for non-admins
            const wipeBtn = document.getElementById('temp-wipe-btn');
            if (wipeBtn) {
                wipeBtn.parentElement.style.display = (role === 'admin') ? 'block' : 'none';
            }

            document.body.classList.remove('role-admin', 'role-editor', 'role-viewer');
            document.body.classList.add(`role-${role}`);
        };
        applyRolePermissions(user);

        // Trigger remote state loading
        window.loadStateFromFirebase();
    };

    document.addEventListener('DOMContentLoaded', () => {
        const loginForm = document.getElementById('login-form');
        const loginError = document.getElementById('login-error');

        // Verificar sesión activa (Solo en esta pestaña/ventana)
        const savedSession = sessionStorage.getItem('activeSession');
        if (savedSession) {
            initApp(JSON.parse(savedSession));
        }

        if (loginForm) {
            loginForm.addEventListener('submit', async (e) => {
                e.preventDefault();
                const email = document.getElementById('login-email').value.trim();
                const password = document.getElementById('login-password').value;
                loginError.classList.add('hidden');

                // Validar Credenciales Internamente
                const safeEmail = email.toLowerCase();
                if (safeEmail === 'admin' && password === 'admin') {
                    // Superadmin por defecto
                    console.log("Acceso admin por defecto concedido");
                    initApp({ uid: 'local-admin-override', email: email, role: 'admin', name: 'Administrador Principal' });
                    return;
                }

                try {
                    // Validar contra Firebase Firestore usuarios (ignorando mayúsculas/minúsculas)
                    console.log("Intentando ingresar con el usuario:", safeEmail);
                    const usersRef = await db.collection('users').get();

                    let validUser = null;
                    let userFound = false;

                    usersRef.forEach(doc => {
                        const userData = doc.data();
                        const docEmail = userData.email || userData.username || ''; // Fallback for safety

                        if (docEmail.toLowerCase() === safeEmail) {
                            userFound = true;
                            if (userData.password === password && userData.role !== 'disabled') {
                                validUser = userData;
                            }
                        }
                    });

                    if (!userFound) {
                        console.warn("Usuario no encontrado en la base de datos.");
                        loginError.textContent = 'Usuario no encontrado';
                        loginError.classList.remove('hidden');
                        return;
                    }

                    if (validUser) {
                        console.log("Login exitoso. Iniciando App...");
                        initApp(validUser);
                    } else {
                        console.warn("Contraseña incorrecta o rol deshabilitado.");
                        loginError.textContent = 'Contraseña incorrecta o usuario inactivo';
                        loginError.classList.remove('hidden');
                    }
                } catch (err) {
                    console.error("Error validando el login contra Firebase:", err);
                    loginError.textContent = 'Error de conexión a la base de datos: ' + err.message;
                    loginError.classList.remove('hidden');
                }
            });
        }

        // Add logout button to the sidebar
        const sidebarNav = document.querySelector('.sidebar-nav ul');
        if (sidebarNav) {
            const logoutLi = document.createElement('li');
            logoutLi.className = 'nav-item';
            logoutLi.innerHTML = '<i class="fas fa-sign-out-alt"></i> <span>Cerrar Sesión</span>';
            logoutLi.style.marginTop = 'auto';
            logoutLi.style.color = '#ff6b6b';
            logoutLi.onclick = () => {
                sessionStorage.removeItem('activeSession');
                window.location.reload();
            };
            sidebarNav.appendChild(logoutLi);
        }
    });

    // Cloud Database Methods
    let isInitialLoad = true;
    window.isFirebaseStateLoaded = false;

    window.loadStateFromFirebase = () => {
        console.log("Listening for real-time changes from Firebase...");

        let syncRenderTimeout = null;
        const requestSyncRender = (section) => {
            if (window._isClosingPayroll) {
                console.log("[SYNC] Cierre de nómina en progreso. Re-renderizado diferido.");
                return;
            }
            if (syncRenderTimeout) clearTimeout(syncRenderTimeout);
            syncRenderTimeout = setTimeout(() => {
                if (window._isClosingPayroll) return;
                if (window.globalState && window.globalState.currentSection === section) {
                    window.renderSection(section);
                }
            }, 800); // 800ms debounce to let all rapid snapshots (cache + server + history) settle
        };

        const docRef = db.collection('payroll').doc('globalState');

        docRef.onSnapshot((doc) => {
            console.log("[FIREBASE SNAPSHOT RECEIVED]", doc.exists ? "Data exists" : "No data");
            if (doc.exists) {
                const data = doc.data();
                console.log("[FIREBASE SNAPSHOT DATA LENGTHS:", Object.keys(data).map(k => `${k}: ${data[k]?.length || typeof data[k]}`).join(', '));

                // --- INCOMING DELTA CALCULATION ---
                // Only overwrite local state if the cloud actually changed that specific module.
                // This prevents wiping out a user's local unsaved changes in one module
                // when a snapshot arrives because someone else modified a different module.
                const cloudChanges = {};
                Object.keys(data).forEach(key => {
                    const lastKnown = window._lastCloudState ? window._lastCloudState[key] : undefined;
                    if (JSON.stringify(lastKnown) !== JSON.stringify(data[key])) {
                        cloudChanges[key] = true;
                    }
                });

                Object.keys(data).forEach(key => {
                    // Do not overwrite users array from globalState doc, it comes from users collection
                    // ALSO: Ignore payrollHistory from globalState if we are using the new collection
                    if (key !== 'users' && key !== 'payrollHistory' && window.globalState.hasOwnProperty(key)) {

                        // ONLY apply if it's the first load OR if this specific module changed in the cloud
                        if (isInitialLoad || cloudChanges[key]) {
                            // Protect against null/undefined cloud fields overwriting valid local arrays
                            if (data[key] !== undefined && data[key] !== null) {
                                if (Array.isArray(window.globalState[key]) && Array.isArray(data[key])) {
                                    // Important: Protect rich local data from being wiped by an empty cloud state
                                    // ONLY if this is the very first time the user opens the app (no last known state).
                                    // If we HAVE a last known state, and cloud is empty, it means someone (or we) wiped the cloud.
                                    if (isInitialLoad && data[key].length === 0 && window.globalState[key].length > 0 && !window._lastCloudState) {
                                        console.warn(`[SYNC PROTECT] La base de datos en la nube para '${key}' está vacía. Restaurando desde la memoria local (${window.globalState[key].length} elementos)...`);

                                        if (!window._restorationAlertShown) {
                                            window._restorationAlertShown = true;
                                            alert("ℹ️ Sistema: Se han restaurado tus datos locales porque la base de datos en la nube estaba vacía.\n\nSi tu intención era borrar todo, por favor usa el botón 'Limpiar Sistema' en el Dashboard para una limpieza completa.");
                                        }

                                        // Trigger a save so the cloud gets our rich local data
                                        setTimeout(() => {
                                            console.log(`[SYNC PROTECT] Subiendo datos de '${key}' a la nube para evitar pérdida de información.`);
                                            window.saveStateToFirebase();
                                        }, 2000);
                                    } else if (isInitialLoad && data[key].length === 0 && window.globalState[key].length > 0 && window._lastCloudState) {
                                        // CLOUD WIPED DETECTED: Favor cloud (empty) over local
                                        console.log(`[SYNC] Initial load for '${key}': Cloud is empty (Wiped). Local data ignored to prevent resurrection.`);
                                        finalMerged = []; // Cloud is master
                                    } else {
                                        // Standard Sync: Smart Array Merge for Concurrency
                                        let finalMerged = [];

                                        if (isInitialLoad && data[key].length > 0) {
                                            // On initial load, cloud is absolute master if it has data.
                                            // This prevents stale local data from being treated as "new creations".
                                            console.log(`[SYNC] Initial load for '${key}': Cloud is master.`);
                                            finalMerged = [...data[key]];
                                        } else {
                                            // Background Sync or Cloud Empty: Perform Smart Merge
                                            const cloudIds = new Set(data[key].map(i => String(i.id || i.idNumber)).filter(id => id !== "undefined" && id !== "null"));
                                            const lastCloudIds = new Set((window._lastCloudState && window._lastCloudState[key] ? window._lastCloudState[key] : []).map(i => String(i.id || i.idNumber)).filter(id => id !== "undefined" && id !== "null"));

                                            const merged = [...data[key]];

                                            window.globalState[key].forEach(localItem => {
                                                const localId = String(localItem.id || localItem.idNumber);
                                                if (localId !== "undefined" && localId !== "null" && !cloudIds.has(localId)) {
                                                    // Missing from Cloud. But did we create it locally recently, or was it deleted remotely?
                                                    if (!lastCloudIds.has(localId)) {
                                                        // We created it locally! Preserve it.
                                                        merged.push(localItem);
                                                    }
                                                }
                                            });

                                            merged.forEach(item => {
                                                const itemIdStr = item && (item.id || item.idNumber) ? String(item.id || item.idNumber) : null;
                                                if (!itemIdStr) {
                                                    finalMerged.push(item);
                                                    return;
                                                }

                                                const local = window.globalState[key].find(l => String(l.id || l.idNumber) === itemIdStr);
                                                const lastCloud = (window._lastCloudState && window._lastCloudState[key]) ? window._lastCloudState[key].find(lc => String(lc.id || lc.idNumber) === itemIdStr) : null;

                                                if (!local && lastCloud) {
                                                    // It was in our last cloud sync, but it's gone from local. 
                                                    // This means WE deleted it. Do not restore it.
                                                    console.log(`[SYNC] Ignoring restoration of deleted item: ${itemIdStr} in ${key}`);
                                                } else if (local && lastCloud) {
                                                    // Both exist. Check for local modifications that aren't in cloud yet.
                                                    const localModified = JSON.stringify(local) !== JSON.stringify(lastCloud);
                                                    const remoteModified = JSON.stringify(item) !== JSON.stringify(lastCloud);

                                                    if (localModified && !remoteModified) {
                                                        // Only changed locally. Keep our version to prevent flickers.
                                                        finalMerged.push(local);
                                                    } else {
                                                        // Remote changed or both same. Cloud version (item) is master.
                                                        finalMerged.push(item);
                                                    }
                                                } else {
                                                    finalMerged.push(item);
                                                }
                                            });
                                        }

                                        // Special Deep Merge for activePayrolls to protect dailyLogs concurrency
                                        if (key === 'activePayrolls') {
                                            finalMerged.forEach(cloudPayroll => {
                                                const cloudPayrollIdStr = String(cloudPayroll.id);
                                                const localPayroll = (window.globalState.activePayrolls || []).find(p => String(p.id) === cloudPayrollIdStr);
                                                if (localPayroll) {
                                                    const localLogs = localPayroll.dailyLogs || [];
                                                    const cloudLogs = cloudPayroll.dailyLogs || [];
                                                    const lastCloudPayroll = (window._lastCloudState && window._lastCloudState.activePayrolls) ? window._lastCloudState.activePayrolls.find(p => String(p.id) === cloudPayrollIdStr) : null;
                                                    const lastCloudLogs = (lastCloudPayroll && lastCloudPayroll.dailyLogs) ? lastCloudPayroll.dailyLogs : [];
                                                    const lastCloudLogIds = new Set(lastCloudLogs.map(l => String(l.id)).filter(Boolean));

                                                    const mergedLogs = [...cloudLogs];
                                                    const cloudLogIds = new Set(cloudLogs.map(l => String(l.id)).filter(Boolean));

                                                    // 1. Preserve local logs not yet in cloud and respect local annulments
                                                    localLogs.forEach(localLog => {
                                                        const localLogIdStr = String(localLog.id);
                                                        if (localLog.id && !cloudLogIds.has(localLogIdStr)) {
                                                            mergedLogs.push(localLog);
                                                        } else if (localLog.id) {
                                                            // Si existe en ambos lados, respetamos la anulación si se hizo localmente
                                                            const cloudLog = mergedLogs.find(l => String(l.id) === localLogIdStr);
                                                            if (cloudLog && localLog.status === 'anulado' && cloudLog.status !== 'anulado') {
                                                                cloudLog.status = 'anulado';
                                                                cloudLog.amount = 0;
                                                                if (localLog.annulledAt) cloudLog.annulledAt = localLog.annulledAt;
                                                                if (localLog.annulledBy) cloudLog.annulledBy = localLog.annulledBy;
                                                            }
                                                        }
                                                    });

                                                    cloudPayroll.dailyLogs = mergedLogs;
                                                }
                                            });
                                        }

                                        window.globalState[key].length = 0;
                                        finalMerged.forEach(item => window.globalState[key].push(item));
                                    }
                                } else {
                                    window.globalState[key] = data[key];
                                    if (window.state && window.state !== window.globalState) {
                                        window.state[key] = data[key];
                                    }
                                }
                            }
                        } // Close: if (isInitialLoad || cloudChanges[key])
                    }
                });

                // --- NEW: History Collection Migration & Sync ---
                if (data.payrollHistory && data.payrollHistory.length > 0) {
                    console.log(`[MIGRATION] Found ${data.payrollHistory.length} items in globalState. Moving to history collection...`);
                    data.payrollHistory.forEach(async (run) => {
                        await window.savePayrollToHistory(run);
                    });
                    // After migrating, we should remove it from globalState to save space
                    db.collection('payroll').doc('globalState').update({
                        payrollHistory: firebase.firestore.FieldValue.delete()
                    });
                }

                window.isFirebaseStateLoaded = true;

                // Keep a baseline of what the cloud has, so we can calculate deltas
                window._lastCloudState = JSON.parse(JSON.stringify(data));

                // Immediately burn the fresh cloud data into the offline local storage cache
                if (typeof window.syncToLocalStorage === 'function') {
                    console.log("[SYNC] Burning cloud data into local offline storage");
                    window.syncToLocalStorage();
                }

                // If this is the initial login load, render the full dashboard
                if (isInitialLoad) {
                    window.renderSection(window.globalState.currentSection || 'dashboard');
                    isInitialLoad = false;
                } else {
                    // It's a background sync update.
                    // PROTECTION: Do not re-render if the user is currently typing in an input or select
                    const activeEl = document.activeElement;
                    const isUserTyping = activeEl && (activeEl.tagName === 'INPUT' || activeEl.tagName === 'SELECT' || activeEl.tagName === 'TEXTAREA');

                    if (isUserTyping) {
                        console.log("[SYNC] User is typing. Skipping destructive re-render to protect uncommitted data.");
                        return;
                    }

                    if (window.globalState.currentSection === 'daily-registration' || window.globalState.currentSection === 'dashboard') {
                        // Rerendering the whole section usually wipes inputs.
                        // For a quick fix that doesn't wipe active inputs, we can just let
                        // the user see the new data whenever they change sections, OR we safely re-render.
                        // Because `renderSection` is destructive, we will trigger a safe table re-render if it exists.
                        const tbody = document.getElementById('daily-logs-tbody');
                        if (tbody && window.globalState.currentSection === 'daily-registration') {
                            if (typeof window.renderDailyLogsTable === 'function') {
                                window.renderDailyLogsTable();
                            } else {
                                requestSyncRender('daily-registration');
                            }
                        } else {
                            requestSyncRender(window.globalState.currentSection);
                        }
                    } else if (window.globalState.currentSection !== 'reports') {
                        // Skip auto-refresh for 'reports' to keep them static while viewing
                        requestSyncRender(window.globalState.currentSection);
                    }
                }
            } else {
                console.log("No cloud data found. Starting fresh.");
                window.isFirebaseStateLoaded = true;
                if (isInitialLoad) {
                    window.renderSection('dashboard');
                    isInitialLoad = false;
                }
            }
        }, (error) => {
            console.error("Firebase Sync Error:", error);
        });

        // 2. Also listen for User Management changes
        db.collection('users').onSnapshot((snapshot) => {
            const upToDateUsers = [];
            snapshot.forEach(doc => {
                const ud = doc.data();
                if (ud.role !== 'disabled') {
                    upToDateUsers.push(ud);
                }
            });
            window.globalState.users = upToDateUsers;

            // If we are currently looking at the users page, trigger a re-render
            if (window.globalState.currentSection === 'users') {
                requestSyncRender('users');
            }
        });

        // 3. Listen for History Collection (New scalable way)
        db.collection('history').orderBy('closedAt', 'asc').onSnapshot((snapshot) => {
            console.log("[HISTORY SNAPSHOT] Syncing history from dedicated collection");
            const upToDateHistory = [];
            snapshot.forEach(doc => {
                upToDateHistory.push(doc.data());
            });
            window.globalState.payrollHistory = upToDateHistory;

            // If we are in specific sections that depend on history, re-render
            if (window.globalState.currentSection === 'closing' || window.globalState.currentSection === 'dashboard') {
                if (!isInitialLoad) {
                    requestSyncRender(window.globalState.currentSection);
                }
            }
        });
    };

    window.savePayrollToHistory = async (snapshot) => {
        try {
            // Use deterministic doc ID tied to sourcePayrollId when available to prevent duplicates
            const safeSourceId = snapshot.sourcePayrollId
                ? 'run_' + String(snapshot.sourcePayrollId).replace(/[^a-zA-Z0-9_-]/g, '')
                : null;
            const historyId = safeSourceId || (snapshot.id ? snapshot.id.toString() : Date.now().toString());
            console.log(`[FIREBASE] Saving payroll run ${historyId} to history collection`);
            await db.collection('history').doc(historyId).set(snapshot);
            return true;
        } catch (e) {
            console.error("Error saving to history collection:", e);
            return false;
        }
    };

    // Atomic payroll closing: saves history + removes activePayroll + updates loans & terminations in ONE transaction
    window.closePayrollAtomically = async ({ targetPayrollId, snapshot, loanUpdates = [], periodEndIso }) => {
        if (!window.isFirebaseStateLoaded) {
            throw new Error("El sistema aún está sincronizando datos con la nube. Intente nuevamente en unos segundos.");
        }

        const safeTargetId = String(targetPayrollId || '').replace(/[^a-zA-Z0-9_-]/g, '');
        if (!safeTargetId) {
            throw new Error("ID de nómina inválido para el cierre.");
        }

        // Guardrail: reject closing if any employee has a negative net balance
        const negativeResults = Array.isArray(snapshot?.results)
            ? snapshot.results.filter(r => (parseFloat(r.net) || 0) < -0.005)
            : [];
        if (negativeResults.length > 0) {
            const affected = negativeResults
                .map(r => `${(r.fullName || 'Empleado').trim()} (-$${Math.abs(parseFloat(r.net) || 0).toFixed(2)})`)
                .join(', ');
            throw new Error(`No se puede cerrar la nómina porque existen empleados con saldo negativo por descuento en nómina: ${affected}`);
        }

        const historyDocId = `run_${safeTargetId}`;
        const normText = (val) => String(val || '').trim().toLowerCase();

        // 1. Pre-scan live history in Firestore to calculate next sequential payrollNumber and catch any pre-existing duplicate
        const existingHistorySnap = await db.collection('history').get();
        let maxPayrollNumber = 0;
        let duplicateDoc = null;

        existingHistorySnap.forEach(doc => {
            const h = doc.data() || {};
            const num = parseInt(h.payrollNumber, 10);
            if (!isNaN(num) && num > maxPayrollNumber) {
                maxPayrollNumber = num;
            }

            const sameDocId = doc.id === historyDocId;
            const sameSourceId = h.sourcePayrollId && String(h.sourcePayrollId) === String(targetPayrollId);
            const samePeriodAndName =
                normText(h.payrollName || h.name) === normText(snapshot.payrollName) &&
                String(h.periodStart || '') === String(snapshot.periodStart || '') &&
                String(h.periodEnd || '') === String(snapshot.periodEnd || '') &&
                normText(h.periodType) === normText(snapshot.periodType);

            if (sameDocId || sameSourceId || samePeriodAndName) {
                duplicateDoc = { docId: doc.id, ...h };
            }
        });

        const finalSnapshot = {
            ...snapshot,
            sourcePayrollId: String(targetPayrollId),
            payrollNumber: maxPayrollNumber + 1
        };

        const globalStateRef = db.collection('payroll').doc('globalState');
        const historyDocRef = db.collection('history').doc(historyDocId);

        // 2. Execute atomic Firestore transaction across history + globalState
        const txResult = await db.runTransaction(async (transaction) => {
            const [gsDoc, histDoc] = await Promise.all([
                transaction.get(globalStateRef),
                transaction.get(historyDocRef)
            ]);

            const cloudData = gsDoc.exists ? (gsDoc.data() || {}) : {};
            const cloudActive = Array.isArray(cloudData.activePayrolls) ? cloudData.activePayrolls : [];
            const remainingActive = cloudActive.filter(p => String(p.id) !== String(targetPayrollId));
            const wasPresentInActive = remainingActive.length !== cloudActive.length;

            // If this payroll already exists in history, never duplicate it or re-deduct loans
            if (histDoc.exists || duplicateDoc) {
                const existingNum = histDoc.exists ? histDoc.data().payrollNumber : duplicateDoc.payrollNumber;
                if (wasPresentInActive) {
                    transaction.set(globalStateRef, { activePayrolls: remainingActive }, { merge: true });
                }
                return {
                    status: 'already_closed',
                    existingPayrollNumber: existingNum,
                    remainingActive
                };
            }

            // If the payroll was already removed from activePayrolls by another tab/user, abort cleanly
            if (!wasPresentInActive) {
                return {
                    status: 'already_removed',
                    remainingActive
                };
            }

            // Apply loan balance updates onto fresh cloudData.discounts
            const nextDiscounts = JSON.parse(JSON.stringify(cloudData.discounts || []));
            if (Array.isArray(loanUpdates) && loanUpdates.length > 0) {
                const normName = (n) => (typeof window.normalizeName === 'function')
                    ? window.normalizeName(n)
                    : String(n || '').toLowerCase().replace(/[^a-z0-9]/g, '').trim();

                loanUpdates.forEach(upd => {
                    let targetLoan = nextDiscounts.find(d => d.id && String(d.id) === String(upd.loanId));
                    if (!targetLoan && upd.fallbackName) {
                        targetLoan = nextDiscounts.find(d =>
                            !d.id &&
                            normName(d.employeeName) === normName(upd.fallbackName) &&
                            (parseFloat(d.remainingBalance) || 0) > 0
                        );
                        if (targetLoan) {
                            targetLoan.id = upd.loanId;
                        }
                    }
                    if (targetLoan) {
                        const currentBal = parseFloat(targetLoan.remainingBalance) || 0;
                        targetLoan.remainingBalance = Math.max(0, currentBal - (parseFloat(upd.amount) || 0)).toFixed(2);
                    }
                });
            }

            // Apply employee terminations onto fresh cloudData.employees
            const nextEmployees = JSON.parse(JSON.stringify(cloudData.employees || []));
            if (periodEndIso) {
                const periodEndObj = new Date(periodEndIso + 'T23:59:59');
                nextEmployees.forEach(emp => {
                    if (emp && emp.active !== false && emp.terminationDate) {
                        const termDate = new Date(emp.terminationDate + 'T00:00:00');
                        if (termDate <= periodEndObj) {
                            emp.active = false;
                        }
                    }
                });
            }

            // Write BOTH history and updated globalState atomically
            transaction.set(historyDocRef, finalSnapshot);
            transaction.set(globalStateRef, {
                activePayrolls: remainingActive,
                discounts: nextDiscounts,
                employees: nextEmployees
            }, { merge: true });

            return {
                status: 'closed',
                snapshot: finalSnapshot,
                remainingActive,
                nextDiscounts,
                nextEmployees
            };
        });

        // 3. Synchronize local memory and cloud baseline immediately after commit
        if (window.globalState) {
            window.globalState.activePayrolls = txResult.remainingActive;
            if (!window._lastCloudState) window._lastCloudState = {};
            window._lastCloudState.activePayrolls = JSON.parse(JSON.stringify(txResult.remainingActive));

            if (txResult.status === 'closed') {
                window.globalState.discounts = txResult.nextDiscounts;
                window.globalState.employees = txResult.nextEmployees;
                window._lastCloudState.discounts = JSON.parse(JSON.stringify(txResult.nextDiscounts));
                window._lastCloudState.employees = JSON.parse(JSON.stringify(txResult.nextEmployees));

                const alreadyInLocalHistory = (window.globalState.payrollHistory || []).some(h =>
                    (h.sourcePayrollId && String(h.sourcePayrollId) === String(targetPayrollId)) ||
                    String(h.id) === String(txResult.snapshot.id)
                );
                if (!alreadyInLocalHistory) {
                    window.globalState.payrollHistory = [...(window.globalState.payrollHistory || []), txResult.snapshot];
                }
            }
        }

        if (typeof window.syncToLocalStorage === 'function') {
            window.syncToLocalStorage();
        }

        return txResult;
    };

    // TEMPORARY: Function to clear all history
    window.clearPayrollHistory = async () => {
        try {
            const snapshot = await db.collection('history').get();
            const batch = db.batch();
            snapshot.forEach(doc => {
                batch.delete(doc.ref);
            });
            await batch.commit();
            console.log("[CLEANUP] History collection cleared.");
            alert("El historial ha sido borrado exitosamente.");
            window.location.reload();
        } catch (e) {
            console.error("Error clearing history:", e);
        }
    };

    window.saveStateToFirebase = async () => {
        console.log(`[FIREBASE SAVE TRIGGERED]. isFirebaseStateLoaded: ${window.isFirebaseStateLoaded}, isInitialLoad: ${isInitialLoad}`);

        // Failsafe: Si Firebase no ha cargado los datos iniciales, NUNCA permitir guardar
        // porque sobrescribirá la base de datos de producción con el estado local vacío.
        if (!window.isFirebaseStateLoaded) {
            console.warn("[FIREBASE SAVE BLOCKED] Ignorando guardado: El estado de Firebase aún no ha cargado completamente para este usuario.");
            return;
        }

        console.log("[FIREBASE SAVE EXECUTING] Saving data to Firebase...");
        try {
            const stateToSave = { ...window.globalState };
            delete stateToSave.currentSection; // Do not sync UI state
            delete stateToSave.currentUser;    // Do not sync current session
            delete stateToSave.users;          // Users are managed in their own collection
            delete stateToSave.payrollHistory; // History is managed in history collection

            // --- DELTA CALCULATION ---
            // Instead of sending the entire state and overwriting what other users
            // might be doing in other modules, we ONLY send the modules that changed locally.
            const updates = {};
            Object.keys(stateToSave).forEach(key => {
                const cloudVal = window._lastCloudState ? window._lastCloudState[key] : undefined;
                const localVal = stateToSave[key];
                // Compare local modification against what we last pulled/pushed from the cloud
                if (JSON.stringify(cloudVal) !== JSON.stringify(localVal)) {
                    updates[key] = localVal;
                }
            });

            if (Object.keys(updates).length > 0) {
                console.log("[FIREBASE SAVE] Updates detected for modules:", Object.keys(updates));
                
                const docRef = db.collection('payroll').doc('globalState');

                // Usar transacción para evitar sobrescribir datos de otros usuarios
                await db.runTransaction(async (transaction) => {
                    const doc = await transaction.get(docRef);
                    if (!doc.exists) {
                        transaction.set(docRef, updates);
                        return;
                    }
                    
                    const cloudData = doc.data();
                    const finalUpdates = { ...updates };

                    // Fusión Segura de activePayrolls (Evitar pérdida de registros diarios por concurrencia)
                    if (updates.activePayrolls && cloudData.activePayrolls) {
                        const mergedActivePayrolls = [];
                        
                        updates.activePayrolls.forEach(localPayroll => {
                            const cloudPayroll = cloudData.activePayrolls.find(p => String(p.id) === String(localPayroll.id));
                            if (!cloudPayroll) {
                                mergedActivePayrolls.push(localPayroll);
                            } else {
                                // Combinar logs diarios de la nube con los locales
                                const localLogs = localPayroll.dailyLogs || [];
                                const cloudLogs = cloudPayroll.dailyLogs || [];
                                
                                const mergedLogs = [...cloudLogs];
                                const cloudLogIds = new Set(cloudLogs.map(l => String(l.id)).filter(Boolean));
                                
                                localLogs.forEach(localLog => {
                                    const localLogIdStr = String(localLog.id);
                                    if (localLog.id && !cloudLogIds.has(localLogIdStr)) {
                                        mergedLogs.push(localLog);
                                    } else if (localLog.id) {
                                        const cloudLogIndex = mergedLogs.findIndex(l => String(l.id) === localLogIdStr);
                                        const cloudLog = mergedLogs[cloudLogIndex];
                                        
                                        const localCount = localLog.modifyCount || 0;
                                        const cloudCount = cloudLog.modifyCount || 0;
                                        const localTime = localLog.modifiedAt || localLog.createdAt || "";
                                        const cloudTime = cloudLog.modifiedAt || cloudLog.createdAt || "";
                                        
                                        if (localCount > cloudCount || (localCount === cloudCount && localTime > cloudTime)) {
                                            // La versión local tiene modificaciones más recientes
                                            mergedLogs[cloudLogIndex] = { ...cloudLog, ...localLog };
                                        } else if (cloudLog && localLog.status === 'anulado' && cloudLog.status !== 'anulado') {
                                            // Fallback: si no hubo modificación registrada pero localmente se anuló, respetar la anulación
                                            cloudLog.status = 'anulado';
                                            cloudLog.amount = 0;
                                            if (localLog.annulledAt) cloudLog.annulledAt = localLog.annulledAt;
                                            if (localLog.annulledBy) cloudLog.annulledBy = localLog.annulledBy;
                                        }
                                    }
                                });
                                
                                localPayroll.dailyLogs = mergedLogs;
                                mergedActivePayrolls.push(localPayroll);
                            }
                        });
                        
                        finalUpdates.activePayrolls = mergedActivePayrolls;
                    }

                    transaction.set(docRef, finalUpdates, { merge: true });
                });

                // Update our baseline so we don't resave unless changed again
                if (!window._lastCloudState) window._lastCloudState = {};
                Object.keys(updates).forEach(k => {
                    window._lastCloudState[k] = JSON.parse(JSON.stringify(updates[k]));
                });
            } else {
                console.log("[FIREBASE SAVE] No module changes detected. Skipping write.");
            }
        } catch (e) {
            console.error("Error writing to Firebase:", e);
            // alert("Error de conexión al guardar en la nube.");
        }
    };

    // Data Migration Utility
    window.migrateLocalToFirebase = async () => {
        if (!confirm("¿Seguro que deseas subir tu base de datos local a la nube? Esto sobreescribirá lo que esté en Firebase.")) return;

        // Re-read from local storage exactly as the app used to do
        const localState = {
            departments: JSON.parse(localStorage.getItem('payroll_departments') || '[]'),
            operations: JSON.parse(localStorage.getItem('payroll_operations') || '[]'),
            activities: JSON.parse(localStorage.getItem('payroll_activities') || '[]'),
            employees: JSON.parse(localStorage.getItem('payroll_employees') || '[]'),
            periods: JSON.parse(localStorage.getItem('payroll_periods') || '[]'),
            activePayrolls: JSON.parse(localStorage.getItem('payroll_active') || '[]'),
            discounts: JSON.parse(localStorage.getItem('payroll_discounts') || '[]'),
            incentives: JSON.parse(localStorage.getItem('payroll_incentives') || '[]'),
            overtime: JSON.parse(localStorage.getItem('payroll_overtime') || '[]'),
            christmasSalary: JSON.parse(localStorage.getItem('payroll_christmas') || '[]'),
            payrollHistory: JSON.parse(localStorage.getItem('payroll_history') || '[]'),
            vacations: JSON.parse(localStorage.getItem('payroll_vacations') || '[]'),
            settings: JSON.parse(localStorage.getItem('payroll_settings') || '{}')
        };

        try {
            await db.collection('payroll').doc('globalState').set(localState);
            alert("¡Migración Completada! Ahora el sistema lee de Firebase.");
        } catch (e) {
            alert("Error al migrar: " + e.message);
        }
    };

    // Database Wipe Utility (Danger)
    window.wipeProductionDatabase = async () => {
        const confirm1 = confirm("⚠️ ADVERTENCIA ⚠️\n\n¿Estás completamente seguro de que quieres BORRAR TODOS los datos del sistema? (Empleados, departamentos, historial de nómina, etc.)\n\nEsta acción NO se puede deshacer.");
        if (!confirm1) return;

        const confirm2 = prompt("Para confirmar, escribe borrar datos");
        if (confirm2 !== "borrar datos") {
            alert("Proceso cancelado. La confirmación no coincidió.");
            return;
        }

        console.log("Iniciando formateo de base de datos...");
        try {
            // Eliminar solo la configuración y datos
            window.globalState.departments = [];
            window.globalState.operations = [];
            window.globalState.activities = [];
            window.globalState.employees = [];
            window.globalState.periods = [];
            window.globalState.activePayrolls = [];
            window.globalState.discounts = [];
            window.globalState.incentives = [];
            window.globalState.overtime = [];
            window.globalState.christmasSalary = [];
            window.globalState.payrollHistory = [];
            window.globalState.vacations = [];

            // Mantener solo los usuarios para no perder acceso
            const stateToSave = { ...window.globalState };
            delete stateToSave.currentSection;
            delete stateToSave.currentUser;

            await db.collection('payroll').doc('globalState').set(stateToSave);

            // Wipe Local Storage as well just in case
            localStorage.removeItem('payroll_departments');
            localStorage.removeItem('payroll_operations');
            localStorage.removeItem('payroll_activities');
            localStorage.removeItem('payroll_employees');
            localStorage.removeItem('payroll_periods');
            localStorage.removeItem('payroll_active');
            localStorage.removeItem('payroll_discounts');
            localStorage.removeItem('payroll_incentives');
            localStorage.removeItem('payroll_overtime');
            localStorage.removeItem('payroll_christmas');
            localStorage.removeItem('payroll_history');
            localStorage.removeItem('payroll_vacations');

            alert("✅ Sistema formateado con éxito. Ahora tienes una instalación limpia.");
            window.location.reload();
        } catch (e) {
            alert("Error al limpiar: " + e.message);
        }
    };

} else {
    console.error("Firebase SDKs not loaded.");
}
