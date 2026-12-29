# Design research and measurement methods

Reviewed 29 December 2026. This is a workflow comparison, not a claim of superiority established by a usability study.

## Programs studied

| Reference             | Useful practice                                                                                            | Implementation here                                                                                                                                                  |
| --------------------- | ---------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| AntScope / AntScope2  | Multiple traces, markers, presets, series/parallel impedance, OSL, cable analysis, saved analyzer readings | Linked workspace, persistent memories, live/reference deltas, explicit correction state, direct instrument-memory import, ASD and legacy Zplots CSV interoperability |
| NanoVNA-Saver         | Complex averaging, reference trace, nonideal standards, broad chart selection, marker L/C/Q                | Complex-S11 averages, multi-memory overlays, standard parasitic models, marker-based matching calculator                                                             |
| DG8SAQ VNWA           | Matching tools, complex calculations, time-domain analysis                                                 | Four ideal L-network solution branches where applicable, reflection calculations, calibrated time transforms                                                         |
| Keysight VNA guidance | Harmonic low-pass sweeps, DC extrapolation, window/resolution tradeoff, distance round-trip factor         | Low-pass grid enforcement; separate band-pass and signed step responses; visible resolution, range and window metadata                                               |

The intended workflow improvements are discoverability and consistency: acquisition stays visible, charts share the same markers, the reference plane has one control area, data provenance is explicit, and display zoom does not silently change the instrument sweep. Native desktop applications still offer device families and specialized analyses outside this project's scope.

Sources:

- [AntScope2 official features](https://rigexpert.com/software/antscope2/)
- [AntScope2 software manual](https://rigexpert.com/wp-content/uploads/2023/02/softwaremanual-aa-zoom_en.pdf)
- [AntScope2 source repository](https://github.com/rigexpert/AntScope2): application HID framing, `baseanalyzer.cpp` measurement sequencing, `analyzerpro.cpp` license limits, `measurements.cpp` ASD format. Local legacy AntScope CSV header was also inspected for interoperability.
- [NanoVNA-Saver overview](https://nanovna.com/?page_id=90)
- [DG8SAQ VNWA specification](https://www.sdr-kits.net/introducing-DG8SAQ-VNWA3)
- [RigExpert measurement command reference](https://old.rigexpert.com/data-exchange-with-rigexpert-antenna-analyzers/)
- [Keysight time-domain reference](https://helpfiles.keysight.com/csg/e5055a/Time/TimeDomain.htm)
- [One-port error-model equations](https://scikit-rf.readthedocs.io/en/latest/api/calibration/generated/skrf.calibration.calibration.OnePort.html)
- [WebHID API](https://developer.mozilla.org/en-US/docs/Web/API/WebHID_API)

## Reflection and calibration

For impedance Z and positive real system impedance Z₀, Γ = (Z − Z₀)/(Z + Z₀). SWR is (1 + |Γ|)/(1 − |Γ|); return loss is −20 log10 |Γ|. Values at or beyond |Γ| = 1 produce infinite SWR/mismatch loss, not an artificial finite limit. Chart ceilings may clip a trace; exported values retain the underlying result.

Each average is formed in complex Γ at 50 Ω, then converted to impedance. OSL uses the bilinear model `m = (a*g + b)/(c*g + 1)` with complex pivoted elimination. The inverse is `g = (b − m)/(m*c − a)`. Coefficients are interpolated in the complex plane within the calibrated frequency span; extrapolation is rejected. Capture grids and instrument association must match. The association uses a local hash of the device identifier, not a rendered or uploaded serial number.

Open capacitance, short inductance, load resistance and a common one-way offset delay model the standards. This is not a full manufacturer polynomial/loss calibration-kit model. Ill-conditioned or indistinguishable standards are rejected. A calibration passes an independent synthetic-load test, not only a self-fit to its standards.

Port extension multiplies Γ by exp(+j4πfL/(c·VF)), representing removal of a lossless line at the selected Z₀. It does not compensate attenuation, dispersion or a different characteristic impedance.

## Time domain

A radix-2 inverse FFT transforms uniformly spaced complex reflection samples. Band-pass uses the measured positive-frequency band and plots the normalized complex impulse magnitude. It does not determine open/short sign.

Low-pass modes require `f_start = Δf = f_stop/N`. Positive samples are mirrored conjugately; DC is estimated from the first three real samples using the even-in-frequency extrapolation `1.5 Re(g₁) − 0.6 Re(g₂) + 0.1 Re(g₃)`. This estimate becomes unreliable if the lowest frequencies do not constrain the DC behavior. Step response integrates the signed impulse starting at negative time, including the wrapped negative-time pre-response, avoiding the half-amplitude error for a constant load. Step impedance is Z₀(1+ρ)/(1−ρ).

Distance is time × c × VF / 2. Nominal distance resolution is c·VF/(2·span); the Hann window broadens that response. The FFT period is 1/Δf. The app displays only the positive half of that period, a conservative range c·VF/(4·Δf), to distinguish positive and negative delays. Zero padding interpolates the response and does not increase physical resolution. Finite bandwidth, estimated DC, dispersion and multiple reflections limit interpretation.

## Protocol

Application USB VID/PID `0483:a1de`; report 7, 63 payload bytes, one length byte and at most 62 ASCII bytes. Incoming tail bytes outside the declared length are ignored. Commands terminate with CR. Identity requires a MATCH family prefix and a matching FULLINFO name.

Measurement sequence: FQ(center Hz), acknowledged; SW(span Hz), acknowledged; FRX(interval count), streamed MHz/R/X triples, final OK. Points = intervals + 1. Every returned frequency and final point count is checked. `off` stops measurement and drains late reports. Disconnect, invalid data, timeout and rejection preserve the previous complete trace.

Read-only memories: FLASHH lists slot/center kHz/span kHz/interval count/name; FLASHFRX retrieves MHz/R/X triples. No write-memory or erase command exists in this transport. Firmware and license commands are outside its allowlist.
