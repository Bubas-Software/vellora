"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useState } from "react";
import type { ScheduleContractOverview as ScheduleContractOverviewData } from "@/lib/data";
import { currentMonthValue, formatMonth } from "./date-utils";

type OverviewResponse = ScheduleContractOverviewData & { error?: string };

export function ScheduleContractOverview() {
  const monthInputId = useId();
  const [month, setMonth] = useState(currentMonthValue);
  const [data, setData] = useState<ScheduleContractOverviewData | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(`/api/admin/schedules/contract-overview?month=${encodeURIComponent(month)}`, {
      cache: "no-store",
      signal: controller.signal,
    })
      .then(async (response) => {
        const payload = await response.json().catch(() => null) as OverviewResponse | null;
        if (!response.ok || !payload || !Array.isArray(payload.pending_shifts)) {
          throw new Error(payload?.error || "Não foi possível carregar o resumo de escalas.");
        }
        return payload;
      })
      .then((payload) => {
        if (controller.signal.aborted) return;
        setData(payload);
        setLoading(false);
      })
      .catch((loadFailure: unknown) => {
        if (controller.signal.aborted) return;
        setData(null);
        setError(loadFailure instanceof Error ? loadFailure.message : "Não foi possível carregar o resumo de escalas.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [attempt, month]);

  const patientsWithPendingShifts = useMemo(() => {
    if (!data) return [];
    const byPatient = new Map<string, string>();
    for (const shift of data.pending_shifts) {
      byPatient.set(shift.patient_id, shift.patient_name);
    }
    return [...byPatient.entries()]
      .map(([patient_id, patient_name]) => ({ patient_id, patient_name }))
      .sort((first, second) => first.patient_name.localeCompare(second.patient_name, "pt-BR"));
  }, [data]);

  return (
    <section aria-labelledby="schedule-contract-overview-title" className="rounded-2xl border border-[var(--border)] bg-[var(--surface)] p-4 sm:p-5">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Acompanhamento mensal</p>
          <h3 id="schedule-contract-overview-title" className="mt-1 text-lg font-semibold text-[var(--foreground)]">Turnos sem profissional</h3>
          <p className="mt-1 max-w-2xl text-sm text-[var(--muted)]">
            Confira os turnos previstos nos contratos que ainda não têm ninguém escalado.
          </p>
        </div>
        <div className="w-full sm:w-auto sm:min-w-52">
          <label htmlFor={monthInputId} className="mb-1.5 block text-sm font-medium text-[var(--foreground)]">Competência</label>
          <input
            id={monthInputId}
            type="month"
            value={month}
            onChange={(event) => {
              setLoading(true);
              setError(null);
              setMonth(event.target.value);
            }}
            className="min-h-11 w-full rounded-xl border border-[var(--border-strong)] bg-white px-3 text-sm text-[var(--foreground)]"
          />
        </div>
      </div>

      {loading ? (
        <p role="status" className="mt-4 rounded-xl bg-[var(--surface-soft)] p-3 text-sm text-[var(--muted)]">
          Consultando turnos de {formatMonth(month).toLocaleLowerCase("pt-BR")}…
        </p>
      ) : error ? (
        <div role="alert" className="mt-4 flex flex-col gap-3 rounded-xl border border-[var(--status-critical)]/30 bg-[var(--status-critical-bg)] p-3 text-sm text-[var(--status-critical)] sm:flex-row sm:items-center sm:justify-between">
          <p>{error}</p>
          <button type="button" onClick={() => {
            setLoading(true);
            setError(null);
            setAttempt((value) => value + 1);
          }} className="min-h-11 shrink-0 rounded-lg border border-[var(--status-critical)]/30 bg-white px-4 font-semibold hover:bg-[var(--status-critical-bg)]">
            Tentar novamente
          </button>
        </div>
      ) : data?.expected_count === 0 ? (
        <p role="status" className="mt-4 rounded-xl border border-[var(--border)] bg-[var(--surface-soft)] p-3 text-sm text-[var(--muted)]">
          Nenhum turno contratado foi configurado para {formatMonth(month).toLocaleLowerCase("pt-BR")}. Confira as regras de serviço nas famílias.
        </p>
      ) : data?.pending_count === 0 ? (
        <p role="status" className="mt-4 rounded-xl border border-[var(--accent)]/30 bg-[var(--accent-light)] p-3 text-sm font-medium text-[var(--accent-dark)]">
          Todos os {data?.expected_count} turnos contratados de {formatMonth(month).toLocaleLowerCase("pt-BR")} estão cobertos por uma escala.
        </p>
      ) : (
        <p role="status" className="mt-4 rounded-xl border border-amber-300 bg-amber-50 p-3 text-sm font-semibold text-amber-950">
          {data?.pending_count} {data?.pending_count === 1 ? "turno contratado está" : "turnos contratados estão"} sem profissional em {formatMonth(month).toLocaleLowerCase("pt-BR")}.
          <span className="ml-1 font-medium">{patientsWithPendingShifts.length === 1 ? "Paciente sem escala:" : "Pacientes sem escala:"}</span>{" "}
          {patientsWithPendingShifts.map((patient, index) => (
            <span key={patient.patient_id}>
              {index > 0 ? ", " : ""}
              <Link href={`/admin/escalas/${encodeURIComponent(patient.patient_id)}`} className="font-semibold underline underline-offset-2 hover:text-[var(--brand-dark)] focus-visible:rounded-sm">
                {patient.patient_name}
              </Link>
            </span>
          ))}
        </p>
      )}
    </section>
  );
}
