-- Optional internal reference for a job (property name, work-order number). Never shown to contractors.
ALTER TABLE jobs ADD COLUMN reference TEXT NOT NULL DEFAULT '';
