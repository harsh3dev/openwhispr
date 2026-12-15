// Meeting detector gating, kept free of Electron so it can be unit-tested.
//
// The detectors exist only to serve meeting prompts, so they follow the saved
// notification toggles: both detectors stop when meeting prompts are off, and
// process detection additionally honours its own toggle.

function deriveDetectorPreferences({
  notificationsEnabled,
  notifyMeetingDetection,
  meetingProcessDetection,
  meetingRecordingEnabled = true,
}) {
  // Fork: meeting prompts are permanently disabled. Detectors never start.
  void notificationsEnabled;
  void notifyMeetingDetection;
  void meetingProcessDetection;
  void meetingRecordingEnabled;
  return { audioDetection: false, processDetection: false };
}

module.exports = { deriveDetectorPreferences };
