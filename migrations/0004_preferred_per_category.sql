-- "Preferred for this kind of work": a star on one of a contractor's categories.
-- contractors.is_preferred remains the overall star (preferred for everything).
ALTER TABLE contractor_categories ADD COLUMN is_preferred INTEGER NOT NULL DEFAULT 0;
