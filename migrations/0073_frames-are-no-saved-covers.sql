-- "Finish build" used to save the printer's camera frame as a done build's cover when the print had no other photo, and
-- a saved cover leads whatever comes after it. Nobody chose those (a done build offers no "Make cover"): without them
-- the one rule (shared/cover.ts) picks, and the frame still leads where there is nothing better.
UPDATE `items` SET `cover_photo_id` = NULL
WHERE `stage` = 'done' AND `cover_photo_id` IN (SELECT `id` FROM `photos` WHERE `from_printer` = 1);
