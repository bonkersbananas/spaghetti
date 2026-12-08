import { describe, expect, it } from "vitest";
import { isAutoCalibration } from "../../src/shared/calibration.ts";

describe("isAutoCalibration", () => {
  it("knows the printer's own calibration jobs", () => {
    for (const name of [
      "auto_cali_for_user_param.gcode",
      "auto_cali_for_user.gcode",
      "auto_cali_for_user_param",
      "/usr/etc/print/auto_cali_for_user.gcode",
      "Auto_Cali_For_User_Param.gcode.3mf",
      "extrusion_cali",
      "extrusion_cali.gcode",
    ])
      expect(isAutoCalibration(name), name).toBe(true);
  });

  it("leaves real prints, and manual calibration prints people judge, alone", () => {
    for (const name of [
      "caliper_50mm_50mm",
      "Calibration cube",
      "Auto cali for user param",
      "temp_tower_pla.gcode.3mf",
      "flow_rate_test_yolo",
      "pressure_advance_pattern",
      "extrusion_calibration_cube",
      "my_auto_cali_for_user",
      "",
      null,
      undefined,
    ])
      expect(isAutoCalibration(name), String(name)).toBe(false);
  });
});
