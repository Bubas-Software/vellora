"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from "react";
import type { ExpectedScheduleShift, ProfessionalOption, ScheduleEntry, SchedulePatientOption } from "./types";
import { dateKey, formatLongDate, formatMonth, formatShiftTime, formatTime, monthDays, PROFESSION_LABELS, timeToMinutes, WEEKDAYS } from "./date-utils";
import { generateScheduleRecurrence } from "@/lib/schedule-recurrence";
import { isScheduleDate } from "@/lib/schedule-validation";

type CalendarProps =
  | { mode: "admin"; patientId: string; patientName: string; initialDate?: string; canManagePayroll?: boolean }
  | { mode: "professional"; patients: SchedulePatientOption[] };

type ScheduleResponse = {
  entries?: ScheduleEntry[];
  professionals?: ProfessionalOption[];
  expected_shifts?: ExpectedScheduleShift[];
  contract_shifts_available?: boolean;
  error?: string;
};

type ScheduleDraft = {
  caregiver_user_id: string;
  scheduled_date: string;
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  payroll_amount_override: string;
};

type RecurrenceDraft = {
  month: string;
  dates: string[];
};

function newRecurrenceDraft(startDate: string): RecurrenceDraft {
  return {
    month: startDate.slice(0, 7),
    dates: [startDate],
  };
}

const NO_PATIENTS: SchedulePatientOption[] = [];

function getErrorMessage(value: unknown, fallback: string) {
  if (value instanceof Error && value.message) return value.message;
  return fallback;
}

function capitalize(value: string) {
  return value.charAt(0).toLocaleUpperCase("pt-BR") + value.slice(1);
}

function shiftDisplayName(entry: ScheduleEntry, mode: CalendarProps["mode"], patientNames: Map<string, string>) {
  if (mode === "admin") return entry.professional_name || "Profissional escalado";
  return entry.patient_name || patientNames.get(entry.patient_id) || "Paciente";
}

function unlinkedSchedulePatternKey(entry: ScheduleEntry) {
  return [
    entry.patient_id,
    entry.caregiver_assignment_id,
    entry.start_time,
    entry.end_time,
    entry.ends_next_day ? "1" : "0",
  ].join("\u001f");
}

function isProfessionalEligible(option: ProfessionalOption, scheduledDate: string) {
  return option.start_date <= scheduledDate && (!option.end_date || option.end_date >= scheduledDate);
}

