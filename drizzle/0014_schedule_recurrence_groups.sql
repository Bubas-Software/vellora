ALTER TABLE `caregiver_schedule_entries` ADD `recurrence_group_id` text;
--> statement-breakpoint
CREATE INDEX `idx_schedule_recurrence_group` ON `caregiver_schedule_entries` (`recurrence_group_id`);
--> statement-breakpoint
CREATE TRIGGER `caregiver_schedule_entries_protect_payroll_delete`
BEFORE DELETE ON `caregiver_schedule_entries`
WHEN EXISTS (
  SELECT 1
  FROM `finance_expenses` AS expense
  WHERE expense.`caregiver_schedule_entry_id` = OLD.`id`
    AND (expense.`paid_on` IS NOT NULL OR expense.`caregiver_payroll_amount_overridden` = 1)
)
BEGIN
  SELECT RAISE(ABORT, 'SCHEDULE_RECURRENCE_HAS_PROTECTED_PAYROLL');
END;
