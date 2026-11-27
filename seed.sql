-- Optional starter shifts (you can also create these in Admin -> Shifts with one click)
INSERT OR IGNORE INTO shifts (name, code, start_time, end_time, early_minutes, grace_minutes, color, sort_order, is_active, created_at, updated_at)
VALUES
  ('Morning Shift', 'M', '08:00', '16:00', 60, 15, '#15803d', 1, 1, datetime('now'), datetime('now')),
  ('Evening Shift', 'E', '16:00', '00:00', 60, 15, '#0369a1', 2, 1, datetime('now'), datetime('now')),
  ('Night Shift', 'N', '00:00', '08:00', 60, 15, '#6d28d9', 3, 1, datetime('now'), datetime('now'));
