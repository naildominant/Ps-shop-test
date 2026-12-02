---
name: motion-site
description: PS SHOP house style for any new site, landing page, section or redesign (owner rule 03.12 — "собирай сайты только наподобие" motionsites.ai). Use whenever building or redesigning web pages for PS SHOP: hero sections, product/game sliders, rental (PS5) pages, subscription pages, catalog grids. Gives the motion-landing recipe (one hero object, giant type behind it, full-screen color per product, scroll-driven poses, choreographed intro, Lenis, reveals) plus PS SHOP constraints (phone-first speed, uz/ru, sums, no Sony branding).
---

# Motion site (PS SHOP house style)

Reference: motionsites.ai. Full teardown and niche ideas: `docs/design/motionsites-study.md` — read it first.
Combine with `frontend-design` (direction), then `unslop` and `webapp-testing` (390px + desktop) before showing.

## Step 0 — write a spec before code
Motionsites templates are 10–20k-character specs; quality comes from precision. Before coding, write a short spec (in the PR or `docs/design/<page>.md`):
1. Concept in 2 lines: the ONE hero object and the story (sections).
2. Assets table: each image/video/3D file, source, size budget.
3. Fonts (role → family → weight), self-hosted woff2, preload the display font.
4. Colour tokens (hex) per section/product.
5. Layout in design units for 1440×900 and 390×844.
6. Motion timeline table (time → element → motion → easing).
7. Reduced-motion and slow-device fallback.
8. Acceptance checklist.

## Building blocks
- **Units:** `--u: min(100vw/1440, 100vh/900)`; below 820px wide or portrait <4/5: `min(100vw/390, 100vh/844)`. Write sizes as `calc(N * var(--u))`.
- **Stage:** section = 100vh (min 560–620px); background = radial glow (centre per section) + side vignette (edges darker) + flat base; top/bottom edges flat so sections join seamlessly.
- **Hero object:** one product (PS5, DualSense, game cover/character cut-out) centred; giant word (game title / "ARENDA") behind it, white or tinted, nowrap, may be clipped by the edges; 2–4 floating props at different depths, 1–2 large blurred in corners; soft drop-shadows.
- **Product slider:** each item has its own flat stage colour; switching = colour flood + word swap + object slide/pan (≈0.6–0.9s, ease cubic-bezier(.77,0,.18,1)); arrows bottom corners, thumbnails row.
- **Scroll story:** fixed transparent canvas (or fixed image) holding the object; table of poses per section (x, y, height as viewport fractions, roll, pitch); per frame: find segment, u→eased k (easeInOutCubic over first ~70%), lerp, damp `1-exp(-dt*7.5)`. Fully scrubbed (reverses on scroll up). Text above the canvas (z-index), never covered.
- **3D (optional):** three.js 0.160 via import map from jsDelivr, GLTFLoader + MeshoptDecoder, RoomEnvironment PMREM, ACES tone mapping, key + rim light, turntable spin 1 turn/4s, drag to spin. Only if the GLB is ≤ ~3MB and a poster image shows first.
- **Intro choreography (~1.7s):** stage blur 24px→0 (0–0.48s) → object rises from below (0.3–1.05s, easeOutCubic) → UI fades (0.35–0.8s) → props pop scale .6→1 with spring cubic-bezier(.34,1.56,.64,1) → price slides up last. Failsafe start after 6s.
- **Section reveals:** h2/p/button start opacity 0, translateY 26u, blur 8px → normal over 1s cubic-bezier(.22,1,.36,1), delays 0/.12/.24s, IntersectionObserver at 45%, once.
- **Extras:** Lenis smooth scroll (1.1.x, duration ~1.15, call `lenis.raf` from own rAF); marquee text along an SVG curve (textPath, startOffset −70px/s); cream wave/ribbon bands crossing section edges; grain overlay; pill buttons scale 1.04 on hover.
- **Shop UI in hero:** pill nav, cart icon with badge, big price ("229 000 so'm" / "229 000 сум"), qty stepper, edition/size chips, primary CTA pill → existing cart/Telegram order flow.
- **Dark neon variant** (motionsites home): #121212 base, grid of rounded squares with coloured glow + diagonal light beam, uppercase heavy headline with text-shadow glow, single light gradient pill CTA, filter chips, 4-col card grid with autoplay muted video previews (desktop/hover only).
- **Fonts that fit:** display — heavy grotesk/condensed (e.g. Barlow Condensed 700, Anton, Unbounded) or playful (Sour Gummy) by mood; body — Inter / DM Sans / Geist. Never default system stack alone.

## PS SHOP constraints (override the reference)
- Phone first: Uzbek mobile networks. Hero total ≤ ~1.5–2MB; webp/avif; videos ≤ ~1MB, muted, `playsinline`, `preload="none"` + poster; lazy-load 3D after first paint; skip 3D/video on `saveData`, low `deviceMemory`, or reduced motion.
- Languages: Uzbek (latin) at root, Russian at /ru/ — every string in both (`scripts/i18n_uz.py`).
- Prices only from the catalog/channel, in sums, format `229 000 сум`.
- No Sony logos, PlayStation brand marks or Sony visual identity on models/graphics; own PS SHOP style.
- Static site (GitHub Pages, `scripts/build.py` → `dist/`); no server, no build toolchain beyond what the repo already has unless agreed.
- Show the owner (via Менеджер) before publishing; one task at a time.
