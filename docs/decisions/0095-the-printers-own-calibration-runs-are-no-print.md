# 0095. The printer's own calibration runs are no print

Status: Accepted (Tuesday Dec 8, 2026)

**Decision:** a job the printer reports under one of its automatic calibration names (`auto_cali_for_user_param`, `auto_cali_for_user`, `extrusion_cali`, as Bambu Studio itself recognises them; `src/shared/calibration.ts`) makes no build, no waiting attempt and no question. The bridge still creates its build and attempt, so the Worker, when the attempt arrives, hides both as a build merged away is hidden (no Deleted entry, nothing to undo) and keeps the `print_jobs` row with `placed = 'calibration'` until the daily purge of deleted things. The bridge's retry of the attempt gets its answer; its later end and photo calls get the 404 it already handles. Manual calibration prints (a temperature tower, a flow-rate test object, "Calibration cube") stay ordinary prints: people look at them.

**Why:** the printer draws lines and measures them itself, so there is nothing to judge. The first one in production (Dec 8, flow dynamics, 46 minutes) left a build nobody wanted and a print asking "how did it go?".

**Consequences:** no bridge release or reinstall is needed. Only the job's name and gcode file name are checked, so a calibration run under another name still files as a print. The row is not kept beyond the purge's 30 days.
