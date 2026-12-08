/**
 * The printer's own calibration runs. Bambu Studio's Calibration tab (and the printer's own menu) start system jobs
 * that draw lines and measure them with the printer's own sensors, so there is nothing for a person to look at or to
 * answer: flow dynamics (`auto_cali_for_user_param.gcode`), the full self-check (`auto_cali_for_user.gcode`) and the
 * pressure advance run (`extrusion_cali`). Bambu Studio's `MachineObject` recognises them by these names
 * (DeviceManager.cpp). Manual calibration prints (a temperature tower, a flow-rate test object) are models people
 * judge, and are ordinary prints.
 */
const AUTOMATIC = ["auto_cali_for_user", "extrusion_cali"];

/** Whether a job name the printer reported is one of its own automatic calibration runs. */
export function isAutoCalibration(name: string | null | undefined): boolean {
  if (!name) return false;
  // A job name is not a path: its last part, without Bambu's file endings.
  const base = (name.split(/[\\/]/).pop() ?? name)
    .trim()
    .toLowerCase()
    .replace(/(\.gcode)?(\.3mf)?$/, "");
  return AUTOMATIC.some((prefix) => base === prefix || base.startsWith(`${prefix}_`));
}
