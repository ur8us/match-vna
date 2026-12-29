# Verification record

Tested 29 December 2026 on Linux. Tests distinguish numerical correctness, simulated USB behavior, real USB acquisition, and manual browser interaction.

## Automated checks

- 33 Node tests cover complex RF calculations, independently checked matching networks, calibration with an independent load, nonideal standards and degenerate cases, FFT inversion, known synthetic cable delays and step amplitudes, constant-load step impedance, frequency grids, file interchange and HID framing/command restrictions.
- 35 browser scenarios run in each of Chromium, Firefox and WebKit (105 checks). They exercise acquisition through a simulated HID transport, fragmented responses and stale padding, instrument errors, cancellation, disconnect, continuous mode, averaging, settings, markers and zoom, memories, calibration workflow, file/session import/export, invalid-session rollback, mobile layout, chart export, TDR controls, pending chooser cancellation and unavailable storage.
- The HID simulation in Firefox/WebKit tests application behavior; it does **not** make those browsers capable of real WebHID connections.
- `npm run build` generates a dependency-free static deployment. GitHub Actions repeats the numerical and browser checks before Pages deployment.

Run `npm ci`, `npx playwright install --with-deps chromium firefox webkit`, then `npm test`. No attached instrument is used by these automated tests.

## Connected MATCH

A revision 1 MATCH, application firmware 1.15.2a, Pro profile, was connected to the existing antenna throughout hardware testing. Acquisition used the app's real WebHID transport in Chromium, with a disposable test-browser profile authorized only for this device. No mock HID was installed for these tests. Serial numbers and raw user traces are excluded from the repository.

| Test                                | Observed result                                                                  |
| ----------------------------------- | -------------------------------------------------------------------------------- |
| Identification and command framing  | MATCH identified, profile limits applied, native HID reports decoded             |
| 45–55 MHz, 401 points               | Completed in 53.1 seconds; no browser exceptions                                 |
| Best match within that sweep        | 51.30000 MHz; SWR 1.015; 49.850 + j0.720 Ω; return loss 42.656 dB                |
| SWR ≤ 2 interval                    | Approximately 48.152–55 MHz in this span; upper crossing outside the sweep       |
| Stop active sweep, acquire again    | Partial sweep discarded; subsequent acquisition completed                        |
| 50–52 MHz, 101 points, two averages | Completed; best match again near 51.30 MHz                                       |
| Instrument memory directory/read    | Five slots listed; selected stored 101-point trace imported successfully         |
| Harmonic TDR acquisition            | 401 points, approximately 1.720698–690 MHz; low-pass modes rendered successfully |
| TDR metadata at VF 0.66             | Nominal resolution 0.144 m; displayed positive-time range 28.7 m                 |

A minimum-SWR frequency is not necessarily a zero-reactance resonance. These are measurements of the connected antenna and feed system at the analyzer reference plane, with factory-reported impedance and no additional physical OSL calibration.

## Published release

[GitHub Actions run 52577927411](https://github.com/ur8us/match-vna/actions/runs/52577927411) passed all 33 numerical/protocol tests and 105 browser checks and deployed the site. The deployed HTML, stylesheet, application and HID modules were compared byte-for-byte with the local release.

A final native WebHID test at **https://ur8us.github.io/match-vna/** acquired 101 points from 50–52 MHz in 13.926 seconds. The best match was **51.300 MHz, SWR 1.013, 49.88 + j0.64 Ω**. The instrument disconnected cleanly afterward; no browser exceptions were observed. Small differences from the earlier sweep are normal measurement variation.

The published page was also exercised in the built-in browser: demo and impedance views, real recorded-trace import, minimum marker, browser-memory save and band presets worked, with no console errors. The earlier 401-point antenna trace was left saved locally in that browser; it was not uploaded to GitHub.

## Built-in browser inspection

The built-in browser was used to inspect the actual UI and exercise demo acquisition, all analysis tabs, actual recorded antenna-trace import, linked markers, a 50 MHz marker, memory saving and exact reference comparison, chart scaling, matching calculators, full-width Smith/SWR/R–X plots and broad-band TDR modes. Its console was checked for errors. The test identified and fixed a stale TDR cursor value when changing response mode. Desktop and 390-pixel mobile layouts are also covered by browser automation.

The embedded browser did not expose a working USB chooser during testing. The UI can cancel a pending chooser; real hardware acquisition was verified separately through native WebHID in Chromium. Use desktop Chrome or Edge for direct USB measurements.

## Limits of this evidence

Physical open/short/load standards and a cable of independently known electrical length were not available: OSL correction and time-domain distances have numerical/synthetic validation, but no claim of metrology certification or physical cable accuracy is made. The broadband antenna sweep demonstrates acquisition and processing, not a calibrated cable-length measurement. Revision 3 hardware and the maximum 4097-point real-device sweep were not physically tested. File interchange is verified against documented formats and fixtures, not a round trip through every vendor software version.
