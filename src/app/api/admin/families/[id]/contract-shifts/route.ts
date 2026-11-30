import { NextRequest, NextResponse } from "next/server";
import { apiError } from "@/lib/api-error";
import { requireRole } from "@/lib/guard";
import {
  getPatient,
  getUserById,
  listFamilyPatientContractShifts,
  saveFamilyPatientContractShifts,
  type FamilyPatientContractShiftInput,
  type ProfessionalApplication,
} from "@/lib/data";
import { isValidIsoDate } from "@/lib/validation";
import { isScheduleProfession, isScheduleTime, isValidScheduleTimeRange } from "@/lib/schedule-validation";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function brazilCurrentMonth(): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Sao_Paulo",
    year: "numeric",
    month: "2-digit",
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}`;
}

async function getFamily(id: string) {
  const family = await getUserById(id);
  return family?.role === "familia" && !family.deleted_at ? family : undefined;
}

export async function GET(_request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole("admin");
  if ("error" in guard) return guard.error;

  const { id } = await params;
  if (!UUID_PATTERN.test(id)) return NextResponse.json({ error: "Família não encontrada." }, { status: 404 });
  try {
    if (!(await getFamily(id))) return NextResponse.json({ error: "Família não encontrada." }, { status: 404 });
    return NextResponse.json({ shifts: await listFamilyPatientContractShifts(id) });
  } catch (error) {
    return apiError(error, "api/admin/families/contract-shifts", "Não foi possível carregar os turnos contratados.");
  }
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole("admin");
  if ("error" in guard) return guard.error;

  const { id: familyId } = await params;
  if (!UUID_PATTERN.test(familyId)) return NextResponse.json({ error: "Família não encontrada." }, { status: 404 });

  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Informe as regras dos turnos contratados." }, { status: 400 });
  }
  const patientId = body.patient_id;
  const effectiveFrom = body.effective_from;
  const rawShifts = body.shifts;
  if (typeof patientId !== "string" || !UUID_PATTERN.test(patientId)) {
    return NextResponse.json({ error: "Selecione um paciente válido." }, { status: 400 });
  }
  if (typeof effectiveFrom !== "string" || !isValidIsoDate(effectiveFrom)) {
    return NextResponse.json({ error: "Informe uma competência válida." }, { status: 400 });
  }
  if (effectiveFrom.slice(0, 7) < brazilCurrentMonth()) {
    return NextResponse.json({ error: "A competência precisa ser o mês atual ou um mês futuro." }, { status: 400 });
  }
  if (!Array.isArray(rawShifts) || rawShifts.length > 80) {
    return NextResponse.json({ error: "A lista de turnos é inválida." }, { status: 400 });
  }

  const shifts: FamilyPatientContractShiftInput["shifts"] = [];
  const templates = new Set<string>();
  for (const item of rawShifts) {
    if (!item || typeof item !== "object" || Array.isArray(item)) {
      return NextResponse.json({ error: "Informe função, dias, horário e valor para cada turno." }, { status: 400 });
    }
    const shift = item as Record<string, unknown>;
    if (
      !isScheduleProfession(shift.profession)
      || !Array.isArray(shift.weekdays)
      || shift.weekdays.length < 1
      || shift.weekdays.length > 7
      || shift.weekdays.some((day) => !Number.isInteger(day) || (day as number) < 0 || (day as number) > 6)
      || new Set(shift.weekdays).size !== shift.weekdays.length
      || !isScheduleTime(shift.start_time)
      || !isScheduleTime(shift.end_time)
      || typeof shift.ends_next_day !== "boolean"
      || !isValidScheduleTimeRange(shift.start_time, shift.end_time, shift.ends_next_day)
      || typeof shift.amount_cents !== "number"
      || !Number.isSafeInteger(shift.amount_cents)
      || shift.amount_cents < 1
      || shift.amount_cents > 100_000_000
    ) {
      return NextResponse.json({ error: "Há uma regra de turno com dados inválidos." }, { status: 400 });
    }
    for (const weekday of shift.weekdays as number[]) {
      const template = `${shift.profession}|${weekday}|${shift.start_time}|${shift.end_time}|${shift.ends_next_day}`;
      if (templates.has(template)) {
        return NextResponse.json({ error: "Há regras repetidas para a mesma função, dia e horário." }, { status: 400 });
      }
      templates.add(template);
    }
    shifts.push({
      profession: shift.profession as ProfessionalApplication["profession"],
      weekdays: [...shift.weekdays] as number[],
      start_time: shift.start_time,
      end_time: shift.end_time,
      ends_next_day: shift.ends_next_day,
      amount_cents: shift.amount_cents,
    });
  }

  try {
    const [family, patient] = await Promise.all([getFamily(familyId), getPatient(patientId)]);
    if (!family) return NextResponse.json({ error: "Família não encontrada." }, { status: 404 });
    if (!patient || patient.family_user_id !== family.id) {
      return NextResponse.json({ error: "Este paciente não está vinculado à família selecionada." }, { status: 400 });
    }
    await saveFamilyPatientContractShifts({
      family_user_id: family.id,
      patient_id: patient.id,
      effective_from: `${effectiveFrom.slice(0, 7)}-01`,
      shifts,
    });
    return NextResponse.json({ ok: true });
  } catch (error) {
    return apiError(error, "api/admin/families/contract-shifts", "Não foi possível salvar as regras dos turnos contratados.");
  }
}
