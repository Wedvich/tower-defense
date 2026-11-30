# QA measurements for PR #159 at bbef1bb

Stroke widths in screen pixels (device scale 1), coverage-integrated perpendicular to the edge, median of 5 parallel lines 1 px apart. Towers and enemies hidden for the measured shots; full screenshots show the real frame. Expected = HEALTH_BAR_FRAME x pixels per view unit.

## 1280x720 selected-r2
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r2 circle far | 1.78 | 1.59–1.78 |
| selected-r2 circle near | 1.53 | 1.53–1.59 |
| selected-r2 circle left | 1.78 | 1.78–1.78 |
| selected-r2 circle right | 1.75 | 1.55–1.78 |

## 1280x720 selected-r4.5
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r4.5 circle far | 1.79 | 1.73–1.79 |
| selected-r4.5 circle near | 1.55 | 1.55–1.60 |
| selected-r4.5 circle left | 1.77 | 1.55–1.77 |
| selected-r4.5 circle right | 1.77 | 1.57–1.79 |

## 1280x720 selected-r8
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r8 circle far | 1.77 | 1.76–1.77 |
| selected-r8 circle near | 1.75 | 1.58–1.76 |
| selected-r8 circle left | 1.57 | 1.53–1.75 |
| selected-r8 circle right | 1.81 | 1.56–1.82 |

## 1280x720 ghost-r4.5
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r4.5 circle far | 1.78 | 1.78–1.78 |
| ghost-r4.5 circle near | 1.55 | 1.55–1.61 |
| ghost-r4.5 circle left | 1.77 | 1.55–1.78 |
| ghost-r4.5 circle right | 1.74 | 1.53–1.76 |
| ghost-r4.5 tile lower-right | 1.63 | 1.49–1.82 |
| ghost-r4.5 tile lower-left | 1.72 | 1.58–1.87 |
| ghost-r4.5 tile upper-left | 1.74 | 1.39–1.78 |
| ghost-r4.5 tile upper-right | 1.57 | 1.50–1.74 |

## 1280x720 ghost-r2
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r2 circle far | 1.77 | 1.72–1.77 |
| ghost-r2 circle near | 1.77 | 1.77–1.77 |
| ghost-r2 circle left | 1.76 | 1.56–1.77 |
| ghost-r2 circle right | 1.77 | 1.77–1.77 |
| ghost-r2 tile lower-right | 1.63 | 1.49–1.82 |
| ghost-r2 tile lower-left | 1.72 | 1.58–1.87 |
| ghost-r2 tile upper-left | 1.74 | 1.39–1.78 |
| ghost-r2 tile upper-right | 1.57 | 1.50–1.74 |

## 1280x720 ghost-r8
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r8 circle far | 1.76 | 1.76–1.77 |
| ghost-r8 circle near | 1.49 | 1.48–1.55 |
| ghost-r8 circle left | 1.77 | 1.54–1.80 |
| ghost-r8 circle right | 1.76 | 1.56–1.78 |
| ghost-r8 tile lower-right | 1.63 | 1.49–1.82 |
| ghost-r8 tile lower-left | 1.72 | 1.58–1.87 |
| ghost-r8 tile upper-left | 1.74 | 1.39–1.78 |
| ghost-r8 tile upper-right | 1.57 | 1.50–1.74 |

## 1280x720 blocked-r4.5
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r4.5 circle far | 0.45 | 0.42–0.47 |
| blocked-r4.5 circle near | 1.76 | 1.76–1.76 |
| blocked-r4.5 circle left | 1.77 | 1.57–1.78 |
| blocked-r4.5 circle right | 1.77 | 1.72–1.77 |
| blocked-r4.5 tile lower-right | 1.73 | 1.63–2.04 |
| blocked-r4.5 tile lower-left | 1.56 | 1.47–1.70 |
| blocked-r4.5 tile upper-left | 1.72 | 1.50–2.03 |
| blocked-r4.5 tile upper-right | 1.55 | 1.44–1.69 |

## 1280x720 blocked-r2
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r2 circle far | 1.53 | 1.52–1.67 |
| blocked-r2 circle near | 1.78 | 1.69–1.78 |
| blocked-r2 circle left | 1.75 | 1.53–1.79 |
| blocked-r2 circle right | 1.77 | 1.52–1.77 |
| blocked-r2 tile lower-right | 1.73 | 1.63–2.04 |
| blocked-r2 tile lower-left | 1.56 | 1.47–1.70 |
| blocked-r2 tile upper-left | 1.72 | 1.50–2.03 |
| blocked-r2 tile upper-right | 1.55 | 1.44–1.69 |

## 1280x720 blocked-r8
expected 1.69 px; health-bar frame top/bottom/left/right 1.63/1.71/1.29/1.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r8 circle far | 0.00 | 0.00–0.00 |
| blocked-r8 circle near | 1.76 | 1.75–1.77 |
| blocked-r8 circle left | 1.77 | 1.56–1.77 |
| blocked-r8 circle right | 1.73 | 1.53–1.77 |
| blocked-r8 tile lower-right | 1.73 | 1.63–2.04 |
| blocked-r8 tile lower-left | 1.56 | 1.47–1.70 |
| blocked-r8 tile upper-left | 1.72 | 1.50–2.03 |
| blocked-r8 tile upper-right | 1.55 | 1.44–1.69 |

