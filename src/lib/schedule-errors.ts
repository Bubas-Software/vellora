export const SCHEDULE_HISTORY_CONFLICT_MESSAGE =
  "Este cadastro possui escalas registradas. Por segurança, o histórico impede a exclusão do profissional ou paciente.";

export class ScheduleHistoryConflictError extends Error {
  constructor(message = SCHEDULE_HISTORY_CONFLICT_MESSAGE) {
    super(message);
    this.name = "ScheduleHistoryConflictError";
  }
}

export const SCHEDULE_OVERLAP_CONFLICT_MESSAGE =
  "Este profissional já possui outro plantão nesse intervalo. Ajuste os horários antes de salvar.";

export class ScheduleOverlapConflictError extends Error {
  constructor(message = SCHEDULE_OVERLAP_CONFLICT_MESSAGE) {
    super(message);
    this.name = "ScheduleOverlapConflictError";
  }
}

export function isScheduleOverlapConflictError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  if (error instanceof ScheduleOverlapConflictError) return true;
  const code = "code" in error && typeof error.code === "string" ? error.code : "";
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return code === "23P01" || message.includes("SCHEDULE_OVERLAP_CONFLICT");
}

export const PAYROLL_PAID_SCHEDULE_CONFLICT_MESSAGE =
  "Este plantão já foi marcado como pago. Desmarque o pagamento no Financeiro antes de alterar a data ou o cuidador da escala.";

export function isPayrollPaidScheduleConflictError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return message.includes("PAYROLL_PAID_SCHEDULE_CONFLICT");
}

export const SCHEDULE_PROTECTED_DELETE_MESSAGE =
  "Não é possível remover esta ocorrência ou repetição porque há pagamento feito ou valor ajustado manualmente no Financeiro. Revise esses lançamentos antes de excluir.";

export function isScheduleProtectedDeleteError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return message.includes("SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL");
}

export function isScheduleRecurrenceNotFoundError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const message = "message" in error && typeof error.message === "string" ? error.message : "";
  return message.includes("SCHEDULE_RECURRENCE_NOT_FOUND");
}
