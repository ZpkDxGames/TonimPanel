# Production transfer sizes

**120,569 bytes** of JavaScript on a cold authenticated Overview including the theme bootstrap. The 250,000-byte limit leaves 129,431 bytes of headroom. Login loads the bootstrap and entry module. The service worker installs separately.

Measured per file with gzip level 6. The Overview set comes from intercepted browser requests. Shared chunks are counted once.

| File | Gzip bytes | Loaded by Overview |
| --- | ---: | :---: |
| `assets/Activity-DNrSqer0.js` | 2,070 | — |
| `assets/AdminSurface-B9rbAvFg.css` | 3,001 | CSS |
| `assets/AdminSurface-sTpLzRzQ.js` | 430 | — |
| `assets/Console-Bzvn9D1L.js` | 5,226 | — |
| `assets/Console-DkE5rnLc.css` | 1,867 | CSS |
| `assets/CopyValue-QwUMK-ig.js` | 421 | — |
| `assets/DaemonHealth-DgvP-Wfd.js` | 1,764 | — |
| `assets/FileTools-CdzmggyV.js` | 752 | — |
| `assets/History-CQucbV3g.js` | 106,078 | — |
| `assets/Instances-0yezh1OU.css` | 7,304 | CSS |
| `assets/Instances-GvwOxasA.js` | 18,629 | — |
| `assets/ManagementControls-DYhbCvQQ.js` | 1,347 | — |
| `assets/ManagementWorkspace-Dk_-v-SD.js` | 359 | — |
| `assets/Mods-BFmvNRNY.js` | 4,334 | — |
| `assets/NumberStepper-COlRtwtq.js` | 902 | — |
| `assets/Overview-Dam8GRbg.js` | 2,155 | Yes |
| `assets/Overview-dGq3LwLY.css` | 1,337 | CSS |
| `assets/Players-BQYszlcM.js` | 4,247 | — |
| `assets/Preferences-Lbb2Fwvt.js` | 2,712 | — |
| `assets/Select-hyfgmPRb.js` | 2,200 | — |
| `assets/Settings-9eACIWLL.js` | 4,284 | — |
| `assets/Worlds-SiBjkjnK.js` | 3,102 | — |
| `assets/clock-3-CysHwtzt.js` | 169 | Yes |
| `assets/download-Dt_ecUok.js` | 193 | — |
| `assets/fleetModel-MXWM4NFo.js` | 1,451 | Yes |
| `assets/index-B0ns5fmT.css` | 18,192 | CSS |
| `assets/index-BFIUwgZO.js` | 116,317 | Yes |
| `assets/list-filter-BDHSLZ1T.js` | 172 | — |
| `assets/management-workspace-ClWEB45B.css` | 4,383 | CSS |
| `assets/save-CjdoeQbA.js` | 231 | — |
| `assets/shield-check-DHMZl05y.js` | 254 | — |
| `assets/trash-2-DOKLrqiw.js` | 219 | — |
| `assets/user-round-BmBMSP8w.js` | 180 | — |
| `sw.js` | 504 | — |
| `theme.js` | 477 | Yes |

A recursive URL grep returned only W3C namespaces for XHTML, SVG, XLink, XML and MathML. No third-party origin is referenced. The production scripts contain neither of the development fixture identifiers. The existing worker registration remains local.
