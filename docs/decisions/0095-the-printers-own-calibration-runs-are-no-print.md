# 0095. The printer's own calibration runs are no print

Status: Accepted (Tuesday Dec 8, 2026)

**Decision:** a job the printer reports under one of its automatic calibration names (`auto_cali_for_user_param`, `auto_cali_for_user`, `extrusion_cali`, as Bambu Studio itself recognises them; `src/shared/calibration.ts`) makes no build, no waiting attempt and no question. The bridge still creates its build and attempt, so the Worker, when the attempt arrives, hides both as a build merged away is hidden (no Deleted entry, nothing to undo) and keeps the `print_jobs` row with `placed = 'calibration'` until the daily purge of deleted things. The bridge's retry of the attempt gets its answer; its later end and photo calls get the 404 it already handles. Manual calibration prints (a temperature tower, a flow-rate test object, "Calibration cube") stay ordinary prints: people look at them.

**Why:** the printer draws lines and measures them itself, so there is nothing to judge. The first one in production (Dec 8, flow dynamics, 46 minutes) left a build nobody wanted and a print asking "how did it go?".

**Consequences:** no bridge release or reinstall is needed. Only the job's name is checked (the bridge's gcode file comes from state merged across partial reports, and a real print started right after a calibration could still carry the old `/usr/etc/print/auto_cali…` path), so a calibration run under another name still files as a print. The row is not kept beyond the purge's 30 days.

**What the bridge does** (0.2.x, as installed): the bridge never retries the attempt first. When the answer to the attempt is lost it POSTs the build again, which is now deleted, so it gets 409 `deleted` and the start job is set aside in `failed/`: harmless. Its end call gets a 404, which `endJob` treats as done. Its camera frame went to `failed/` for good too, since `photoJob` didn't treat a 404 as done; it does now (`bridge/jobs.ts`), but that reaches the Mac only with the next bridge release, which is not made for it. Until then each calibration run leaves one frame in `failed/`.
