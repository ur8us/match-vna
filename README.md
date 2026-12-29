# MATCH VNA

A complete browser RF workbench for **RigExpert MATCH**. Connect by USB, measure an antenna, compare traces and inspect cables without installing a measurement application.

[Open the workbench](https://ur8us.github.io/match-vna/) · [Methods and research](docs/methods.md) · [Test evidence](docs/testing.md)

## Measurement workspace

- Native **WebHID** acquisition: single and continuous sweeps, 101–4097 points, 1–16 complex averages, stop, disconnect and recovery.
- Six simultaneous linked charts: **SWR, R/X, Smith, return loss, reflection phase and distance to reflection**. Additional impedance magnitude, mismatch loss and reflection group delay views.
- Four linked markers, frequency entry, keyboard stepping, minimum-SWR and reactance-zero searches, drag-to-zoom and a deliberate “Sweep view” action.
- Series/parallel impedance, SWR and impedance scale controls, system impedance, lossless port extension, cable velocity presets and measured-VF calculator.
- **Time domain:** band-pass impulse magnitude, signed low-pass impulse, step reflection and step impedance; Hann/rectangular windows, harmonic sweep setup, cursor distance/delay, resolution and unambiguous-range readouts.
- **Memories:** 20 named browser traces, overlays, interpolated reference differences, recall, and direct read-only import of saved MATCH slots.
- **Calibration:** open/short/load capture, complex three-term error correction, simple standard parasitic/delay models, up to 10 profiles, instrument association and frequency-range checks. Instrument factory calibration is not changed.
- Touchstone 1.x `.s1p` S/RI, S/MA and S/DB import; CSV; AntScope Zplots CSV; AntScope2 `.asd`; JSON traces/sessions. Export S1P, CSV, ASD, JSON and standalone chart SVG.
- RF calculators: L-network solutions at a marker, equivalent L/C and Q, wavelength and antenna lengths, reflection/mismatch and cable length/velocity factor.
- Responsive light/dark interface, keyboard access, explicit demo/measurement provenance, local storage and portable full-session backups.

## Use

Open the published page in desktop Chrome or Edge, close other analyzer programs, connect one MATCH and click **Connect MATCH**. USB permission is granted by the browser. Firefox and Safari can use imported files and the demo; they do not provide this app's USB transport.

Set start/stop (or center/span), points and averaging; click **Run sweep**. The initial 40–60 MHz span is useful for a 6 m antenna. Click a chart to move the active marker. Drag a frequency interval to zoom the display, or click **Sweep view** to acquire that interval with more detail.

Only attach passive, unpowered loads. Disconnect transmitters before connecting an analyzer. Frequency bounds follow the reported profile: Base conservatively 70 MHz, Advanced 230 MHz, RFE 500 MHz and Pro 690 MHz, based on the manufacturer's public software. Unknown licenses remain limited to 70 MHz. MATCH U and unrelated products are rejected.

OSL requires physically connecting appropriate open, short and load standards. Capture all three on the same grid, create the profile, reconnect the DUT, acquire a sweep and enable host OSL. Use kit values when available. Instrument calibration must stay unchanged. These coefficients correct the already-reported impedance; they are not a replacement for factory calibration or a traceable accuracy certification.

Browser memories are stored locally, not uploaded. Use **Full session** export for a backup; it includes raw data, processing settings, memories and calibration. Simple trace exports contain the displayed/corrected impedance. Recalled processed memories reset host OSL and port extension to avoid correcting twice.

## Develop

Node.js 22+, npm and Python 3:

```sh
npm ci
npx playwright install --with-deps chromium firefox webkit
npm start                 # http://127.0.0.1:4180
npm test                  # numerical/protocol tests and three browser engines
npm run build             # deployable static files in dist/
```

No runtime packages, external fonts, analytics, backend or measurement relay. The application uses native ES modules and SVG. Hardware tests are opt-in and not part of CI. See [testing](docs/testing.md).

Modules: `rf.js` (complex RF math), `calibration.js` (error model), `tdr.js` (FFT and transforms), `hid.js` (bounded measurement/read-only commands), `formats.js` (interchange), `charts.js` (linked SVG plots), and `app.js` (workspace workflows).

## Scope

MATCH is a one-port reflection analyzer. This application does not invent S21 or two-port measurements. It does not update firmware, modify licenses, overwrite calibration or erase instrument memory. Revision 1 hardware was exercised; revision 3 identity is supported using the public protocol but was not physically available. No claim is made that this software replaces every capability of AntScope2, VNWA or a laboratory VNA.

Original implementation: MIT. RigExpert and MATCH are trademarks of their owners. This is independent community software, not an official RigExpert product. Public protocol and UI workflows were researched; no GPL program code, vendor artwork or firmware is bundled.
