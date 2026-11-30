CREATE TABLE `family_patient_contract_shifts` (
	`id` text PRIMARY KEY NOT NULL,
	`family_user_id` text NOT NULL,
	`patient_id` text NOT NULL,
	`profession` text NOT NULL,
	`weekdays` text NOT NULL,
	`start_time` text NOT NULL,
	`end_time` text NOT NULL,
	`ends_next_day` integer DEFAULT false NOT NULL,
	`amount_cents` integer NOT NULL,
	`valid_from` text NOT NULL,
	`valid_to` text,
	`created_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	`updated_at` text DEFAULT CURRENT_TIMESTAMP NOT NULL,
	FOREIGN KEY (`family_user_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`patient_id`) REFERENCES `patients`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "family_patient_contract_shifts_profession_check" CHECK("family_patient_contract_shifts"."profession" IN ('cuidador','tecnico_enfermagem','enfermeiro','outros')),
	CONSTRAINT "family_patient_contract_shifts_weekdays_check" CHECK(json_valid("family_patient_contract_shifts"."weekdays") AND json_type("family_patient_contract_shifts"."weekdays") = 'array' AND json_array_length("family_patient_contract_shifts"."weekdays") BETWEEN 1 AND 7),
	CONSTRAINT "family_patient_contract_shifts_amount_check" CHECK("family_patient_contract_shifts"."amount_cents" BETWEEN 1 AND 100000000),
	CONSTRAINT "family_patient_contract_shifts_time_order" CHECK(("family_patient_contract_shifts"."ends_next_day" = 0 AND "family_patient_contract_shifts"."end_time" > "family_patient_contract_shifts"."start_time") OR ("family_patient_contract_shifts"."ends_next_day" = 1 AND "family_patient_contract_shifts"."end_time" <= "family_patient_contract_shifts"."start_time")),
	CONSTRAINT "family_patient_contract_shifts_valid_dates_check" CHECK("family_patient_contract_shifts"."valid_to" IS NULL OR "family_patient_contract_shifts"."valid_to" >= "family_patient_contract_shifts"."valid_from")
);
--> statement-breakpoint
CREATE INDEX `idx_family_patient_contract_shifts_lookup` ON `family_patient_contract_shifts` (`family_user_id`,`patient_id`,`profession`,`valid_from`,`start_time`);
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_validate_insert
BEFORE INSERT ON family_patient_contract_shifts
WHEN NOT EXISTS (
	SELECT 1 FROM patients AS patient
	JOIN users AS family ON family.id = patient.family_user_id
	WHERE patient.id = NEW.patient_id
		AND patient.family_user_id = NEW.family_user_id
		AND family.role = 'familia'
		AND family.deleted_at IS NULL
)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_FAMILY_PATIENT_MISMATCH');
END;
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_validate_update
BEFORE UPDATE ON family_patient_contract_shifts
WHEN NOT EXISTS (
	SELECT 1 FROM patients AS patient
	JOIN users AS family ON family.id = patient.family_user_id
	WHERE patient.id = NEW.patient_id
		AND patient.family_user_id = NEW.family_user_id
		AND family.role = 'familia'
		AND family.deleted_at IS NULL
)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_FAMILY_PATIENT_MISMATCH');
END;
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_weekdays_validate_insert
BEFORE INSERT ON family_patient_contract_shifts
WHEN EXISTS (
	SELECT 1 FROM json_each(NEW.weekdays) AS day
	WHERE json_type(NEW.weekdays, '$[' || day.key || ']') <> 'integer'
		OR CAST(day.value AS INTEGER) < 0 OR CAST(day.value AS INTEGER) > 6
)
	OR (SELECT COUNT(DISTINCT CAST(day.value AS INTEGER)) FROM json_each(NEW.weekdays) AS day)
		<> json_array_length(NEW.weekdays)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_WEEKDAYS_INVALID');
END;
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_weekdays_validate_update
BEFORE UPDATE ON family_patient_contract_shifts
WHEN EXISTS (
	SELECT 1 FROM json_each(NEW.weekdays) AS day
	WHERE json_type(NEW.weekdays, '$[' || day.key || ']') <> 'integer'
		OR CAST(day.value AS INTEGER) < 0 OR CAST(day.value AS INTEGER) > 6
)
	OR (SELECT COUNT(DISTINCT CAST(day.value AS INTEGER)) FROM json_each(NEW.weekdays) AS day)
		<> json_array_length(NEW.weekdays)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_WEEKDAYS_INVALID');
END;
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_duplicate_insert
BEFORE INSERT ON family_patient_contract_shifts
WHEN EXISTS (
	SELECT 1
	FROM family_patient_contract_shifts AS existing
	JOIN json_each(existing.weekdays) AS existing_day
	JOIN json_each(NEW.weekdays) AS new_day
		ON CAST(existing_day.value AS INTEGER) = CAST(new_day.value AS INTEGER)
	WHERE existing.family_user_id = NEW.family_user_id
		AND existing.patient_id = NEW.patient_id
		AND existing.profession = NEW.profession
		AND existing.start_time = NEW.start_time
		AND existing.end_time = NEW.end_time
		AND existing.ends_next_day = NEW.ends_next_day
		AND NEW.valid_from <= COALESCE(existing.valid_to, '9999-12-31')
		AND existing.valid_from <= COALESCE(NEW.valid_to, '9999-12-31')
)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_TEMPLATE_DUPLICATE');
END;
--> statement-breakpoint
CREATE TRIGGER family_patient_contract_shifts_duplicate_update
BEFORE UPDATE ON family_patient_contract_shifts
WHEN EXISTS (
	SELECT 1
	FROM family_patient_contract_shifts AS existing
	JOIN json_each(existing.weekdays) AS existing_day
	JOIN json_each(NEW.weekdays) AS new_day
		ON CAST(existing_day.value AS INTEGER) = CAST(new_day.value AS INTEGER)
	WHERE existing.id <> NEW.id
		AND existing.family_user_id = NEW.family_user_id
		AND existing.patient_id = NEW.patient_id
		AND existing.profession = NEW.profession
		AND existing.start_time = NEW.start_time
		AND existing.end_time = NEW.end_time
		AND existing.ends_next_day = NEW.ends_next_day
		AND NEW.valid_from <= COALESCE(existing.valid_to, '9999-12-31')
		AND existing.valid_from <= COALESCE(NEW.valid_to, '9999-12-31')
)
BEGIN
	SELECT RAISE(ABORT, 'SHIFT_TEMPLATE_DUPLICATE');
END;