## 1920x1080 selected-r2
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r2 circle far | 2.57 | 2.57–2.57 |
| selected-r2 circle near | 2.80 | 2.78–2.80 |
| selected-r2 circle left | 2.57 | 2.41–2.58 |
| selected-r2 circle right | 2.56 | 2.56–2.70 |

## 1920x1080 selected-r4.5
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r4.5 circle far | 2.58 | 2.58–2.58 |
| selected-r4.5 circle near | 2.56 | 2.56–2.56 |
| selected-r4.5 circle left | 2.56 | 2.56–2.71 |
| selected-r4.5 circle right | 2.58 | 2.56–2.72 |

## 1920x1080 selected-r8
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 130/129

| edge | width px | min–max |
|---|---|---|
| selected-r8 circle far | 2.57 | 2.55–2.59 |
| selected-r8 circle near | 2.57 | 2.55–2.57 |
| selected-r8 circle left | 2.65 | 2.56–2.70 |
| selected-r8 circle right | 2.53 | 2.53–2.53 |

## 1920x1080 ghost-r4.5
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r4.5 circle far | 2.51 | 2.51–2.51 |
| ghost-r4.5 circle near | 2.53 | 2.53–2.53 |
| ghost-r4.5 circle left | 2.60 | 2.55–2.76 |
| ghost-r4.5 circle right | 2.59 | 2.55–2.81 |
| ghost-r4.5 tile lower-right | 2.57 | 2.33–2.92 |
| ghost-r4.5 tile lower-left | 2.63 | 2.44–2.86 |
| ghost-r4.5 tile upper-left | 2.53 | 2.24–2.79 |
| ghost-r4.5 tile upper-right | 2.48 | 2.43–2.62 |

## 1920x1080 ghost-r2
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r2 circle far | 2.78 | 2.76–2.78 |
| ghost-r2 circle near | 2.53 | 2.53–2.53 |
| ghost-r2 circle left | 2.51 | 2.51–2.72 |
| ghost-r2 circle right | 2.56 | 2.55–2.76 |
| ghost-r2 tile lower-right | 2.57 | 2.33–2.92 |
| ghost-r2 tile lower-left | 2.63 | 2.44–2.86 |
| ghost-r2 tile upper-left | 2.53 | 2.24–2.79 |
| ghost-r2 tile upper-right | 2.48 | 2.43–2.62 |

## 1920x1080 ghost-r8
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| ghost-r8 circle far | 2.52 | 2.52–2.54 |
| ghost-r8 circle near | 2.56 | 2.55–2.59 |
| ghost-r8 circle left | 2.53 | 2.53–2.53 |
| ghost-r8 circle right | 2.57 | 2.53–2.74 |
| ghost-r8 tile lower-right | 2.57 | 2.33–2.92 |
| ghost-r8 tile lower-left | 2.63 | 2.44–2.86 |
| ghost-r8 tile upper-left | 2.53 | 2.24–2.79 |
| ghost-r8 tile upper-right | 2.48 | 2.43–2.62 |

## 1920x1080 blocked-r4.5
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r4.5 circle far | 2.55 | 2.55–2.55 |
| blocked-r4.5 circle near | 2.55 | 2.54–2.64 |
| blocked-r4.5 circle left | 2.67 | 2.66–2.79 |
| blocked-r4.5 circle right | 2.53 | 2.52–2.64 |
| blocked-r4.5 tile lower-right | 2.80 | 2.40–2.92 |
| blocked-r4.5 tile lower-left | 2.54 | 2.40–2.64 |
| blocked-r4.5 tile upper-left | 2.82 | 2.48–2.90 |
| blocked-r4.5 tile upper-right | 2.56 | 2.43–2.68 |

## 1920x1080 blocked-r2
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r2 circle far | 2.57 | 2.57–2.57 |
| blocked-r2 circle near | 2.57 | 2.57–2.57 |
| blocked-r2 circle left | 2.65 | 2.54–2.66 |
| blocked-r2 circle right | 2.65 | 2.53–2.69 |
| blocked-r2 tile lower-right | 2.80 | 2.40–2.92 |
| blocked-r2 tile lower-left | 2.54 | 2.40–2.64 |
| blocked-r2 tile upper-left | 2.82 | 2.48–2.90 |
| blocked-r2 tile upper-right | 2.56 | 2.43–2.68 |

## 1920x1080 blocked-r8
expected 2.53 px; health-bar frame top/bottom/left/right 2.42/2.42/2.31/2.78; draw calls with/without indicators 131/129

| edge | width px | min–max |
|---|---|---|
| blocked-r8 circle far | 0.00 | 0.00–0.00 |
| blocked-r8 circle near | 2.56 | 2.54–2.57 |
| blocked-r8 circle left | 2.51 | 2.51–2.64 |
| blocked-r8 circle right | 2.56 | 2.56–2.56 |
| blocked-r8 tile lower-right | 2.80 | 2.40–2.92 |
| blocked-r8 tile lower-left | 2.54 | 2.40–2.64 |
| blocked-r8 tile upper-left | 2.82 | 2.48–2.90 |
| blocked-r8 tile upper-right | 2.56 | 2.43–2.68 |
