# Wispr Fork

A fork of [OpenWhispr](https://github.com/OpenWhispr/openwhispr) (MIT) focused on local dictation.

## Changes
- No sign-in, no sign-in nudges, no Plans & Billing; meeting-detected prompts are off.
- Separate tap-to-toggle and hold-to-talk hotkeys (macOS).
- Notch "island" recording indicator (dotted waveform, processing animation, blur in/out), with a Notch / Bottom bar toggle.
- Overlay visibility fixes; speech model unloads after 10 idle minutes; no hidden agent window.
- Transformation modes (Settings -> AI Models): **Plain** (fillers, stutters), **Quick** (default: plus spoken numbers to digits), **Smart** (plus the local model, with a verifier that falls back to Quick). The rules live in `src/utils/transformRules.ts`; the verifier is in `src/utils/cleanupOutput.ts`.

## Build an installable macOS app (Apple Silicon)
```
npm ci && npm run compile:native && npm run download:sherpa-onnx
npm run download:llama-server && npm run download:whisper-cpp && touch .env
npm run build:renderer
CSC_IDENTITY_AUTO_DISCOVERY=false npx electron-builder --mac dmg --arm64 \
  -c.productName="Wispr Fork" -c.appId=com.harsh.wispr-fork \
  -c.mac.identity=- -c.mac.notarize=false -c.mac.hardenedRuntime=false -c.mac.target=dmg
```
The DMG is ad-hoc signed, not notarized. On another Mac, open it with right-click -> Open, or run
`xattr -dr com.apple.quarantine "/Applications/Wispr Fork.app"`.

Grant Accessibility and Microphone to "Wispr Fork" on first run, and open the app from Finder or Spotlight (not from a terminal).

Not included: a trained tagger model (the "tagger" is rule-based), Windows/Linux packaging changes.
