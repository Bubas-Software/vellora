"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import type {
  FamilyPatientContractShift,
  FamilyPatientServiceRate,
  Patient,
} from "@/lib/data";
import { PROFESSION_LABELS, WEEKDAYS } from "@/components/schedules/date-utils";

type PatientOption = Pick<Patient, "id" | "name">;
type ShiftDraft = {
  key: string;
  weekdays: number[];
  start_time: string;
  end_time: string;
  ends_next_day: boolean;
  amount: string;
  conflictingLegacyAmounts: boolean;
};
type Drafts = Record<string, ShiftDraft[]>;
type LegacyRate = Pick<FamilyPatientServiceRate, "patient_id" | "profession" | "amount_cents" | "valid_from" | "valid_to">;

const inputClassName =
  "min-h-11 w-full rounded-xl border border-[var(--border)] bg-white px-3 py-2 text-sm text-[var(--foreground)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--brand)]";

function newDraft(): ShiftDraft {
  return {
    key: globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`,
    weekdays: [],
    start_time: "08:00",
    end_time: "20:00",
    ends_next_day: false,
    amount: "",
    conflictingLegacyAmounts: false,
  };
}

function shiftsForMonth(shifts: FamilyPatientContractShift[], patientId: string, month: string): ShiftDraft[] {
  const start = `${month}-01`;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  const activeShifts = shifts
    .filter((shift) => shift.patient_id === patientId
      && shift.valid_from <= end
      && (shift.valid_to === null || shift.valid_to >= start));
  const slotsByInterval = new Map<string, {
    start_time: string;
    end_time: string;
    ends_next_day: boolean;
    days: Map<number, { generic: Set<number>; legacy: Set<number> }>;
  }>();

  for (const shift of activeShifts) {
    const start_time = shift.start_time.slice(0, 5);
    const end_time = shift.end_time.slice(0, 5);
    const intervalKey = `${start_time}|${end_time}|${shift.ends_next_day}`;
    let interval = slotsByInterval.get(intervalKey);
    if (!interval) {
      interval = { start_time, end_time, ends_next_day: shift.ends_next_day, days: new Map() };
      slotsByInterval.set(intervalKey, interval);
    }
    for (const weekday of shift.weekdays) {
      let day = interval.days.get(weekday);
      if (!day) {
        day = { generic: new Set(), legacy: new Set() };
        interval.days.set(weekday, day);
      }
      (shift.profession === null ? day.generic : day.legacy).add(shift.amount_cents);
    }
  }

  const groupedDrafts = new Map<string, ShiftDraft>();
  for (const [intervalKey, interval] of slotsByInterval) {
    for (const [weekday, values] of interval.days) {
      // New profession-independent rates take precedence over role-specific historical rows.
      const amounts = values.generic.size > 0 ? values.generic : values.legacy;
      if (amounts.size === 0) continue;
      const conflictingLegacyAmounts = amounts.size > 1;
      const amountCents = conflictingLegacyAmounts ? null : [...amounts][0];
      const groupKey = `${intervalKey}|${conflictingLegacyAmounts ? "conflict" : amountCents}`;
      let draft = groupedDrafts.get(groupKey);
      if (!draft) {
        draft = {
          key: `${intervalKey}|${groupKey}`,
          weekdays: [],
          start_time: interval.start_time,
          end_time: interval.end_time,
          ends_next_day: interval.ends_next_day,
          amount: amountCents === null ? "" : (amountCents / 100).toFixed(2),
          conflictingLegacyAmounts,
        };
        groupedDrafts.set(groupKey, draft);
      }
      draft.weekdays.push(weekday);
    }
  }
  return [...groupedDrafts.values()].sort((first, second) => first.start_time.localeCompare(second.start_time)
    || first.end_time.localeCompare(second.end_time)
    || first.weekdays[0] - second.weekdays[0]);
}

function rateIsActiveForMonth(rate: LegacyRate, month: string) {
  const start = `${month}-01`;
  const end = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
  return rate.valid_from <= end && (rate.valid_to === null || rate.valid_to >= start);
}

function amountToCents(value: string): number | null {
  if (!value.trim()) return null;
  const normalized = value.trim().replace(",", ".");
  const amount = Number(normalized);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return null;
  return Math.round(amount * 100);
}

export function FamilyPatientContractShiftsManager({
  familyId,
  patients,
  shifts,
  legacyRates,
  today,
  available,
}: {
  familyId: string;
  patients: PatientOption[];
  shifts: FamilyPatientContractShift[];
  legacyRates: LegacyRate[];
  today: string;
  available: boolean;
}) {
  const router = useRouter();
  const currentMonth = today.slice(0, 7);
  const [competenceMonth, setCompetenceMonth] = useState(currentMonth);
  const [drafts, setDrafts] = useState<Drafts>(() => Object.fromEntries(
    patients.map((patient) => [patient.id, shiftsForMonth(shifts, patient.id, currentMonth)]),
  ));
  const [savingPatientId, setSavingPatientId] = useState<string | null>(null);
  const [messageByPatient, setMessageByPatient] = useState<Record<string, string>>({});
  const [errorByPatient, setErrorByPatient] = useState<Record<string, string>>({});
  useEffect(() => {
    setDrafts(Object.fromEntries(
      patients.map((patient) => [patient.id, shiftsForMonth(shifts, patient.id, competenceMonth)]),
    ));
  }, [competenceMonth, patients, shifts]);

  function updateShift(patientId: string, key: string, update: Partial<ShiftDraft>) {
    setDrafts((current) => ({
      ...current,
      [patientId]: (current[patientId] || []).map((shift) => shift.key === key ? { ...shift, ...update } : shift),
    }));
    setMessageByPatient((current) => ({ ...current, [patientId]: "" }));
    setErrorByPatient((current) => ({ ...current, [patientId]: "" }));
  }

  function addShift(patientId: string) {
    setDrafts((current) => ({ ...current, [patientId]: [...(current[patientId] || []), newDraft()] }));
    setErrorByPatient((current) => ({ ...current, [patientId]: "" }));
  }

  function removeShift(patientId: string, key: string) {
    setDrafts((current) => ({
      ...current,
      [patientId]: (current[patientId] || []).filter((shift) => shift.key !== key),
    }));
    setErrorByPatient((current) => ({ ...current, [patientId]: "" }));
  }

  async function submit(event: FormEvent<HTMLFormElement>, patient: PatientOption) {
    event.preventDefault();
    const patientDrafts = drafts[patient.id] || [];
    const payloadShifts: Array<{
      weekdays: number[];
      start_time: string;
      end_time: string;
      ends_next_day: boolean;
      amount_cents: number;
    }> = [];
    const templates = new Set<string>();

    for (const shift of patientDrafts) {
      const weekdays = [...new Set(shift.weekdays)].sort((a, b) => a - b);
      const amountCents = amountToCents(shift.amount);
      if (weekdays.length === 0) {
        setErrorByPatient((current) => ({ ...current, [patient.id]: "Selecione ao menos um dia da semana em cada turno." }));
        return;
      }
      if (!amountCents) {
        setErrorByPatient((current) => ({
          ...current,
          [patient.id]: shift.conflictingLegacyAmounts
            ? "As regras antigas têm valores diferentes para este horário. Defina um único valor para todas as profissões."
            : "Informe um custo válido para cada horário contratado.",
        }));
        return;
      }
      const validRange = shift.ends_next_day
        ? shift.end_time <= shift.start_time
        : shift.end_time > shift.start_time;
      if (!validRange) {
        setErrorByPatient((current) => ({
          ...current,
          [patient.id]: "Confira os horários. Marque o término no dia seguinte para plantões noturnos.",
        }));
        return;
      }
      for (const weekday of weekdays) {
        const template = `${weekday}|${shift.start_time}|${shift.end_time}|${shift.ends_next_day}`;
        if (templates.has(template)) {
          setErrorByPatient((current) => ({
            ...current,
            [patient.id]: "Há regras repetidas para o mesmo dia e horário.",
          }));
          return;
        }
        templates.add(template);
      }
      payloadShifts.push({
        weekdays,
        start_time: shift.start_time,
        end_time: shift.end_time,
        ends_next_day: shift.ends_next_day,
        amount_cents: amountCents,
      });
    }

    if (payloadShifts.length === 0 && !window.confirm(
      "Salvar sem turnos encerrará os valores contratados a partir desta competência. O histórico anterior e pagamentos já feitos serão preservados. Deseja continuar?",
    )) return;

    setSavingPatientId(patient.id);
    setMessageByPatient((current) => ({ ...current, [patient.id]: "" }));
    setErrorByPatient((current) => ({ ...current, [patient.id]: "" }));
    try {
      const response = await fetch(`/api/admin/families/${familyId}/contract-shifts`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          patient_id: patient.id,
          effective_from: `${competenceMonth}-01`,
          shifts: payloadShifts,
        }),
      });
      const result = (await response.json().catch(() => null)) as { error?: string } | null;
      if (!response.ok) throw new Error(result?.error || "Não foi possível salvar os turnos contratados.");

      setMessageByPatient((current) => ({
        ...current,
        [patient.id]: "Turnos salvos. Escalas e pagamentos da competência foram atualizados.",
      }));
      router.refresh();
    } catch (submissionError) {
      setErrorByPatient((current) => ({
        ...current,
        [patient.id]: submissionError instanceof Error
          ? submissionError.message
          : "Não foi possível salvar os turnos. Tente novamente.",
      }));
    } finally {
      setSavingPatientId(null);
    }
  }

  return (
    <section className="mt-8" aria-labelledby="family-contract-shifts-heading">
      <header className="mb-4 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 id="family-contract-shifts-heading" className="text-lg font-semibold text-[var(--foreground)]">
            Plantões contratados e custo por horário
          </h2>
          <p className="mt-1 max-w-3xl text-sm leading-6 text-[var(--muted)]">
            Configure por paciente, dias e horário. O valor será o mesmo para qualquer profissão escalada e valerá para a competência inteira, inclusive plantões que já aconteceram.
          </p>
        </div>
        {patients.length > 0 && (
          <label className="w-full text-sm font-medium text-[var(--muted)] sm:max-w-56">
            Competência da tarifa
            <input
              type="month"
              value={competenceMonth}
              min={currentMonth}
              disabled={!available}
              onChange={(event) => setCompetenceMonth(event.target.value)}
              className={`${inputClassName} mt-1 disabled:cursor-not-allowed disabled:bg-[var(--surface-soft)] disabled:opacity-70`}
            />
          </label>
        )}
      </header>

      {!available && (
        <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm leading-6 text-amber-950">
          A configuração está aguardando a migration no banco. Você poderá salvar as regras depois que ela for aplicada.
        </div>
      )}

      {patients.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-[var(--border-strong)] bg-[var(--surface)] p-5 text-sm text-[var(--muted)]">
          Vincule pacientes a esta família antes de configurar os valores dos serviços.
        </div>
      ) : (
        <div className="space-y-3">
          {patients.map((patient) => {
            const patientDraft = drafts[patient.id] || [];
            const configuredCount = patientDraft.length;
            const saving = savingPatientId === patient.id;
            const activeLegacyRates = legacyRates.filter((rate) => rate.patient_id === patient.id && rateIsActiveForMonth(rate, competenceMonth));
            return (
              <details key={patient.id} className="group rounded-2xl border border-[var(--border)] bg-[var(--surface)] shadow-sm">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden sm:px-5">
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-[var(--foreground)]">{patient.name}</span>
                    <span className="mt-0.5 block text-xs text-[var(--muted)]">
                      {configuredCount ? `${configuredCount} turno${configuredCount === 1 ? "" : "s"} configurado${configuredCount === 1 ? "" : "s"}` : "Nenhum turno configurado"}
                    </span>
                  </span>
                  <span aria-hidden="true" className="text-lg text-[var(--brand)] transition-transform group-open:rotate-180">⌄</span>
                </summary>
                <form onSubmit={(event) => void submit(event, patient)} className="border-t border-[var(--border)] px-4 py-4 sm:px-5">
                  <p className="mb-4 text-sm leading-6 text-[var(--muted)]">
                    Cada regra cria um horário previsto na escala. Qualquer profissional elegível pode preenchê-lo. A despesa é gerada quando alguém é escalado; pagamentos e ajustes manuais são preservados.
                  </p>

                  {patientDraft.some((shift) => shift.conflictingLegacyAmounts && !shift.amount.trim()) && (
                    <div role="status" className="mb-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm leading-6 text-amber-950">
                      As regras antigas tinham valores diferentes entre profissões para o mesmo horário. Escolha um único valor para cada horário sinalizado antes de salvar. O histórico anterior será mantido.
                    </div>
                  )}

                  {activeLegacyRates.length > 0 && (
                    <div className="mb-4 rounded-xl border border-sky-200 bg-sky-50 p-3 text-sm leading-6 text-sky-950">
                      Há tarifas antigas por função ativas nesta competência: {activeLegacyRates.map((rate) =>
                        `${PROFESSION_LABELS[rate.profession]} R$ ${(rate.amount_cents / 100).toLocaleString("pt-BR", { minimumFractionDigits: 2 })}`,
                      ).join(" · ")}. Ao salvar as regras por turno, essas tarifas serão encerradas a partir deste mês; o histórico anterior fica preservado.
                    </div>
                  )}

                  {patientDraft.length === 0 && (
                    <p className="mb-3 rounded-xl border border-dashed border-[var(--border-strong)] p-3 text-sm text-[var(--muted)]">
                      Ainda não há horários configurados para esta competência. Adicione uma regra para cada horário e dias contratados.
                    </p>
                  )}

                  <div className="space-y-4">
                    {patientDraft.map((shift, index) => (
                      <fieldset key={shift.key} className="rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3 sm:p-4">
                        <legend className="sr-only">Regra de horário {index + 1}</legend>
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                          <p className="text-sm font-semibold text-[var(--foreground)]">Horário {index + 1}</p>
                          <button
                            type="button"
                            onClick={() => removeShift(patient.id, shift.key)}
                            disabled={!available || saving}
                            className="min-h-10 rounded-lg border border-[var(--status-critical)]/40 px-3 text-sm font-medium text-[var(--status-critical)] hover:bg-[var(--status-critical-bg)] disabled:opacity-60"
                          >
                            Remover turno
                          </button>
                        </div>

                        <fieldset className="mt-3">
                          <legend className="text-sm font-medium text-[var(--foreground)]">Dias da semana</legend>
                          <div className="mt-2 grid grid-cols-4 gap-2 sm:grid-cols-7">
                            {WEEKDAYS.map((weekday, day) => (
                              <label key={weekday} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-[var(--border)] bg-white px-2 text-sm text-[var(--foreground)]">
                                <input
                                  type="checkbox"
                                  checked={shift.weekdays.includes(day)}
                                  disabled={!available || saving}
                                  onChange={(event) => updateShift(patient.id, shift.key, {
                                    weekdays: event.target.checked
                                      ? [...shift.weekdays, day].sort((a, b) => a - b)
                                      : shift.weekdays.filter((currentDay) => currentDay !== day),
                                  })}
                                  className="h-4 w-4 accent-[var(--brand)]"
                                />
                                {weekday}
                              </label>
                            ))}
                          </div>
                        </fieldset>

                        <div className="mt-3 grid gap-3 sm:grid-cols-3">
                          <label className="text-sm font-medium text-[var(--foreground)]">
                            Início
                            <input
                              type="time"
                              required
                              value={shift.start_time}
                              disabled={!available || saving}
                              onChange={(event) => updateShift(patient.id, shift.key, { start_time: event.target.value })}
                              className={`${inputClassName} mt-1`}
                            />
                          </label>
                          <label className="text-sm font-medium text-[var(--foreground)]">
                            Término
                            <input
                              type="time"
                              required
                              value={shift.end_time}
                              disabled={!available || saving}
                              onChange={(event) => updateShift(patient.id, shift.key, { end_time: event.target.value })}
                              className={`${inputClassName} mt-1`}
                            />
                          </label>
                          <label className="text-sm font-medium text-[var(--foreground)]">
                            Custo do plantão (R$)
                            <input
                              type="number"
                              min="0.01"
                              max="1000000"
                              step="0.01"
                              inputMode="decimal"
                              required
                              value={shift.amount}
                              placeholder={shift.conflictingLegacyAmounts ? "Defina um valor único" : undefined}
                              disabled={!available || saving}
                              onChange={(event) => updateShift(patient.id, shift.key, {
                                amount: event.target.value,
                                conflictingLegacyAmounts: shift.conflictingLegacyAmounts,
                              })}
                              className={`${inputClassName} mt-1`}
                            />
                          </label>
                        </div>
                        <label className="mt-3 flex min-h-10 cursor-pointer items-center gap-2 text-sm text-[var(--foreground)]">
                          <input
                            type="checkbox"
                            checked={shift.ends_next_day}
                            disabled={!available || saving}
                            onChange={(event) => updateShift(patient.id, shift.key, { ends_next_day: event.target.checked })}
                            className="h-4 w-4 accent-[var(--brand)]"
                          />
                          O plantão termina no dia seguinte
                        </label>
                      </fieldset>
                    ))}
                  </div>

                  <div className="mt-4 flex flex-col gap-3 border-t border-[var(--border)] pt-4 sm:flex-row sm:items-center sm:justify-between">
                    <button
                      type="button"
                      onClick={() => addShift(patient.id)}
                      disabled={!available || saving}
                      className="min-h-11 self-start rounded-xl border border-[var(--border-strong)] px-4 text-sm font-semibold text-[var(--brand)] hover:bg-[var(--brand-light)] disabled:opacity-60"
                    >
                      + Adicionar regra de turno
                    </button>
                    <div className="flex flex-col gap-3 sm:items-end">
                      <p role="status" aria-live="polite" className="text-sm text-[var(--status-good)]">{messageByPatient[patient.id] || ""}</p>
                      <button
                        type="submit"
                        disabled={!available || saving || !competenceMonth}
                        className="min-h-11 rounded-xl bg-[var(--brand)] px-4 text-sm font-semibold text-white hover:bg-[var(--brand-dark)] disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        {saving ? "Salvando…" : "Salvar regras deste paciente"}
                      </button>
                    </div>
                  </div>
                  {errorByPatient[patient.id] && (
                    <p role="alert" aria-live="assertive" className="mt-3 text-sm text-[var(--status-critical)]">
                      {errorByPatient[patient.id]}
                    </p>
                  )}
                </form>
              </details>
            );
          })}
        </div>
      )}
    </section>
  );
}
