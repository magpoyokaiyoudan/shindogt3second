Phase61 — name tag trail fix / desktop 240 FPS
Based on Phase60.
- Fixed root cause: speedFx only cleared the 2D overlay when its size changed; now the full overlay is cleared at the start of each rendered frame, including replay/menu transitions. Camera matrices refreshed before projecting tags.
- Desktop live/replay cap 240 FPS, desktop menu/photo 60 FPS, mobile race/photo 60 FPS, mobile menus unchanged. Touchscreen Windows PCs are eligible. Browser requestAnimationFrame / screen refresh and performance limit actual FPS.
- Adaptive quality budget remains 60 FPS (does not sacrifice resolution simply to reach 240). Phase60 resolution/quality settings retained. Physics formulas unchanged, but higher frame frequencies can affect numerical integration; verify handling and FPS on actual hardware.
- No assets or features removed. Static and simulated tests only, no real GPU validation.