export function ScheduleCalendar(props: CalendarProps) {
  const mode = props.mode;
  const patientId = props.mode === "admin" ? props.patientId : undefined;
  const patientName = props.mode === "admin" ? props.patientName : undefined;
  const initialDate = props.mode === "admin" ? props.initialDate : undefined;
  const canManagePayroll = props.mode === "admin" && props.canManagePayroll === true;
  const patients = props.mode === "professional" ? props.patients : NO_PATIENTS;
  const monthInputId = useId();
  const patientFilterId = useId();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const initialDateOpened = useRef(false);
  const [month, setMonth] = useState(() => {
    if (initialDate && isScheduleDate(initialDate)) return initialDate.slice(0, 7);
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
  });
  const [mobileDatePicker, setMobileDatePicker] = useState("");
  const [patientFilter, setPatientFilter] = useState("todos");
  const [entries, setEntries] = useState<ScheduleEntry[]>([]);
  const [professionals, setProfessionals] = useState<ProfessionalOption[]>([]);
  const [expectedShifts, setExpectedShifts] = useState<ExpectedScheduleShift[]>([]);
  const [contractShiftsAvailable, setContractShiftsAvailable] = useState(true);
  const [loadedMonth, setLoadedMonth] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorMonth, setLoadErrorMonth] = useState<string | null>(null);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [draft, setDraft] = useState<ScheduleDraft | null>(null);
  const [recurrenceEnabled, setRecurrenceEnabled] = useState(false);
  const [recurrenceDraft, setRecurrenceDraft] = useState<RecurrenceDraft | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteTargetId, setDeleteTargetId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [mutationError, setMutationError] = useState<string | null>(null);
  const [mutationMessage, setMutationMessage] = useState<string | null>(null);

  const patientNames = useMemo(() => new Map(patients.map((patient) => [patient.id, patient.name])), [patients]);

  const fetchSchedule = useCallback(async (signal?: AbortSignal) => {
      const params = new URLSearchParams({ month });
      if (mode === "admin" && patientId) params.set("patient_id", patientId);
      const response = await fetch(`/api/schedules?${params.toString()}`, {
        cache: "no-store",
        signal,
      });
      const payload = await response.json().catch(() => null) as ScheduleResponse | null;
      if (!response.ok) {
        if (mode === "admin" && patientId) {
          const rosterResponse = await fetch(`/api/admin/schedules/professionals?${params.toString()}`, {
            cache: "no-store",
            signal,
          });
          const roster = await rosterResponse.json().catch(() => null) as ScheduleResponse | null;
          if (rosterResponse.ok && roster && Array.isArray(roster.professionals)) {
            return {
              entries: [],
              professionals: roster.professionals,
              expected_shifts: [],
              contract_shifts_available: false,
              error: payload?.error || "Não foi possível carregar as escalas. Atualize a página e tente novamente.",
            };
          }
        }
        throw new Error(payload?.error || "Não foi possível carregar as escalas. Atualize a página e tente novamente.");
      }
      if (!payload || !Array.isArray(payload.entries)) {
        throw new Error("A resposta das escalas está incompleta. Atualize a página e tente novamente.");
      }
      return {
        entries: payload.entries,
        professionals: mode === "admin" && Array.isArray(payload.professionals) ? payload.professionals : [],
        expected_shifts: mode === "admin" && Array.isArray(payload.expected_shifts) ? payload.expected_shifts : [],
        contract_shifts_available: mode !== "admin" || payload.contract_shifts_available !== false,
        error: undefined,
      };
  }, [mode, month, patientId]);

  useEffect(() => {
    const controller = new AbortController();
    void fetchSchedule(controller.signal).then((result) => {
      if (controller.signal.aborted) return;
      setEntries(result.entries);
      setProfessionals(result.professionals);
      setExpectedShifts(result.expected_shifts || []);
      setContractShiftsAvailable(result.contract_shifts_available !== false);
      setLoadError(result.error || null);
      setLoadErrorMonth(result.error ? month : null);
      setLoadedMonth(month);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setEntries([]);
      setProfessionals([]);
      setExpectedShifts([]);
      setContractShiftsAvailable(false);
      setLoadError(getErrorMessage(error, "Não foi possível carregar as escalas. Verifique a conexão e tente novamente."));
      setLoadErrorMonth(month);
      setLoadedMonth(month);
    });
    return () => controller.abort();
  }, [fetchSchedule, month]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (selectedDate && !dialog.open) dialog.showModal();
    if (!selectedDate && dialog.open) dialog.close();
  }, [selectedDate]);

  const dataReadyForMonth = loadedMonth === month && loadErrorMonth !== month && !retrying;
  useEffect(() => {
    if (!initialDate || !isScheduleDate(initialDate) || initialDate.slice(0, 7) !== month || !dataReadyForMonth || initialDateOpened.current) return;
    initialDateOpened.current = true;
    setSelectedDate(initialDate);
  }, [dataReadyForMonth, initialDate, month]);

  const visibleEntries = useMemo(
    () => {
      const currentMonthEntries = dataReadyForMonth ? entries : [];
      return mode === "professional" && patientFilter !== "todos"
        ? currentMonthEntries.filter((entry) => entry.patient_id === patientFilter)
        : currentMonthEntries;
    },
    [dataReadyForMonth, entries, mode, patientFilter],
  );

  const entriesByDate = useMemo(() => {
    const grouped = new Map<string, ScheduleEntry[]>();
    for (const entry of visibleEntries) {
      const dateEntries = grouped.get(entry.scheduled_date) || [];
      dateEntries.push(entry);
      grouped.set(entry.scheduled_date, dateEntries);
    }
    for (const dateEntries of grouped.values()) {
      dateEntries.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.id.localeCompare(b.id));
    }
    return grouped;
  }, [visibleEntries]);

  const expectedShiftsByDate = useMemo(() => {
    const grouped = new Map<string, ExpectedScheduleShift[]>();
    for (const shift of mode === "admin" && dataReadyForMonth ? expectedShifts : []) {
      const dateShifts = grouped.get(shift.scheduled_date) || [];
      dateShifts.push(shift);
      grouped.set(shift.scheduled_date, dateShifts);
    }
    for (const dateShifts of grouped.values()) {
      dateShifts.sort((a, b) => a.start_time.localeCompare(b.start_time) || a.end_time.localeCompare(b.end_time));
    }
    return grouped;
  }, [dataReadyForMonth, expectedShifts, mode]);
  const openExpectedShifts = useMemo(
    () => mode === "admin" && dataReadyForMonth ? expectedShifts.filter((shift) => !shift.filled) : [],
    [dataReadyForMonth, expectedShifts, mode],
  );
  const coveredExpectedShiftCount = mode === "admin" && dataReadyForMonth
    ? expectedShifts.filter((shift) => shift.filled).length
    : 0;

  const calendarDays = useMemo(() => monthDays(month), [month]);
  const [monthYear, monthNumber] = month.split("-").map(Number);
  const firstDateOfMonth = `${month}-01`;
  const lastDateOfMonth = `${month}-${String(new Date(monthYear, monthNumber, 0).getDate()).padStart(2, "0")}`;
  const selectedEntries = selectedDate ? entriesByDate.get(selectedDate) || [] : [];
  const recurrenceCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      if (entry.recurrence_group_id) {
        counts.set(entry.recurrence_group_id, (counts.get(entry.recurrence_group_id) || 0) + 1);
      }
    }
    return counts;
  }, [entries]);
  const unlinkedPatternCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of entries) {
      if (!entry.recurrence_group_id) {
        const key = unlinkedSchedulePatternKey(entry);
        counts.set(key, (counts.get(key) || 0) + 1);
      }
    }
    return counts;
  }, [entries]);
  const selectedExpectedShifts = selectedDate
    ? (expectedShiftsByDate.get(selectedDate) || []).filter((shift) => !shift.filled)
    : [];
  const loading = loadedMonth !== month || retrying;
  const visibleLoadError = loadErrorMonth === month ? loadError : null;
  const eligibleProfessionals = draft
    ? professionals.filter((professional) => isProfessionalEligible(professional, draft.scheduled_date))
    : [];
  const recurrencePreview = useMemo(() => {
    if (!recurrenceEnabled || !draft || !recurrenceDraft || editingId) return null;
    const datesInMonth = monthDays(recurrenceDraft.month).filter((day) => day.inMonth);
    const firstDate = datesInMonth[0]?.key;
    const lastDate = datesInMonth.at(-1)?.key;
    if (!firstDate || !lastDate) return { error: "Selecione um mês válido para a repetição." };
    return generateScheduleRecurrence({
      start_date: firstDate,
      end_date: lastDate,
      pattern: "custom_dates",
      dates: recurrenceDraft.dates,
    });
  }, [draft, editingId, recurrenceDraft, recurrenceEnabled]);

  function changeRecurrenceMonth(value: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    setRecurrenceDraft({ month: value, dates: [] });
    setDraft((current) => current ? { ...current, scheduled_date: `${value}-01` } : current);
  }

  function toggleRecurrenceDate(date: string, checked: boolean) {
    const currentDates = recurrenceDraft?.dates || [];
    const nextDates = checked
      ? [...new Set([...currentDates, date])].sort()
      : currentDates.filter((selectedDate) => selectedDate !== date);
    setRecurrenceDraft((current) => current ? { ...current, dates: nextDates } : current);
    if (nextDates.length > 0) {
      setDraft((current) => current ? { ...current, scheduled_date: nextDates[0] } : current);
    }
  }

  function changeMonth(value: string) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(value)) return;
    setSelectedDate(null);
    setMobileDatePicker("");
    setDraft(null);
    setMonth(value);
  }

  function moveMonth(amount: number) {
    const [year, monthNumber] = month.split("-").map(Number);
    const target = new Date(year, monthNumber - 1 + amount, 1);
    changeMonth(`${target.getFullYear()}-${String(target.getMonth() + 1).padStart(2, "0")}`);
  }

  async function refreshSchedule() {
    setRetrying(true);
    setLoadError(null);
    setLoadErrorMonth(null);
    try {
      const result = await fetchSchedule();
      setEntries(result.entries);
      setProfessionals(result.professionals);
      setExpectedShifts(result.expected_shifts || []);
      setContractShiftsAvailable(result.contract_shifts_available !== false);
      setLoadError(result.error || null);
      setLoadErrorMonth(result.error ? month : null);
      setLoadedMonth(month);
      return !result.error;
    } catch (error) {
      setEntries([]);
      setProfessionals([]);
      setExpectedShifts([]);
      setContractShiftsAvailable(false);
      setLoadError(getErrorMessage(error, "Não foi possível carregar as escalas. Verifique a conexão e tente novamente."));
      setLoadErrorMonth(month);
      setLoadedMonth(month);
      return false;
    } finally {
      setRetrying(false);
    }
  }

  function clearDialogState() {
    setSelectedDate(null);
    setMobileDatePicker("");
    setDraft(null);
    setRecurrenceEnabled(false);
    setRecurrenceDraft(null);
    setEditingId(null);
    setDeleteTargetId(null);
    setMutationError(null);
    setMutationMessage(null);
  }

  function closeDialog() {
    const dialog = dialogRef.current;
    if (dialog?.open) dialog.close();
    else clearDialogState();
  }

  function startCreate() {
    if (!selectedDate) return;
    setDraft({ caregiver_user_id: "", scheduled_date: selectedDate, start_time: "08:00", end_time: "20:00", ends_next_day: false, payroll_amount_override: "" });
    setRecurrenceEnabled(false);
    setRecurrenceDraft(newRecurrenceDraft(selectedDate));
    setEditingId(null);
    setDeleteTargetId(null);
    setMutationError(null);
    setMutationMessage(null);
  }

  function startCreateForExpected(shift: ExpectedScheduleShift) {
    setDraft({
      caregiver_user_id: "",
      scheduled_date: shift.scheduled_date,
      start_time: shift.start_time,
      end_time: shift.end_time,
      ends_next_day: shift.ends_next_day,
      payroll_amount_override: "",
    });
    setRecurrenceEnabled(false);
    setRecurrenceDraft(null);
    setEditingId(null);
    setDeleteTargetId(null);
    setMutationError(null);
    setMutationMessage(null);
  }

  function startEdit(entry: ScheduleEntry) {
    setDraft({
      caregiver_user_id: entry.caregiver_user_id,
      scheduled_date: entry.scheduled_date,
      start_time: formatTime(entry.start_time),
      end_time: formatTime(entry.end_time),
      ends_next_day: entry.ends_next_day,
      payroll_amount_override: entry.payroll_amount_override_cents
        ? (entry.payroll_amount_override_cents / 100).toFixed(2)
        : "",
    });
    setRecurrenceEnabled(false);
    setRecurrenceDraft(null);
    setEditingId(entry.id);
    setDeleteTargetId(null);
    setMutationError(null);
    setMutationMessage(null);
  }

  async function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft || mode !== "admin" || !patientId) return;
    setMutationError(null);
    setMutationMessage(null);

    const selectedProfessional = eligibleProfessionals.find((professional) => professional.user_id === draft.caregiver_user_id);
    const startMinutes = timeToMinutes(draft.start_time);
    const endMinutes = timeToMinutes(draft.end_time);

    if (!draft.scheduled_date) {
      setMutationError("Informe a data do plantão.");
      return;
    }
    if (!selectedProfessional) {
      setMutationError("Selecione um profissional vinculado e disponível na data escolhida.");
      return;
    }
    if (startMinutes === null || endMinutes === null) {
      setMutationError("Informe horários válidos entre 00:00 e 23:59.");
      return;
    }
    if (draft.ends_next_day && endMinutes > startMinutes) {
      setMutationError("Para terminar no dia seguinte, a hora final deve ser igual ou anterior à hora de início.");
      return;
    }
    if (!draft.ends_next_day && endMinutes <= startMinutes) {
      setMutationError("A hora de término precisa ser posterior à hora de início. Para terminar no dia seguinte, marque essa opção.");
      return;
    }
    if (recurrenceEnabled && !editingId && recurrencePreview && "error" in recurrencePreview) {
      setMutationError(recurrencePreview.error);
      return;
    }

    const payload = {
      patient_id: patientId,
      caregiver_user_id: draft.caregiver_user_id,
      start_time: draft.start_time,
      end_time: draft.end_time,
      ends_next_day: draft.ends_next_day,
    };
    const isRecurring = recurrenceEnabled && !editingId && recurrenceDraft !== null;
    const requestPayload = isRecurring
      ? {
          ...payload,
          month: recurrenceDraft.month,
          dates: recurrenceDraft.dates,
        }
      : {
          ...payload,
          scheduled_date: draft.scheduled_date,
          ...(canManagePayroll ? { payroll_amount_override: draft.payroll_amount_override } : {}),
        };

    setSaving(true);
    try {
      const response = await fetch(
        editingId
          ? `/api/admin/schedules/${encodeURIComponent(editingId)}`
          : isRecurring
            ? "/api/admin/schedules/recurring"
            : "/api/admin/schedules",
        {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestPayload),
        },
      );
      const result = await response.json().catch(() => null) as { error?: string; created_count?: number } | null;
      if (!response.ok) throw new Error(result?.error || "Não foi possível salvar a escala. Verifique os dados e tente novamente.");

      const refreshed = await refreshSchedule();
      setDraft(null);
      setRecurrenceEnabled(false);
      setRecurrenceDraft(null);
      setEditingId(null);
      setDeleteTargetId(null);
      const successMessage = isRecurring && result?.created_count
        ? `${result.created_count} ${result.created_count === 1 ? "plantão recorrente foi aplicado" : "plantões recorrentes foram aplicados"}.`
        : "Escala salva com sucesso.";
      setMutationMessage(refreshed ? successMessage : `${successMessage} Atualize a página para carregar os dados mais recentes.`);
    } catch (error) {
      setMutationError(getErrorMessage(error, "Não foi possível salvar a escala. Verifique a conexão e tente novamente."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteSchedule(entry: ScheduleEntry, scope: "single" | "series" = "single") {
    setMutationError(null);
    setMutationMessage(null);
    setSaving(true);
    try {
      const response = await fetch(`/api/admin/schedules/${encodeURIComponent(entry.id)}`, {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ scope }),
      });
      const result = await response.json().catch(() => null) as { error?: string; deleted_count?: number } | null;
      if (!response.ok) throw new Error(result?.error || "Não foi possível remover a escala. Tente novamente.");
      const refreshed = await refreshSchedule();
      setDeleteTargetId(null);
      const successMessage = scope === "series"
        ? entry.recurrence_group_id
          ? `${result?.deleted_count || 0} plantões da repetição foram removidos.`
          : `${result?.deleted_count || 0} plantões do mesmo horário neste mês foram removidos.`
        : "Escala removida.";
      setMutationMessage(refreshed ? successMessage : `${successMessage} Atualize a página para carregar os dados mais recentes.`);
    } catch (error) {
      setMutationError(getErrorMessage(error, "Não foi possível remover a escala. Verifique a conexão e tente novamente."));
    } finally {
      setSaving(false);
    }
  }

  function openDay(date: string) {
    setMutationError(null);
    setMutationMessage(null);
    setDraft(null);
    setEditingId(null);
    setDeleteTargetId(null);
    setSelectedDate(date);
  }

  return (
    <section className="space-y-4" aria-label={mode === "admin" ? `Calendário de escalas de ${patientName}` : "Calendário das minhas escalas"}>
      <div className="flex flex-col gap-4 rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:flex-row sm:items-end sm:justify-between sm:p-5">
        <div className="min-w-0">
          <p className="text-sm font-semibold text-[var(--foreground)]">Mês de consulta</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => moveMonth(-1)} aria-label="Ver mês anterior" className="min-h-11 min-w-11 rounded-xl border border-[var(--border)] bg-white text-lg text-[var(--brand)] hover:bg-[var(--brand-light)]">‹</button>
            <button type="button" onClick={() => moveMonth(1)} aria-label="Ver próximo mês" className="min-h-11 min-w-11 rounded-xl border border-[var(--border)] bg-white text-lg text-[var(--brand)] hover:bg-[var(--brand-light)]">›</button>
            <button type="button" onClick={() => changeMonth((() => {
              const now = new Date();
              return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
            })())} className="min-h-11 rounded-xl border border-[var(--border)] bg-white px-3 text-sm font-medium text-[var(--foreground)] hover:bg-[var(--brand-light)]">
              Mês atual
            </button>
            <label htmlFor={monthInputId} className="sr-only">Selecionar mês</label>
            <input
              id={monthInputId}
              type="month"
              value={month}
              onChange={(event) => changeMonth(event.target.value)}
              className="min-h-11 min-w-0 rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm text-[var(--foreground)]"
            />
          </div>
        </div>
        <div className="flex min-w-0 flex-col gap-1 sm:items-end">
          <p className="text-xl font-semibold text-[var(--foreground)]">{formatMonth(month)}</p>
          {mode === "professional" && patients.length > 1 && (
            <div className="w-full sm:w-auto">
              <label htmlFor={patientFilterId} className="sr-only">Filtrar escalas por paciente</label>
              <select
                id={patientFilterId}
                value={patientFilter}
                onChange={(event) => setPatientFilter(event.target.value)}
                className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm text-[var(--foreground)] sm:max-w-xs"
              >
                <option value="todos">Todos os meus pacientes</option>
                {patients.map((patient) => <option key={patient.id} value={patient.id}>{patient.name}</option>)}
              </select>
            </div>
          )}
        </div>
      </div>

      {visibleLoadError && (
        <div role="alert" className="flex flex-col gap-3 rounded-xl border border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] p-4 text-sm text-[var(--status-critical)] sm:flex-row sm:items-center sm:justify-between">
          <p>{visibleLoadError}</p>
          <button type="button" onClick={() => void refreshSchedule()} className="min-h-11 shrink-0 rounded-lg border border-[var(--status-critical)]/30 bg-white px-4 font-semibold hover:bg-[var(--status-critical-bg)]">Tentar novamente</button>
        </div>
      )}

      {mode === "admin" && !contractShiftsAvailable && !loading && !visibleLoadError && (
        <p role="status" className="rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          Os turnos previstos aparecerão depois que a migration de tarifas por turno for aplicada ao banco.
        </p>
      )}

      <p role="status" aria-live="polite" className="min-h-5 text-sm text-[var(--muted)]">
        {loading ? "Carregando escalas…" : `${visibleEntries.length} ${visibleEntries.length === 1 ? "plantão escalado" : "plantões escalados"} neste mês${mode === "admin" && expectedShifts.length > 0 ? ` · ${coveredExpectedShiftCount}/${expectedShifts.length} turnos contratados preenchidos · ${openExpectedShifts.length} sem profissional` : ""}`}
      </p>

      <div className="hidden overflow-hidden rounded-2xl border border-[var(--border-strong)] bg-[var(--surface)] sm:block">
        <table className="w-full table-fixed border-collapse" aria-label={`Calendário mensal de escalas: ${formatMonth(month)}`}>
          <thead>
            <tr>
              {WEEKDAYS.map((weekday) => (
                <th key={weekday} scope="col" className="border-b border-r border-[var(--border)] bg-[var(--surface-soft)] px-0.5 py-2 text-center text-[0.62rem] font-semibold text-[var(--muted)] last:border-r-0 sm:px-2 sm:py-3 sm:text-xs">
                  <span className="sm:hidden" aria-hidden="true">{weekday.slice(0, 1)}</span>
                  <span className="hidden sm:inline">{weekday}</span>
                  <span className="sr-only sm:hidden">{weekday}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: 6 }, (_, weekIndex) => (
              <tr key={weekIndex}>
                {calendarDays.slice(weekIndex * 7, weekIndex * 7 + 7).map(({ date, key, inMonth }) => {
                  const dayEntries = entriesByDate.get(key) || [];
                  const dayExpected = (expectedShiftsByDate.get(key) || []).filter((shift) => !shift.filled);
                  const isToday = key === dateKey(new Date());
                  const spokenEntries = dayEntries.map((entry) => `${shiftDisplayName(entry, mode, patientNames)} às ${formatTime(entry.start_time)}`);
                  const spokenPending = dayExpected.map((shift) => `sem profissional às ${formatTime(shift.start_time)}`);
                  const spokenLabel = `${formatLongDate(key)}${spokenEntries.length ? `: ${spokenEntries.join("; ")}` : ", sem plantões escalados"}${spokenPending.length ? `; ${spokenPending.join("; ")}` : ""}`;
                  return (
                    <td key={key} className={`border-b border-r border-[var(--border)] p-0 align-top last:border-r-0 ${weekIndex === 5 ? "border-b-0" : ""} ${inMonth ? "bg-white" : "bg-[var(--surface-soft)]/70"}`}>
                      {inMonth ? (
                        <button
                          type="button"
                          disabled={loading}
                          onClick={() => openDay(key)}
                          aria-label={spokenLabel}
                          aria-current={isToday ? "date" : undefined}
                          className={`flex min-h-[4.65rem] w-full flex-col items-stretch gap-1 p-1 text-left hover:bg-[var(--brand-light)] focus-visible:relative focus-visible:z-10 disabled:cursor-wait disabled:opacity-70 sm:min-h-28 sm:gap-1.5 sm:p-2 ${selectedDate === key ? "bg-[var(--brand-light)]" : ""}`}
                        >
                          <span className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[0.65rem] font-medium sm:h-6 sm:w-6 sm:text-xs ${isToday ? "bg-[var(--brand)] text-white" : "text-[var(--foreground)]"}`}>
                            {date.getDate()}
                          </span>
                          {dayEntries.map((entry) => (
                            <span key={entry.id} title={`${shiftDisplayName(entry, mode, patientNames)} · ${formatTime(entry.start_time)}–${formatTime(entry.end_time)}`} className="block max-w-full whitespace-normal break-words rounded-md bg-[var(--brand-light)] px-1 py-1 text-[0.58rem] font-medium leading-snug text-[var(--brand-dark)] sm:px-1.5 sm:text-[0.68rem]">
                              {shiftDisplayName(entry, mode, patientNames)} · {formatTime(entry.start_time)}
                            </span>
                          ))}
                          {dayExpected.map((shift) => (
                            <span key={`${shift.contract_shift_id}-${shift.scheduled_date}`} title={`Horário contratado ${formatTime(shift.start_time)}–${formatTime(shift.end_time)}`} className="block max-w-full whitespace-normal break-words rounded-md bg-amber-100 px-1 py-1 text-[0.58rem] font-semibold leading-snug text-amber-900 sm:px-1.5 sm:text-[0.68rem]">
                              Sem profissional · {formatTime(shift.start_time)}
                            </span>
                          ))}
                        </button>
                      ) : (
                        <span aria-hidden="true" className="flex min-h-[4.65rem] items-start p-1 text-[0.65rem] text-[var(--muted-2)] sm:min-h-28 sm:p-2 sm:text-xs">
                          {date.getDate()}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="sm:hidden">
        <label className="block text-sm font-medium text-[var(--foreground)]">
          Escolher dia para ver ou montar escala
          <input
            type="date"
            min={firstDateOfMonth}
            max={lastDateOfMonth}
            value={mobileDatePicker}
            disabled={loading}
            onChange={(event) => {
              setMobileDatePicker(event.target.value);
              if (event.target.value) openDay(event.target.value);
            }}
            className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm"
          />
        </label>
      </div>

      <section className="space-y-3 sm:hidden" aria-label={`Lista mensal de escalas: ${formatMonth(month)}`}>
        {calendarDays.filter(({ inMonth, key }) => inMonth && ((entriesByDate.get(key)?.length || 0) > 0 || (expectedShiftsByDate.get(key)?.some((shift) => !shift.filled) || false))).map(({ key }) => {
          const dayEntries = entriesByDate.get(key) || [];
          const dayExpected = (expectedShiftsByDate.get(key) || []).filter((shift) => !shift.filled);
          return (
            <article key={key} className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-semibold text-[var(--foreground)]">{capitalize(formatLongDate(key))}</h3>
                  <p className="mt-0.5 text-xs text-[var(--muted)]">
                    {dayEntries.length} {dayEntries.length === 1 ? "profissional escalado" : "profissionais escalados"}
                    {dayExpected.length > 0 ? ` · ${dayExpected.length} sem profissional` : ""}
                  </p>
                </div>
                <button type="button" onClick={() => openDay(key)} className="min-h-10 shrink-0 rounded-lg px-2 text-sm font-semibold text-[var(--brand)] underline underline-offset-2">
                  Ver dia
                </button>
              </div>
              {dayEntries.length > 0 && (
                <ul className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
                  {dayEntries.map((entry) => (
                    <li key={entry.id} className="flex flex-col gap-0.5 rounded-lg bg-[var(--brand-light)] px-3 py-2 text-sm">
                      <span className="break-words font-semibold text-[var(--brand-dark)]">{shiftDisplayName(entry, mode, patientNames)}</span>
                      <span className="text-[var(--muted)]">{formatTime(entry.start_time)}–{formatTime(entry.end_time)}{entry.ends_next_day ? " (dia seguinte)" : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
              {dayExpected.length > 0 && (
                <ul className="mt-3 space-y-2 border-t border-[var(--border)] pt-3">
                  {dayExpected.map((shift) => (
                    <li key={`${shift.contract_shift_id}-${shift.scheduled_date}`} className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-950">
                      <span className="block font-semibold">Sem profissional</span>
                      <span className="mt-0.5 block">{formatTime(shift.start_time)}–{formatTime(shift.end_time)}{shift.ends_next_day ? " (dia seguinte)" : ""}</span>
                    </li>
                  ))}
                </ul>
              )}
            </article>
          );
        })}
      </section>

      {!loading && visibleEntries.length === 0 && openExpectedShifts.length === 0 && !visibleLoadError && (
        <p className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-4 text-sm text-[var(--muted)]">
          {mode === "admin"
            ? "Nenhum profissional está escalado neste mês. Selecione um dia no calendário ou no campo de data para consultar ou adicionar um plantão."
            : "Nenhum plantão aparece neste mês. Se esperava encontrar uma escala, fale com a administração."}
        </p>
      )}

      <dialog
        ref={dialogRef}
        aria-labelledby="schedule-day-title"
        onClose={clearDialogState}
        onClick={(event) => { if (event.target === event.currentTarget) closeDialog(); }}
        className="m-auto max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-0 text-[var(--foreground)] shadow-2xl backdrop:bg-black/45"
      >
        {selectedDate && (
          <div className="p-4 sm:p-6">
            <header className="flex items-start justify-between gap-3 border-b border-[var(--border)] pb-4">
              <div className="min-w-0">
                <p className="eyebrow">{mode === "admin" ? "Escala do dia" : "Meus plantões"}</p>
                <h3 id="schedule-day-title" className="mt-1 break-words text-lg font-semibold sm:text-xl">{capitalize(formatLongDate(selectedDate))}</h3>
              </div>
              <button type="button" onClick={closeDialog} className="min-h-11 shrink-0 rounded-xl border border-[var(--border)] px-3 text-sm font-medium text-[var(--muted)] hover:bg-[var(--surface-soft)]">
                Fechar
              </button>
            </header>

            {mode === "admin" ? (
              <div className="mt-5 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <h4 className="text-base font-semibold">Profissionais escalados</h4>
                  {!draft && (
                    <button type="button" onClick={startCreate} disabled={saving} className="min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-dark)] disabled:opacity-60">
                      Adicionar profissional
                    </button>
                  )}
                </div>

                {selectedExpectedShifts.length > 0 && (
                  <section className="space-y-2" aria-label="Turnos contratados sem profissional">
                    <h5 className="text-sm font-semibold text-amber-950">Turnos contratados sem profissional</h5>
                    {selectedExpectedShifts.map((shift) => (
                      <article key={shift.contract_shift_id} className="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:flex-row sm:items-center sm:justify-between">
                        <div>
                          <p className="font-medium text-amber-950">Horário contratado</p>
                          <p className="mt-0.5 text-sm text-amber-900">
                            {formatTime(shift.start_time)}–{formatTime(shift.end_time)}{shift.ends_next_day ? " (dia seguinte)" : ""}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => startCreateForExpected(shift)}
                          disabled={saving}
                          className="min-h-10 shrink-0 rounded-lg bg-[var(--brand)] px-3 text-sm font-semibold text-white hover:bg-[var(--brand-dark)] disabled:opacity-60"
                        >
                          Atribuir profissional
                        </button>
                      </article>
                    ))}
                  </section>
                )}

                {selectedEntries.length === 0 && selectedExpectedShifts.length === 0 && !draft && (
                  <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-sm text-[var(--muted)]">
                    Nenhum profissional escalado para esta data. Você pode adicionar um plantão.
                  </p>
                )}

                {selectedEntries.map((entry) => {
                  const matchingCount = entry.recurrence_group_id
                    ? recurrenceCounts.get(entry.recurrence_group_id) || 0
                    : unlinkedPatternCounts.get(unlinkedSchedulePatternKey(entry)) || 0;
                  const hasMultipleMatches = matchingCount > 1;
                  return (
                  <article key={entry.id} className="rounded-xl border border-[var(--border)] bg-white p-4">
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                      <div className="min-w-0">
                        <h5 className="break-words font-semibold text-[var(--foreground)]">{entry.professional_name || "Profissional"}</h5>
                        <p className="mt-1 text-sm text-[var(--muted)]">Função: {PROFESSION_LABELS[entry.profession] || "Profissional"}</p>
                        <p className="text-sm text-[var(--muted)]">Horário: {formatShiftTime(entry)}</p>
                        {mode === "admin" && entry.payroll_rate_status === "valor_pendente" && (
                          <p className="mt-2 inline-flex rounded-full bg-amber-100 px-2.5 py-1 text-xs font-semibold text-amber-900">
                            Valor pendente
                          </p>
                        )}
                        {entry.professional_phone && (
                          <a href={`tel:${entry.professional_phone.replace(/[^\d+]/g, "")}`} className="mt-1 inline-flex min-h-10 items-center text-sm font-medium text-[var(--brand)] underline underline-offset-2">
                            Telefone: {entry.professional_phone}
                          </a>
                        )}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <button type="button" onClick={() => startEdit(entry)} disabled={saving} className="min-h-10 rounded-lg border border-[var(--border-strong)] px-3 text-sm font-medium text-[var(--brand)] hover:bg-[var(--brand-light)] disabled:opacity-60">
                          Editar escala
                        </button>
                        <button type="button" onClick={() => { setDeleteTargetId(entry.id); setDraft(null); setEditingId(null); setMutationError(null); setMutationMessage(null); }} disabled={saving} className="min-h-10 rounded-lg border border-[var(--status-critical)]/40 px-3 text-sm font-medium text-[var(--status-critical)] hover:bg-[var(--status-critical-bg)] disabled:opacity-60">
                          Remover da escala
                        </button>
                      </div>
                    </div>
                    {deleteTargetId === entry.id && (
                      <div className="mt-4 rounded-lg border border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] p-3" role="group" aria-label={`Confirmação para remover ${entry.professional_name || "profissional"} da escala`}>
                        <p className="text-sm font-medium text-[var(--foreground)]">
                          {entry.recurrence_group_id && hasMultipleMatches
                            ? "Este plantão faz parte de uma repetição. O que deseja remover?"
                            : hasMultipleMatches
                              ? "Há outros plantões deste profissional no mesmo horário neste mês. O que deseja remover?"
                            : "Remover este plantão da escala?"}
                        </p>
                        <p className="mt-1 text-sm text-[var(--muted)]">
                          {entry.recurrence_group_id && hasMultipleMatches
                            ? `A repetição tem ${matchingCount} ocorrências neste mês.`
                            : hasMultipleMatches
                              ? `Encontramos ${matchingCount} plantões deste profissional, neste paciente e no mesmo horário em ${formatMonth(month)}.`
                            : "A ação excluirá este horário deste paciente."}
                        </p>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {hasMultipleMatches && (
                            <button type="button" onClick={() => void deleteSchedule(entry, "series")} disabled={saving} className="min-h-10 rounded-lg bg-[var(--status-critical)] px-3 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-60">
                              {saving ? "Removendo…" : entry.recurrence_group_id
                                ? `Excluir toda a repetição (${matchingCount})`
                                : `Excluir os ${matchingCount} plantões do mesmo horário`}
                            </button>
                          )}
                          <button type="button" onClick={() => void deleteSchedule(entry)} disabled={saving} className="min-h-10 rounded-lg border border-[var(--status-critical)] px-3 text-sm font-semibold text-[var(--status-critical)] hover:bg-white disabled:opacity-60">
                            {saving ? "Removendo…" : hasMultipleMatches ? "Excluir só este plantão" : "Excluir plantão"}
                          </button>
                          <button type="button" onClick={() => setDeleteTargetId(null)} disabled={saving} className="min-h-10 rounded-lg border border-[var(--border-strong)] bg-white px-3 text-sm font-medium text-[var(--foreground)] disabled:opacity-60">
                            Cancelar
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                  );
                })}

                {draft && (
                  <form onSubmit={saveSchedule} className="space-y-4 rounded-xl border border-[var(--border-strong)] bg-[var(--surface-soft)] p-4" noValidate>
                    <h5 className="font-semibold">{editingId ? "Editar plantão" : "Novo plantão"}</h5>
                    <div className="grid gap-3 sm:grid-cols-2">
                      <label className="text-sm font-medium text-[var(--foreground)] sm:col-span-2">
                        Profissional
                        <select
                          required
                          value={eligibleProfessionals.some((professional) => professional.user_id === draft.caregiver_user_id) ? draft.caregiver_user_id : ""}
                          onChange={(event) => setDraft((current) => current ? { ...current, caregiver_user_id: event.target.value } : current)}
                          className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm"
                        >
                          <option value="">Selecione um profissional</option>
                          {eligibleProfessionals.map((professional) => (
                            <option key={professional.user_id} value={professional.user_id}>
                              {professional.name} · {PROFESSION_LABELS[professional.profession]}
                            </option>
                          ))}
                        </select>
                        {eligibleProfessionals.length === 0 && (
                          <span className="mt-1 block text-xs font-normal text-[var(--muted)]">
                            Não há profissional com vínculo válido nesta data. Verifique as datas do vínculo antes de editar a escala.
                          </span>
                        )}
                      </label>
                      {recurrenceEnabled && !editingId ? (
                        <label className="text-sm font-medium text-[var(--foreground)]">
                          Mês dos plantões
                          <input
                            type="month"
                            required
                            value={recurrenceDraft?.month || draft.scheduled_date.slice(0, 7)}
                            onChange={(event) => changeRecurrenceMonth(event.target.value)}
                            className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm"
                          />
                        </label>
                      ) : (
                        <label className="text-sm font-medium text-[var(--foreground)]">
                          Data
                          <input
                            type="date"
                            required
                            value={draft.scheduled_date}
                            onChange={(event) => {
                              const nextStartDate = event.target.value;
                              setDraft((current) => current ? { ...current, scheduled_date: nextStartDate } : current);
                              setRecurrenceDraft(newRecurrenceDraft(nextStartDate));
                            }}
                            className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm"
                          />
                        </label>
                      )}
                      <label className="text-sm font-medium text-[var(--foreground)]">
                        Hora de início
                        <input
                          type="time"
                          required
                          value={draft.start_time}
                          onChange={(event) => setDraft((current) => current ? { ...current, start_time: event.target.value } : current)}
                          className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm"
                        />
                      </label>
                      <label className="text-sm font-medium text-[var(--foreground)] sm:col-span-2">
                        Hora de término
                        <input
                          type="time"
                          required
                          value={draft.end_time}
                          onChange={(event) => setDraft((current) => current ? { ...current, end_time: event.target.value } : current)}
                          className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm sm:max-w-xs"
                        />
                      </label>
                    </div>
                    <label className="flex min-h-11 items-center gap-2 text-sm text-[var(--foreground)]">
                      <input
                        type="checkbox"
                        checked={draft.ends_next_day}
                        onChange={(event) => setDraft((current) => current ? { ...current, ends_next_day: event.target.checked } : current)}
                        className="h-4 w-4 accent-[var(--brand)]"
                      />
                      O horário termina no dia seguinte
                    </label>
                        {canManagePayroll && (!recurrenceEnabled || Boolean(editingId)) && (
                      <label className="block text-sm font-medium text-[var(--foreground)]">
                        Valor deste plantão, se diferente do padrão da família (R$)
                        <input
                          type="number"
                          min="0.01"
                          max="1000000"
                          step="0.01"
                          inputMode="decimal"
                          value={draft.payroll_amount_override}
                          onChange={(event) => setDraft((current) => current
                            ? { ...current, payroll_amount_override: event.target.value }
                            : current)}
                          placeholder="Informe somente se houver exceção"
                          className="mt-1.5 min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm sm:max-w-xs"
                          disabled={saving}
                          aria-describedby="schedule-payroll-override-help"
                        />
                          <span id="schedule-payroll-override-help" className="mt-1.5 block text-xs font-normal text-[var(--muted)]">
                          Preencha somente se este plantão tiver valor diferente da tarifa configurada para esse paciente e horário na família. O valor é o mesmo para qualquer profissão. Em branco, a tarifa contratada é mantida; a exceção vale só para esta escala e atualiza o Financeiro.
                        </span>
                      </label>
                    )}
                    {!editingId && (
                      <section className="space-y-3 rounded-xl border border-[var(--border)] bg-white p-3 sm:p-4" aria-label="Recorrência do plantão">
                        <label className="flex min-h-11 items-center gap-3 text-sm font-semibold text-[var(--foreground)]">
                          <input
                            type="checkbox"
                            checked={recurrenceEnabled}
                            onChange={(event) => {
                              const enabled = event.target.checked;
                              setRecurrenceEnabled(enabled);
                              if (enabled && draft) {
                                setRecurrenceDraft((current) => current ?? newRecurrenceDraft(draft.scheduled_date));
                              }
                            }}
                            className="h-4 w-4 accent-[var(--brand)]"
                          />
                          Repetir este plantão
                        </label>
                        {recurrenceEnabled && recurrenceDraft && (
                          <div className="space-y-4 border-t border-[var(--border)] pt-4">
                            <p className="text-sm text-[var(--muted)]">
                              Marque somente os dias deste mês em que o profissional fará este plantão. Confira as datas antes de aplicar.
                            </p>
                            <fieldset className="space-y-2">
                              <legend className="text-sm font-medium text-[var(--foreground)]">Dias do mês · {formatMonth(recurrenceDraft.month)}</legend>
                              <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Selecione as datas dos plantões">
                                {WEEKDAYS.map((weekday) => (
                                  <span key={weekday} className="pb-1 text-center text-xs font-medium text-[var(--muted)]">{weekday}</span>
                                ))}
                                {monthDays(recurrenceDraft.month).map(({ date, key, inMonth }) => {
                                  if (!inMonth) return <span key={key} aria-hidden="true" className="min-h-10" />;
                                  const selected = recurrenceDraft.dates.includes(key);
                                  return (
                                    <button
                                      key={key}
                                      type="button"
                                      aria-pressed={selected}
                                      aria-label={`${formatLongDate(key)}${selected ? ', selecionado' : ''}`}
                                      onClick={() => toggleRecurrenceDate(key, !selected)}
                                      className={`min-h-10 rounded-lg border text-sm font-medium transition-colors ${selected ? 'border-[var(--brand)] bg-[var(--brand)] text-white' : 'border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:border-[var(--brand)] hover:bg-[var(--brand-light)]'}`}
                                    >
                                      {date.getDate()}
                                    </button>
                                  );
                                })}
                              </div>
                              <p className="text-xs text-[var(--muted)]" aria-live="polite">
                                {recurrenceDraft.dates.length} {recurrenceDraft.dates.length === 1 ? "data selecionada" : "datas selecionadas"}.
                              </p>
                            </fieldset>

                            <div className="rounded-lg border border-[var(--border)] bg-[var(--surface-soft)] p-3 text-sm" role="status" aria-live="polite">
                              <h6 className="font-semibold text-[var(--foreground)]">Prévia da recorrência</h6>
                              {recurrencePreview && "error" in recurrencePreview ? (
                                <p className="mt-1 text-[var(--status-critical)]">{recurrencePreview.error}</p>
                              ) : recurrencePreview && "dates" in recurrencePreview ? (
                                <>
                                  <p className="mt-1 font-medium text-[var(--foreground)]">
                                    {recurrencePreview.dates.length} {recurrencePreview.dates.length === 1 ? "plantão será" : "plantões serão"} criados.
                                  </p>
                                  <p className="mt-1 text-[var(--muted)]">Datas selecionadas: {recurrencePreview.dates.map((date) => date.slice(-2)).join(", ")}/{recurrenceDraft.month.slice(5, 7)}.</p>
                                  {recurrencePreview.dates.some((date) => date < dateKey(new Date())) && (
                                    <p className="mt-1 text-amber-800">A seleção inclui datas anteriores a hoje; confira o impacto nos pagamentos do mês.</p>
                                  )}
                                </>
                              ) : null}
                            </div>
                          </div>
                        )}
                      </section>
                    )}
                    {mutationError && <p role="alert" className="rounded-lg bg-[var(--status-critical-bg)] p-3 text-sm text-[var(--status-critical)]">{mutationError}</p>}
                    <div className="flex flex-wrap gap-2">
                      <button type="submit" disabled={saving} className="min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-dark)] disabled:cursor-wait disabled:opacity-60">
                        {saving ? "Salvando…" : editingId ? "Salvar alterações" : recurrenceEnabled ? "Aplicar recorrência" : "Adicionar à escala"}
                      </button>
                      <button type="button" disabled={saving} onClick={() => { setDraft(null); setEditingId(null); setMutationError(null); }} className="min-h-11 rounded-xl border border-[var(--border-strong)] bg-white px-4 text-sm font-medium text-[var(--foreground)] disabled:opacity-60">
                        Cancelar
                      </button>
                    </div>
                  </form>
                )}

                {mutationMessage && <p role="status" aria-live="polite" className="rounded-lg bg-[var(--accent-light)] p-3 text-sm font-medium text-[var(--accent-dark)]">{mutationMessage}</p>}
                {mutationError && !draft && <p role="alert" className="rounded-lg bg-[var(--status-critical-bg)] p-3 text-sm text-[var(--status-critical)]">{mutationError}</p>}
              </div>
            ) : (
              <div className="mt-5 space-y-3">
                {selectedEntries.length === 0 ? (
                  <p className="rounded-xl border border-dashed border-[var(--border-strong)] p-4 text-sm text-[var(--muted)]">
                    Nenhum plantão seu está registrado para esta data.
                  </p>
                ) : selectedEntries.map((entry) => {
                  const ownPatientName = entry.patient_name || patientNames.get(entry.patient_id) || "Paciente";
                  return (
                    <article key={entry.id} className="rounded-xl border border-[var(--border)] bg-white p-4">
                      <h4 className="break-words font-semibold text-[var(--foreground)]">{ownPatientName}</h4>
                      <p className="mt-1 text-sm text-[var(--muted)]">Horário: {formatShiftTime(entry)}</p>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </dialog>
    </section>
  );
}
