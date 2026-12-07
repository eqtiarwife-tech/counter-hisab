import React, { useEffect, useState } from 'react';
import {
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
  type User,
} from 'firebase/auth';
import {
  BarChart3,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Settings,
  Smartphone,
  Ticket,
  Trash2,
  Wallet,
} from 'lucide-react';
import { BikashGrid } from './components/BikashGrid';
import { ExpensesGrid } from './components/ExpensesGrid';
import { LiveSummary } from './components/LiveSummary';
import { MonthlySummary } from './components/MonthlySummary';
import { PWAInstallButton } from './components/PWAInstallButton';
import { SettingsModal } from './components/SettingsModal';
import { TicketSalesGrid } from './components/TicketSalesGrid';
import { usePWAInstall } from './hooks/usePWAInstall';
import {
  addDays,
  formatDisplayDate,
  formatRolloverCountdown,
  getBusinessDate,
} from './lib/businessDay';
import { calculateRowCommission } from './lib/commission';
import { auth } from './lib/firebase';
import {
  addBikashRow,
  addExpenseRow,
  addOrUpdateOperator,
  addSaleRow,
  clearBusinessDayData,
  deleteBikashRow,
  deleteCommissionOverride,
  deleteExpenseRow,
  deleteSaleRow,
  ensureWorkspaceDefaults,
  saveCommissionOverride,
  saveDailyOpeningCash,
  saveUserSettings,
  subscribeCommissionOverrides,
  subscribeDailyBikash,
  subscribeDailyExpenses,
  subscribeDailyMeta,
  subscribeDailySales,
  subscribeOperators,
  subscribeUserSettings,
  updateBikashRow,
  updateExpenseRow,
  updateSaleRow,
} from './lib/firestoreService';
import {
  DEFAULT_PLACES,
  DEFAULT_OPERATOR_PLACES,
  type RouteFares,
  type BikashEntry,
  type BusOperator,
  type CommissionOverride,
  type DailyMeta,
  type ExpenseEntry,
  type TicketSale,
  type UserSettings,
} from './types/ledger';

type MobileTab = 'sales' | 'expenses' | 'bikash' | 'summary';

