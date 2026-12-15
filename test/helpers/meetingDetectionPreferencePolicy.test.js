const test = require("node:test");
const assert = require("node:assert/strict");

const {
  deriveDetectorPreferences,
} = require("../../src/helpers/meetingDetectionPreferencePolicy.js");

// Fork: meeting prompts are permanently disabled, whatever the saved toggles say.
test("detectors are always off regardless of notification toggles", () => {
  for (const notificationsEnabled of [false, true]) {
    for (const notifyMeetingDetection of [false, true]) {
      for (const meetingProcessDetection of [false, true]) {
        assert.deepEqual(
          deriveDetectorPreferences({
            notificationsEnabled,
            notifyMeetingDetection,
            meetingProcessDetection,
          }),
          { audioDetection: false, processDetection: false }
        );
      }
    }
  }
  assert.deepEqual(deriveDetectorPreferences({}), {
    audioDetection: false,
    processDetection: false,
  });
});
