---
name: ios-pwa
description: iPhone home-screen app quirks (blurred top band) and the header layout fix
---
# iPhone ホーム画面アプリ (standalone) の注意
- User uses jandemy as an iPhone home-screen app (iOS 27.x, Dec 2026).
- iOS overlays a blur band from the screen top to ~80-90pt in standalone web apps (WebKit bug 301994, no workaround). The top menu sat under it and looked blurred. PR #19 (moved header backdrop-filter to ::before, 40px tap targets) did NOT fix it. PR #22 (2026-12-11) adds --top-gap 30px on iOS standalone only (`@media (display-mode: standalone)` + `@supports (-webkit-touch-callout: none)`); header height is var --top-h, used by .roundbar and .carousel-dots. 30px is an estimate from screenshots; tune if the user still sees blur.
- 2026-12-11 (project chat): from a later screenshot Claude said 「メニューのぼやけは直ったようですね」; the user did not confirm in words.
- Cloud Playwright has only Chromium: iOS standalone rendering can't be reproduced; ask the user for an on-device check.
- Review screen AI rows must fit one line at 390px width (user complaint 2026-12-11 about 「損ほぼ0」 wrapping).