export default function App() {
  const { isInstallable, install } = usePWAInstall();
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [mobileTab, setMobileTab] = useState<MobileTab>('sales');

  const selectMobileTab = (tab: MobileTab) => {
    setMobileTab(tab);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Email & Password login state (no public sign-up)
  const [loginEmail, setLoginEmail] = useState('');
  const [loginPassword, setLoginPassword] = useState('');
  const [authError, setAuthError] = useState('');
  const [signingIn, setSigningIn] = useState(false);

  // Business day with automatic 2:00 AM rollover
  const [currentBusinessDate, setCurrentBusinessDate] = useState<string>(() =>
    getBusinessDate(new Date()),
  );
  const [selectedDate, setSelectedDate] = useState<string>(() =>
    getBusinessDate(new Date()),
  );

  const [rolloverCountdown, setRolloverCountdown] = useState<string>(() =>
    formatRolloverCountdown(new Date()),
  );

  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = new Date();
      setRolloverCountdown(formatRolloverCountdown(now));
      const freshBizDate = getBusinessDate(now);
      setCurrentBusinessDate((prevBiz) => {
        if (freshBizDate !== prevBiz) {
          setSelectedDate((prevSel) => (prevSel === prevBiz ? freshBizDate : prevSel));
          return freshBizDate;
        }
        return prevBiz;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // Firestore synced state
  const [dataReady, setDataReady] = useState(false);
  const [settings, setSettings] = useState<UserSettings>({
    workspaceId: 'main',
    showMonthlySummary: false,
    places: DEFAULT_PLACES,
    operatorPlaces: {},
    routeFares: {},
  });
  const [operators, setOperators] = useState<BusOperator[]>([]);
  const [overrides, setOverrides] = useState<CommissionOverride[]>([]);
  const [dailyMeta, setDailyMeta] = useState<DailyMeta>({
    workspaceId: 'main',
    businessDate: selectedDate,
    openingCash: 0,
    openingCashNote: '',
  });
  const [sales, setSales] = useState<TicketSale[]>([]);
  const [expenses, setExpenses] = useState<ExpenseEntry[]>([]);
  const [bikashEntries, setBikashEntries] = useState<BikashEntry[]>([]);

  // Opening cash local input state
  const [openingCashInput, setOpeningCashInput] = useState('');
  const [openingNoteInput, setOpeningNoteInput] = useState('');

  // Modals & action state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [clearing, setClearing] = useState(false);

  // Auth subscription: strictly allow Email/Password sessions only
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (
        nextUser &&
        !nextUser.providerData.some((p) => p.providerId === 'password')
      ) {
        await signOut(auth);
        setUser(null);
        setAuthReady(true);
        return;
      }
      setUser(nextUser);
      if (nextUser) {
        try {
          await ensureWorkspaceDefaults(nextUser.uid);
        } catch (err) {
          console.error('Failed ensuring defaults:', err);
        }
      }
      setAuthReady(true);
    });
    return unsub;
  }, []);

  // Shared real-time workspace collections (settings, operators, overrides)
  useEffect(() => {
    if (!authReady || !user) return;
    const u1 = subscribeUserSettings(setSettings);
    const u2 = subscribeOperators(setOperators);
    const u3 = subscribeCommissionOverrides(setOverrides);
    return () => {
      u1();
      u2();
      u3();
    };
  }, [authReady, user]);

  // Day-scoped real-time Firestore listeners (instantly sync across all logged-in devices)
  useEffect(() => {
    if (!authReady || !user) return;
    setDataReady(false);
    let metaDone = false;
    let salesDone = false;
    let expDone = false;
    let bikashDone = false;
    const checkReady = () => {
      if (metaDone && salesDone && expDone && bikashDone) setDataReady(true);
    };

    const uMeta = subscribeDailyMeta(selectedDate, (meta) => {
      setDailyMeta(meta);
      setOpeningCashInput(meta.openingCash > 0 ? String(meta.openingCash) : '');
      setOpeningNoteInput(meta.openingCashNote);
      metaDone = true;
      checkReady();
    });
    const uSales = subscribeDailySales(selectedDate, (rows) => {
      setSales(rows);
      salesDone = true;
      checkReady();
    });
    const uExp = subscribeDailyExpenses(selectedDate, (rows) => {
      setExpenses(rows);
      expDone = true;
      checkReady();
    });
    const uBikash = subscribeDailyBikash(selectedDate, (rows) => {
      setBikashEntries(rows);
      bikashDone = true;
      checkReady();
    });

    return () => {
      uMeta();
      uSales();
      uExp();
      uBikash();
    };
  }, [authReady, user, selectedDate]);

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loginEmail.trim() || !loginPassword) {
      setAuthError('Please enter both email and password.');
      return;
    }
    setSigningIn(true);
    setAuthError('');
    try {
      await signInWithEmailAndPassword(auth, loginEmail.trim(), loginPassword);
      setLoginPassword('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Login failed.';
      if (msg.includes('invalid-credential') || msg.includes('wrong-password') || msg.includes('user-not-found')) {
        setAuthError('Incorrect email or password.');
      } else if (msg.includes('operation-not-allowed')) {
        setAuthError('Email/Password sign-in is not enabled in Firebase Console yet.');
      } else {
        setAuthError(msg);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleAddOperator = async (name: string, defaultCommission = 50) => {
    if (!user) return;
    const exists = operators.some(
      (o) => o.name.trim().toLowerCase() === name.trim().toLowerCase(),
    );
    if (exists) return;
    await addOrUpdateOperator(user.uid, null, {
      name: name.trim(),
      coaches: [],
      defaultCommission,
    });
  };

  const handleAddCoach = async (operatorName: string, coach: string) => {
    if (!user) return;
    const cleanCoach = coach.trim();
    if (!cleanCoach) return;
    const op = operators.find(
      (o) => o.name.trim().toLowerCase() === operatorName.trim().toLowerCase(),
    );
    if (op) {
      if (op.coaches.some((c) => c.toLowerCase() === cleanCoach.toLowerCase())) return;
      await addOrUpdateOperator(user.uid, op.id, {
        name: op.name,
        coaches: [...op.coaches, cleanCoach],
        defaultCommission: op.defaultCommission,
      });
    } else {
      await addOrUpdateOperator(user.uid, null, {
        name: operatorName.trim() || 'Operator',
        coaches: [cleanCoach],
        defaultCommission: 50,
      });
    }
  };

  const handleAddPlace = async (place: string, operatorName?: string) => {
    if (!user) return;
    const clean = place.trim();
    if (!clean) return;
    if (operatorName) {
      const operatorPlaces =
        settings.operatorPlaces[operatorName] ??
        Object.entries(settings.operatorPlaces).find(
          ([name]) => name.toLowerCase() === operatorName.toLowerCase(),
        )?.[1] ??
        [];
      const defaultPlaces =
        Object.entries(DEFAULT_OPERATOR_PLACES).find(
          ([name]) => name.toLowerCase() === operatorName.toLowerCase(),
        )?.[1] ?? DEFAULT_PLACES;
      if (
        [...defaultPlaces, ...operatorPlaces].some(
          (existing) => existing.toLowerCase() === clean.toLowerCase(),
        )
      ) {
        return;
      }
      await saveUserSettings(user.uid, {
        showMonthlySummary: settings.showMonthlySummary,
        places: settings.places,
        operatorPlaces: {
          ...settings.operatorPlaces,
          [operatorName]: [...operatorPlaces, clean],
        },
        routeFares: settings.routeFares,
      });
      return;
    }
    if (settings.places.some((p) => p.toLowerCase() === clean.toLowerCase())) return;
    await saveUserSettings(user.uid, {
      showMonthlySummary: settings.showMonthlySummary,
      places: [...settings.places, clean],
      operatorPlaces: settings.operatorPlaces,
      routeFares: settings.routeFares,
    });
  };

  const handleRemovePlace = async (place: string) => {
    if (!user) return;
    await saveUserSettings(user.uid, {
      showMonthlySummary: settings.showMonthlySummary,
      places: settings.places.filter((p) => p !== place),
      operatorPlaces: settings.operatorPlaces,
      routeFares: settings.routeFares,
    });
  };

  const handleSaveRouteFares = async (routeFares: RouteFares) => {
    if (!user) return;
    await saveUserSettings(user.uid, {
      showMonthlySummary: settings.showMonthlySummary,
      places: settings.places,
      operatorPlaces: settings.operatorPlaces,
      routeFares,
    });
  };

  const handleSaveOpeningCash = async () => {
    if (!user) return;
    const amt = Math.max(0, Number(openingCashInput) || 0);
    const note = openingNoteInput.trim();
    if (amt === dailyMeta.openingCash && note === dailyMeta.openingCashNote) return;
    await saveDailyOpeningCash(user.uid, selectedDate, amt, note);
  };

  const handleClearDay = async () => {
    if (!user || clearing) return;
    setClearing(true);
    try {
      await clearBusinessDayData(user.uid, selectedDate);
      setConfirmClearOpen(false);
    } finally {
      setClearing(false);
    }
  };

  const handleUpdateOperatorCommission = async (op: BusOperator, rate: number) => {
    if (!user) return;
    await addOrUpdateOperator(user.uid, op.id, {
      name: op.name,
      coaches: op.coaches,
      defaultCommission: rate,
    });
    for (const row of sales) {
      if (row.operator.trim().toLowerCase() === op.name.trim().toLowerCase()) {
        const nextOps = operators.map((o) =>
          o.id === op.id ? { ...o, defaultCommission: rate } : o,
        );
        const nextComm = calculateRowCommission(
          row.tickets,
          row.operator,
          row.coachNumber,
          nextOps,
          overrides,
        );
        if (nextComm !== row.commission) {
          await updateSaleRow(user.uid, row.id, { commission: nextComm });
        }
      }
    }
  };

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-6">
        <div className="text-sm text-slate-600">Loading কাউন্টার হিসাব নিকাশ...</div>
      </div>
    );
  }

  // Login screen first — Email & Password only, no public sign-up
  if (!user) {
    return (
      <div className="min-h-screen bg-[#F8FAFC] flex items-center justify-center p-4">
        <div className="w-full max-w-md bg-white border border-slate-300 rounded-2xl md:rounded-sm overflow-hidden shadow-sm">
          <div className="px-6 py-4 counter-header-gradient border-b-2 border-amber-400 flex items-center justify-between gap-3">
            <div>
              <h1 className="text-2xl font-extrabold tracking-tight text-amber-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
                কাউন্টার হিসাব নিকাশ
              </h1>
              <p className="text-xs text-white/90 mt-1">
                Sign in with your counter email and password.
              </p>
            </div>
            <PWAInstallButton isInstallable={isInstallable} onInstall={install} />
          </div>
          <div className="p-6 space-y-5">

          <form onSubmit={(e) => void handleEmailLogin(e)} className="space-y-4">
            <div>
              <label htmlFor="login-email" className="block text-xs font-semibold text-slate-700 mb-1">
                Email
              </label>
              <input
                id="login-email"
                type="email"
                required
                autoComplete="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="counter@example.com"
                className="w-full min-h-[48px] md:min-h-0 px-3.5 py-2.5 md:px-3 md:py-2 text-base md:text-sm border border-slate-300 rounded-xl md:rounded-sm outline-none focus:border-emerald-600"
              />
            </div>

            <div>
              <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1">
                Password
              </label>
              <input
                id="login-password"
                type="password"
                required
                autoComplete="current-password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Enter password"
                className="w-full min-h-[48px] md:min-h-0 px-3.5 py-2.5 md:px-3 md:py-2 text-base md:text-sm border border-slate-300 rounded-xl md:rounded-sm outline-none focus:border-emerald-600"
              />
            </div>

            {authError && (
              <div className="p-3 bg-red-50 border border-red-200 text-xs text-red-700 rounded-xl md:rounded-sm">
                {authError}
              </div>
            )}

            <button
              type="submit"
              disabled={signingIn}
              className="w-full min-h-[50px] md:min-h-0 py-2.5 px-4 bg-emerald-700 hover:bg-emerald-800 text-white text-base md:text-sm font-semibold rounded-xl md:rounded-sm cursor-pointer disabled:opacity-60"
            >
              {signingIn ? 'Logging in...' : 'Login'}
            </button>
          </form>
          </div>
        </div>
      </div>
    );
  }

  const isToday = selectedDate === currentBusinessDate;

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 pb-24">
      {/* Mobile Sticky Top Bar */}
      <header className="md:hidden sticky top-0 z-30 counter-header-gradient border-b-2 border-amber-400 shadow-md">
        <div className="px-3 py-2 flex items-center justify-between gap-2">
          <h1 className="text-xl font-extrabold tracking-tight text-amber-200 drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)] truncate">
            কাউন্টার হিসাব নিকাশ
          </h1>
          <div className="flex items-center gap-1.5 shrink-0">
            <PWAInstallButton isInstallable={isInstallable} onInstall={install} />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              aria-label="Settings"
              title="Settings"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-emerald-950 bg-amber-300 hover:bg-amber-200 border border-amber-200 rounded-xl cursor-pointer shadow-sm"
            >
              <Settings className="w-5 h-5" />
            </button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              aria-label="Logout"
              title="Logout"
              className="min-w-[44px] min-h-[44px] flex items-center justify-center text-white bg-emerald-950/75 hover:bg-emerald-900 border border-amber-300/70 rounded-xl cursor-pointer shadow-sm"
            >
              <LogOut className="w-5 h-5" />
            </button>
          </div>
        </div>
      </header>

      {/* Desktop Top Header — Money-themed Emerald Green & Gold Gradient (Preserved) */}
      <header className="hidden md:block counter-header-gradient border-b-4 border-amber-400 shadow-md">
        <div className="max-w-[1440px] mx-auto px-4 py-4 flex flex-wrap items-center justify-between gap-4">
          <h1 className="text-3xl sm:text-4xl font-extrabold tracking-tight text-amber-200 drop-shadow-[0_2px_3px_rgba(0,0,0,0.5)]">
            কাউন্টার হিসাব নিকাশ
          </h1>

          <div className="flex items-center gap-3 shrink-0">
            <span className="hidden md:inline text-xs font-medium text-amber-100">
              {user.email}
            </span>
            <PWAInstallButton isInstallable={isInstallable} onInstall={install} />
            <button
              type="button"
              onClick={() => setSettingsOpen(true)}
              className="px-3 py-1.5 text-sm font-bold text-emerald-950 bg-amber-300 hover:bg-amber-200 border border-amber-200 rounded-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <Settings className="w-4 h-4" />
              Settings
            </button>
            <button
              type="button"
              onClick={() => void signOut(auth)}
              className="px-3 py-1.5 text-sm font-semibold text-white bg-emerald-950/75 hover:bg-emerald-900 border border-amber-300/70 rounded-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap shadow-sm"
            >
              <LogOut className="w-4 h-4" />
              Logout
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <div className="max-w-[1440px] mx-auto px-3 md:px-4 pt-3.5 md:pt-6 space-y-4 md:space-y-9">
        {/* Mobile Date & Opening Cash Cards */}
        <div className="md:hidden space-y-3">
          <div className="bg-cyan-100 border-2 border-cyan-500 rounded-2xl p-3 space-y-2.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDate(addDays(selectedDate, -1))}
                aria-label="Previous day"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center border border-cyan-400 bg-white hover:bg-cyan-50 text-cyan-950 rounded-xl cursor-pointer"
              >
                <ChevronLeft className="w-5 h-5" />
              </button>

              <input
                type="date"
                value={selectedDate}
                onChange={(e) => {
                  if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
                    setSelectedDate(e.target.value);
                  }
                }}
                aria-label="Select business day"
                className="flex-1 min-w-0 min-h-[44px] px-3 py-1.5 text-base font-mono-num font-bold border border-cyan-400 rounded-xl bg-white text-slate-900 outline-none focus:border-cyan-700"
              />

              <button
                type="button"
                onClick={() => setSelectedDate(addDays(selectedDate, 1))}
                aria-label="Next day"
                className="min-w-[44px] min-h-[44px] flex items-center justify-center border border-cyan-400 bg-white hover:bg-cyan-50 text-cyan-950 rounded-xl cursor-pointer"
              >
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-xs font-medium text-cyan-950">
              {isToday ? (
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong className="text-cyan-900">Today</strong>
                  <span>({formatDisplayDate(selectedDate)})</span>
                  <span className="font-mono-num font-bold text-cyan-950 bg-white border border-cyan-400 px-2 py-0.5 rounded-lg">
                    {rolloverCountdown} left
                  </span>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <span>
                    <strong className="text-amber-900">History</strong> ({formatDisplayDate(selectedDate)})
                  </span>
                  <button
                    type="button"
                    onClick={() => setSelectedDate(currentBusinessDate)}
                    className="px-2.5 py-1 text-xs font-bold bg-cyan-700 text-white rounded-lg cursor-pointer"
                  >
                    Today
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setConfirmClearOpen(true)}
                className="min-h-[36px] px-2.5 py-1 text-xs font-bold text-red-700 bg-white border border-red-400 rounded-lg flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear
              </button>
            </div>
          </div>

          <div className="bg-orange-200 border-2 border-orange-500 rounded-2xl p-3 space-y-2">
            <div className="text-xs font-extrabold text-orange-950">
              Opening Cash (Rubber Band Note — Separate)
            </div>
            <div className="flex flex-col sm:flex-row gap-2">
              <div className="flex items-center border border-orange-400 bg-white rounded-xl overflow-hidden">
                <span className="px-3 py-2 text-sm font-bold bg-orange-300 border-r border-orange-400 text-orange-950">
                  ৳
                </span>
                <input
                  type="number"
                  inputMode="numeric"
                  min={0}
                  placeholder="0"
                  value={openingCashInput}
                  aria-label="Opening cash amount"
                  onChange={(e) => setOpeningCashInput(e.target.value)}
                  onBlur={() => void handleSaveOpeningCash()}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.currentTarget.blur();
                    }
                  }}
                  className="flex-1 min-h-[46px] px-3 py-1.5 text-lg font-bold font-mono-num text-right text-slate-900 bg-white outline-none"
                />
              </div>
              <input
                type="text"
                placeholder="Note (e.g. tied with rubber band)"
                value={openingNoteInput}
                aria-label="Opening cash note"
                onChange={(e) => setOpeningNoteInput(e.target.value)}
                onBlur={() => void handleSaveOpeningCash()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-full min-h-[46px] px-3 py-1.5 text-base bg-white border border-orange-400 rounded-xl outline-none focus:border-orange-700"
              />
            </div>
          </div>
        </div>

        {/* Desktop Date Strip (Preserved) */}
        <div className="hidden md:flex bg-cyan-100 border-2 border-cyan-500 rounded-sm p-3 flex-wrap items-center justify-between gap-3">
          {/* Date navigation */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setSelectedDate(addDays(selectedDate, -1))}
              title="Previous business day"
              aria-label="Previous day"
              className="p-2 border border-cyan-400 bg-white hover:bg-cyan-50 text-cyan-950 rounded-sm cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>

            <input
              type="date"
              value={selectedDate}
              onChange={(e) => {
                if (/^\d{4}-\d{2}-\d{2}$/.test(e.target.value)) {
                  setSelectedDate(e.target.value);
                }
              }}
              aria-label="Select business day"
              className="px-2.5 py-1.5 text-sm font-mono-num font-semibold border border-cyan-400 rounded-sm bg-white text-slate-900 outline-none focus:border-cyan-700"
            />

            <button
              type="button"
              onClick={() => setSelectedDate(addDays(selectedDate, 1))}
              title="Next business day"
              aria-label="Next day"
              className="p-2 border border-cyan-400 bg-white hover:bg-cyan-50 text-cyan-950 rounded-sm cursor-pointer"
            >
              <ChevronRight className="w-4 h-4" />
            </button>

            {!isToday && (
              <button
                type="button"
                onClick={() => setSelectedDate(currentBusinessDate)}
                className="px-3 py-1.5 text-xs font-semibold bg-cyan-700 text-white hover:bg-cyan-800 rounded-sm cursor-pointer whitespace-nowrap"
              >
                Back to Today
              </button>
            )}

            <span className="text-sm font-medium text-cyan-950 ml-1">
              {isToday ? (
                <span className="inline-flex flex-wrap items-center gap-2">
                  <span>
                    <strong className="text-cyan-900">Today</strong> ({formatDisplayDate(selectedDate)}) · Day rolls at 2:00 AM
                  </span>
                  <span className="font-mono-num text-xs font-bold text-cyan-950 bg-white/90 border border-cyan-400 px-2 py-0.5 rounded-sm">
                    {rolloverCountdown} left
                  </span>
                </span>
              ) : (
                <span>
                  <strong className="text-amber-900">History</strong> ({formatDisplayDate(selectedDate)})
                </span>
              )}
            </span>
          </div>

          <button
            type="button"
            onClick={() => setConfirmClearOpen(true)}
            className="px-3 py-1.5 text-xs font-semibold text-red-700 bg-white hover:bg-red-50 border border-red-400 rounded-sm flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Clear today&apos;s data
          </button>
        </div>

        {/* Desktop Opening Cash Separate Note (Preserved) */}
        <div className="hidden md:flex bg-orange-200 border-2 border-orange-500 rounded-sm px-3 py-2.5 flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className="font-bold text-orange-950">
              Opening Cash (Rubber Band Note — Kept Separate):
            </span>
            <div className="flex items-center border border-orange-400 bg-white rounded-sm overflow-hidden">
              <span className="px-2 py-1 text-xs font-bold bg-orange-300 border-r border-orange-400 text-orange-950">
                ৳
              </span>
              <input
                type="number"
                min={0}
                placeholder="0"
                value={openingCashInput}
                aria-label="Opening cash amount"
                onChange={(e) => setOpeningCashInput(e.target.value)}
                onBlur={() => void handleSaveOpeningCash()}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.currentTarget.blur();
                  }
                }}
                className="w-28 px-2 py-1 text-sm font-mono-num text-right text-slate-900 bg-white outline-none"
              />
            </div>
            <input
              type="text"
              placeholder="Note (e.g. tied with rubber band)"
              value={openingNoteInput}
              aria-label="Opening cash note"
              onChange={(e) => setOpeningNoteInput(e.target.value)}
              onBlur={() => void handleSaveOpeningCash()}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.currentTarget.blur();
                }
              }}
              className="w-60 max-w-full px-2.5 py-1 text-sm bg-white border border-orange-400 rounded-sm outline-none focus:border-orange-700"
            />
          </div>
          <span className="text-xs font-medium text-orange-950">
            Separate note only — never added to sales or cash-in-hand totals
          </span>
        </div>

        {/* Main Spreadsheets & Summary */}
        {!dataReady ? (
          <div className="bg-white border border-slate-300 rounded-2xl md:rounded-sm p-6 text-sm text-slate-600">
            Loading {formatDisplayDate(selectedDate)} ledger...
          </div>
        ) : (
          <>
            {/* Mobile Tabbed View (1 section at a time, zero clutter) */}
            <div className="md:hidden">
              {mobileTab === 'sales' && (
                <TicketSalesGrid
                  sales={sales}
                  businessDate={selectedDate}
                  operators={operators}
                  overrides={overrides}
                  operatorPlaces={settings.operatorPlaces}
                  routeFares={settings.routeFares}
                  onAddSale={async (sale) => {
                    await addSaleRow(user.uid, sale);
                  }}
                  onUpdateSale={async (id, patch) => {
                    await updateSaleRow(user.uid, id, patch);
                  }}
                  onDeleteSale={async (id) => {
                    await deleteSaleRow(id);
                  }}
                  onAddOperator={(name) => handleAddOperator(name)}
                  onAddCoach={handleAddCoach}
                  onAddPlace={handleAddPlace}
                />
              )}

              {mobileTab === 'expenses' && (
                <ExpensesGrid
                  expenses={expenses}
                  businessDate={selectedDate}
                  onAddExpense={async (exp) => {
                    await addExpenseRow(user.uid, exp);
                  }}
                  onUpdateExpense={async (id, patch) => {
                    await updateExpenseRow(user.uid, id, patch);
                  }}
                  onDeleteExpense={async (id) => {
                    await deleteExpenseRow(id);
                  }}
                />
              )}

              {mobileTab === 'bikash' && (
                <BikashGrid
                  entries={bikashEntries}
                  businessDate={selectedDate}
                  onAddEntry={async (entry) => {
                    await addBikashRow(user.uid, entry);
                  }}
                  onUpdateEntry={async (id, patch) => {
                    await updateBikashRow(user.uid, id, patch);
                  }}
                  onDeleteEntry={async (id) => {
                    await deleteBikashRow(id);
                  }}
                />
              )}

              {mobileTab === 'summary' && (
                <div className="space-y-4">
                  <LiveSummary
                    sales={sales}
                    expenses={expenses}
                    operators={operators}
                    openingCash={dailyMeta.openingCash}
                  />
                  {settings.showMonthlySummary && (
                    <MonthlySummary
                      initialMonth={selectedDate.slice(0, 7)}
                      operators={operators}
                    />
                  )}
                </div>
              )}
            </div>

            {/* Desktop Stacked Layout (Preserved) */}
            <div className="hidden md:block space-y-9">
              <TicketSalesGrid
                sales={sales}
                businessDate={selectedDate}
                operators={operators}
                overrides={overrides}
                operatorPlaces={settings.operatorPlaces}
                routeFares={settings.routeFares}
                onAddSale={async (sale) => {
                  await addSaleRow(user.uid, sale);
                }}
                onUpdateSale={async (id, patch) => {
                  await updateSaleRow(user.uid, id, patch);
                }}
                onDeleteSale={async (id) => {
                  await deleteSaleRow(id);
                }}
                onAddOperator={(name) => handleAddOperator(name)}
                onAddCoach={handleAddCoach}
                onAddPlace={handleAddPlace}
              />

              <ExpensesGrid
                expenses={expenses}
                businessDate={selectedDate}
                onAddExpense={async (exp) => {
                  await addExpenseRow(user.uid, exp);
                }}
                onUpdateExpense={async (id, patch) => {
                  await updateExpenseRow(user.uid, id, patch);
                }}
                onDeleteExpense={async (id) => {
                  await deleteExpenseRow(id);
                }}
              />

              <BikashGrid
                entries={bikashEntries}
                businessDate={selectedDate}
                onAddEntry={async (entry) => {
                  await addBikashRow(user.uid, entry);
                }}
                onUpdateEntry={async (id, patch) => {
                  await updateBikashRow(user.uid, id, patch);
                }}
                onDeleteEntry={async (id) => {
                  await deleteBikashRow(id);
                }}
              />

              <LiveSummary
                sales={sales}
                expenses={expenses}
                operators={operators}
                openingCash={dailyMeta.openingCash}
              />

              {/* Monthly Summary: strictly hidden unless toggled ON in Settings */}
              {settings.showMonthlySummary && (
                <MonthlySummary
                  initialMonth={selectedDate.slice(0, 7)}
                  operators={operators}
                />
              )}
            </div>
          </>
        )}
      </div>

      {/* Mobile Fixed Bottom Navigation Bar */}
      <nav
        aria-label="Mobile sections"
        className="md:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 backdrop-blur-md border-t border-slate-300 shadow-[0_-4px_16px_rgba(0,0,0,0.08)]"
      >
        <div className="grid grid-cols-4 h-16 px-1">
          <button
            type="button"
            onClick={() => selectMobileTab('sales')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl cursor-pointer transition-colors ${
              mobileTab === 'sales'
                ? 'text-blue-700 font-extrabold bg-blue-50'
                : 'text-slate-600 font-semibold hover:text-slate-900'
            }`}
          >
            <Ticket className="w-5 h-5" />
            <span className="text-[11px] leading-tight">Ticket Sales</span>
          </button>

          <button
            type="button"
            onClick={() => selectMobileTab('expenses')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl cursor-pointer transition-colors ${
              mobileTab === 'expenses'
                ? 'text-purple-700 font-extrabold bg-purple-50'
                : 'text-slate-600 font-semibold hover:text-slate-900'
            }`}
          >
            <Wallet className="w-5 h-5" />
            <span className="text-[11px] leading-tight">Expenses</span>
          </button>

          <button
            type="button"
            onClick={() => selectMobileTab('bikash')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl cursor-pointer transition-colors ${
              mobileTab === 'bikash'
                ? 'text-rose-700 font-extrabold bg-rose-50'
                : 'text-slate-600 font-semibold hover:text-slate-900'
            }`}
          >
            <Smartphone className="w-5 h-5" />
            <span className="text-[11px] leading-tight">Bikash</span>
          </button>

          <button
            type="button"
            onClick={() => selectMobileTab('summary')}
            className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl cursor-pointer transition-colors ${
              mobileTab === 'summary'
                ? 'text-emerald-700 font-extrabold bg-emerald-50'
                : 'text-slate-600 font-semibold hover:text-slate-900'
            }`}
          >
            <BarChart3 className="w-5 h-5" />
            <span className="text-[11px] leading-tight">Summary</span>
          </button>
        </div>
      </nav>

      {/* Settings Modal */}
      <SettingsModal
        open={settingsOpen}
        onClose={() => setSettingsOpen(false)}
        settings={settings}
        operators={operators}
        overrides={overrides}
        onToggleMonthlySummary={async (enabled) => {
          await saveUserSettings(user.uid, {
            showMonthlySummary: enabled,
            places: settings.places,
            operatorPlaces: settings.operatorPlaces,
            routeFares: settings.routeFares,
          });
        }}
        onUpdateOperatorCommission={handleUpdateOperatorCommission}
        onAddOperator={handleAddOperator}
        onAddCoach={handleAddCoach}
        onSaveOverride={async (overrideId, operatorName, coachNumber, rate) => {
          await saveCommissionOverride(user.uid, overrideId, {
            operatorName,
            coachNumber,
            rate,
          });
        }}
        onDeleteOverride={async (overrideId) => {
          await deleteCommissionOverride(overrideId);
        }}
        onAddPlace={handleAddPlace}
        onRemovePlace={handleRemovePlace}
        onSaveRouteFares={handleSaveRouteFares}
      />

      {/* Clear Today's Data Confirmation Dialog */}
      {confirmClearOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-300 rounded-2xl md:rounded-sm shadow-xl max-w-md w-full p-5 space-y-4">
            <h2 className="text-base font-bold text-slate-900">
              Clear {formatDisplayDate(selectedDate)} data?
            </h2>
            <p className="text-sm text-slate-600">
              This will permanently remove all ticket sales, expenses, Bikash entries, and the opening cash note for{' '}
              <strong>{formatDisplayDate(selectedDate)}</strong>. All other days remain safely saved.
            </p>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setConfirmClearOpen(false)}
                className="min-h-[44px] md:min-h-0 px-4 py-2 md:px-3.5 md:py-1.5 text-sm font-medium text-slate-700 border border-slate-300 bg-white hover:bg-slate-50 rounded-xl md:rounded-sm cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={clearing}
                onClick={() => void handleClearDay()}
                className="min-h-[44px] md:min-h-0 px-4 py-2 md:py-1.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl md:rounded-sm cursor-pointer disabled:opacity-60"
              >
                {clearing ? 'Clearing...' : 'Yes, Clear This Day'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
