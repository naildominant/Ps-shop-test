#!/usr/bin/env python3
"""Шаблоны картинок постов PS SHOP (новость / акция / объявление).

Фон, логотип, шрифты, сетка и свечение ЗАФИКСИРОВАНЫ. Агент заполняет только слоты
(текст + картинки). Верстку не менять. Подробности — README_images.md.

    python3 render.py news     out.png --size 1080x1350 --kicker "НОВОСТЬ" --headline "..." --art art.jpg
    python3 render.py promo    out.png --headline "..." --badge "-30%" --price "от 229 000 сум" --covers a.jpg b.jpg
    python3 render.py announce out.png --tag "ГОЛОСОВАНИЕ" --headline "..." --subline "..." --covers a.jpg
    python3 render.py <вид> out.png --slots      # показать рамки слотов (для проверки макета)

Из Python: from render import render; render("news", "out.png", size=(1080,1350), headline=..., art=...)
Эмодзи на картинку НЕ ставить (обычный эмодзи на картинке — нарушение правила премиум-эмодзи;
эмодзи живут только в тексте поста).
"""
import sys, os, argparse
HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "scripts"))
from psfx import *  # noqa
from PIL import Image, ImageDraw, ImageFilter

SIZES = {"1080x1080": (1080, 1080), "1080x1350": (1080, 1350)}
MX = 56                      # боковое поле
GOLD = (255, 205, 120); INK = (26, 16, 48)
PINK = (255, 80, 210); TXT = (242, 239, 255); MUTED = (190, 180, 235)
EDGE = ((255, 120, 230), (90, 200, 255))


# ------------------------------------------------------------ помощники
def _layout(size):
    W, H = size; tall = H > 1100
    return dict(W=W, H=H, tall=tall,
                logo=132 if tall else 104,
                head_y=206 if tall else 158,
                head_fs=84 if tall else 66,
                sub_fs=34 if tall else 28)


def _fit(draw, text, fname, fs, max_w, max_lines, weight=None, min_fs=34):
    """Подбирает размер и перенос строк. Возвращает (font, lines)."""
    words = text.split()
    while True:
        f = font(fname, fs, weight)
        lines, cur = [], ""
        for w in words:
            t = (cur + " " + w).strip()
            if draw.textlength(t, font=f) <= max_w or not cur: cur = t
            else: lines.append(cur); cur = w
        lines.append(cur)
        ok = len(lines) <= max_lines and all(draw.textlength(l, font=f) <= max_w for l in lines)
        if ok or fs <= min_fs: return f, lines
        fs -= 3


def _cover(im, size):
    """Вписать картинку в рамку с обрезкой по центру (cover-fit)."""
    w, h = size; k = max(w / im.width, h / im.height)
    r = im.resize((int(im.width * k) + 1, int(im.height * k) + 1), Image.LANCZOS)
    x, y = (r.width - w) // 2, (r.height - h) // 2
    return r.crop((x, y, x + w, y + h))


def _rim(size, rad, width=4):
    r = Image.new("L", size, 0)
    ImageDraw.Draw(r).rounded_rectangle((0, 0, size[0] - 1, size[1] - 1), rad, outline=255, width=width)
    e = grad(Image.new("RGBA", size, (255, 255, 255, 255)), *EDGE); e.putalpha(r); return e


def _plate(base, img, box, rad=34, depth=12, tilt=0):
    """Картинка в карточке: скругление, розово-голубая кромка, свечение, объёмная тень."""
    x0, y0, x1, y1 = [int(v) for v in box]; w, h = x1 - x0, y1 - y0
    face = _cover(img.convert("RGB"), (w, h)).convert("RGBA"); face.putalpha(rounded_mask((w, h), rad))
    face.alpha_composite(_rim((w, h), rad))
    layer = Image.new("RGBA", base.size, (0, 0, 0, 0))
    # «толщина»: несколько смещённых тёмно-фиолетовых копий под лицом
    side = Image.new("RGBA", (w, h), (70, 40, 150, 255)); side.putalpha(rounded_mask((w, h), rad))
    for i in range(depth, 0, -1): layer.alpha_composite(side, (x0 + i // 2, y0 + i))
    layer.alpha_composite(face, (x0, y0))
    if tilt: layer = layer.rotate(tilt, resample=Image.BICUBIC, center=((x0 + x1) // 2, (y0 + y1) // 2))
    glow(base, layer, (0, 0), 38, 1, (150, 80, 255))
    shadow(base, layer, (0, 0), (0, 34), 30, .8)
    base.alpha_composite(layer)


def _placeholder(w, h, label="АРТ"):
    """Заглушка слота, когда картинка не передана (для проверки макета)."""
    im = Image.new("RGB", (w, h)); px = np.zeros((h, w, 3), "uint8")
    t = np.linspace(0, 1, w)[None, :, None]; s = np.linspace(0, 1, h)[:, None, None]
    c1, c2 = np.array([200, 80, 255]), np.array([40, 190, 255])
    px[:] = (c1 * (1 - (t + s) / 2) + c2 * ((t + s) / 2)).astype("uint8"); im = Image.fromarray(px)
    d = ImageDraw.Draw(im); f = font("unbounded", max(30, w // 9))
    while d.textlength(label, font=f) > w * .85 and f.size > 20: f = font("unbounded", f.size - 4)
    tw = d.textlength(label, font=f)
    d.text(((w - tw) / 2, h / 2 - f.size / 2), label, font=f, fill=(255, 255, 255)); return im


def _load(p, w=900, h=900, label="АРТ"):
    if p and os.path.exists(p): return Image.open(p).convert("RGB")
    return _placeholder(w, h, label)


def _headline(base, L, text, y, max_lines=3, color=TXT, accent=None):
    """Заголовок: Unbounded Black, по центру блока, 1–3 строки, авто-размер. Последняя строка —
    градиентом, если accent=True. Возвращает (бокс, нижний край)."""
    d = ImageDraw.Draw(base); W = L["W"]
    f, lines = _fit(d, text.upper(), "unbounded", L["head_fs"], W - 2 * MX, max_lines)
    lh = int(f.size * 1.12); y0 = y
    for i, ln in enumerate(lines):
        im = text_img(ln, f, fill=color + (255,), pad=0)
        if accent and i == len(lines) - 1:
            g = grad(Image.new("RGBA", im.size, (255, 255, 255, 255)), (195, 92, 255), (43, 200, 255), axis=0)
            g.putalpha(im.split()[3]); im = g
        base.alpha_composite(im, (MX, y)); y += lh
    return (MX, y0, W - MX, y), y


def _kicker(base, L, text):
    """Метка-тема справа сверху рядом с логотипом (вместо right_top в header)."""
    if text: header(base, right_top=text.upper(), right_sub="PS SHOP · ТАШКЕНТ", logo_h=L["logo"])
    else: header(base, right_top=None, right_sub=None, logo_h=L["logo"])


def _cta(base, L, y, txt):
    if not txt: return None
    return cta_pill(base, L["W"] / 2, y, txt, font("black", 32 if L["tall"] else 28), fill=GOLD, color=INK)


def _covers_row(base, covers, box):
    """1–4 обложки в ряд (любые пропорции), лёгкий «разброс» по высоте."""
    x0, y0, x1, y1 = box; n = len(covers); gap = 26
    ims = [_load(c, 900, 900, f"{i + 1}") for i, c in enumerate(covers)]
    ar = [im.width / im.height for im in ims]
    h = y1 - y0 - (24 if n > 1 else 0)
    wsum = sum(a * h for a in ar) + gap * (n - 1)
    if wsum > x1 - x0: h = int(h * (x1 - x0) / wsum); wsum = x1 - x0
    x = x0 + (x1 - x0 - sum(a * h for a in ar) - gap * (n - 1)) / 2
    for i, (im, a) in enumerate(zip(ims, ar)):
        w = int(a * h); off = (12 if i % 2 else -12) if n > 1 else 0
        yy = y0 + (y1 - y0 - h) / 2 + off
        _plate(base, im, (x, yy, x + w, yy + h), rad=int(w * .07), depth=10, tilt=((2.5 if i % 2 else -2.5) if n > 1 else 0))
        x += w + gap


def _ghost(base, text, cy, alpha=120):
    """Изюминка 1: огромное слово-контур за героем (приём канала «слово за объектом»).
    Только контур градиентом: читается даже когда герой закрывает часть."""
    W, H = base.size; text = (text or "").upper()[:9]
    if not text: return
    fs = 460; d0 = ImageDraw.Draw(Image.new("L", (1, 1)))
    while fs > 140 and d0.textlength(text, font=font("unbounded", fs)) > W * 1.0: fs -= 20
    f = font("unbounded", fs); bb = d0.textbbox((0, 0), text, font=f); w, h = bb[2] - bb[0] + 40, bb[3] - bb[1] + 40
    m_out = Image.new("L", (w, h), 0); ImageDraw.Draw(m_out).text((20 - bb[0], 20 - bb[1]), text, font=f, fill=255, stroke_width=4, stroke_fill=255)
    m_in = Image.new("L", (w, h), 0); ImageDraw.Draw(m_in).text((20 - bb[0], 20 - bb[1]), text, font=f, fill=255)
    ring = ImageChops.subtract(m_out, m_in).point(lambda v: int(v * alpha / 255))
    g = grad(Image.new("RGBA", (w, h), (255, 255, 255, 255)), (230, 120, 255), (70, 210, 255), axis=1); g.putalpha(ring)
    base.alpha_composite(g, (int((W - w) / 2), int(cy - h / 2)))


def _streak(base, y0=.62, k=.30):
    """Изюминка 2: тонкие диагональные световые линии (динамика) + точечная сетка в углу."""
    W, H = base.size; lay = Image.new("RGBA", base.size, (0, 0, 0, 0)); d = ImageDraw.Draw(lay)
    for i, (dy, a, wd) in enumerate([(0, 120, 3), (26, 70, 2), (-30, 50, 2)]):
        yy = H * y0 + dy; d.line((-20, yy + W * k / 2, W + 20, yy - W * k / 2), fill=(170, 150, 255, a), width=wd)
    base.alpha_composite(lay.filter(ImageFilter.GaussianBlur(.8)))
    dot_grid(ImageDraw.Draw(base, "RGBA"), W - 190, H - 120 if H < 1200 else H - 150, 6, 3, 22, (190, 170, 255, 110))


def _cutout(base, img, box, glow_col=(150, 80, 255)):
    """Изюминка 3: товар без фона (PNG с прозрачностью — DualSense, PS5, VR2): крупно, свечение, тень, отражение."""
    x0, y0, x1, y1 = [int(v) for v in box]; w, h = x1 - x0, int((y1 - y0) * .86)
    im = img.convert("RGBA"); bb = im.getchannel("A").getbbox()
    if bb: im = im.crop(bb)
    k = min(w / im.width, h / im.height); im = im.resize((max(1, int(im.width * k)), max(1, int(im.height * k))), Image.LANCZOS)
    x, y = x0 + (w - im.width) // 2, y0 + (h - im.height) // 2
    lay = Image.new("RGBA", base.size, (0, 0, 0, 0)); lay.alpha_composite(im, (x, y))
    glow(base, lay, (0, 0), 60, 2, glow_col); shadow(base, lay, (0, 0), (0, 40), 34, .7)
    base.alpha_composite(lay); reflection(base, lay, y + im.height + 6, .28, .22, 3)


def _has_alpha(im):
    return im.mode == "RGBA" and im.getchannel("A").getextrema()[0] < 250


def _art_slot(base, art, box, ph_label, tilt=-2):
    """Слот арта: прозрачный PNG → _cutout (товар), обычное фото/арт → тилт-карточка."""
    if art and os.path.exists(art):
        im = Image.open(art)
        if _has_alpha(im): return _cutout(base, im, box)
    _plate(base, _load(art, 1000, 700, ph_label), box, rad=40, depth=14, tilt=tilt)


# ------------------------------------------------------------ слоты (для --slots)
class Slots(dict): pass


def _bg(size, streak=True):
    base = neon_bg(size)
    if streak: _streak(base)
    sparks(base, 45 if size[1] > 1100 else 34, seed=11)
    return base


# ------------------------------------------------------------ 1. НОВОСТЬ
def news(size, kicker="НОВОСТЬ", headline="ЗАГОЛОВОК НОВОСТИ В ДВЕ СТРОКИ", art=None, caption="", cta="Написать нам: @Gaynullin_Nail", ghost=None, slots=None):
    L = _layout(size); W, H = size; base = _bg(size); S = Slots()
    _ghost(base, ghost or kicker, H * .60)
    _kicker(base, L, kicker); S["kicker"] = (W - 520, 50, W - MX, 120)
    hb, y = _headline(base, L, headline, L["head_y"], 3 if L["tall"] else 2, accent=True); S["headline"] = hb
    bottom = H - (190 if cta else 120) - (44 if caption else 0)
    art_box = (MX, y + 26, W - MX, bottom); S["art"] = art_box
    _art_slot(base, art, art_box, "ОФИЦИАЛЬНЫЙ АРТ / ФОТО", -2)
    d = ImageDraw.Draw(base)
    if caption:
        f = font("text", 24); lined(d, bottom + 28, caption.upper(), f, MUTED, 6, W=W, length=50)
        S["caption"] = (MX, bottom + 24, W - MX, bottom + 62)
    if cta: S["cta"] = _cta(base, L, H - 142 if L["tall"] else H - 128, cta)
    return base, S


# ------------------------------------------------------------ 2. АКЦИЯ / СКИДКА
def promo(size, kicker="АКЦИЯ", headline="РАСПРОДАЖА ИГР", badge="-30%", covers=(), price="от 229 000 сум", old_price="", label="до 5 декабря", cta="Написать нам: @Gaynullin_Nail", ghost=None, slots=None):
    L = _layout(size); W, H = size; base = _bg(size); S = Slots()
    diagonal_split(base, PINK, 46, .22, .60); _ghost(base, ghost or badge.replace("-", "").replace("−", ""), H * .55, 130)
    _kicker(base, L, kicker); S["kicker"] = (W - 520, 50, W - MX, 120)
    hb, y = _headline(base, L, headline, L["head_y"], 2); S["headline"] = hb
    d = ImageDraw.Draw(base)
    # бейдж скидки: градиентная пилюля-звезда слева, перекрывает ряд обложек
    bw, bh = (330, 190) if L["tall"] else (270, 156)
    cta_y = H - (142 if L["tall"] else 124)
    blk = (78 + 16 + 52 + 40) if L["tall"] else (62 + 16 + 52 + 40)   # блок цены
    cov_y0 = y + 30 + (bh // 2 if badge else 0); cov_y1 = cta_y - blk - 50
    S["covers"] = (MX, cov_y0, W - MX, cov_y1)
    _covers_row(base, list(covers) or [None, None], S["covers"])
    if badge:
        bx, by = MX + 6, cov_y0 - bh // 2 - 20
        pill = Image.new("RGBA", (bw, bh), (0, 0, 0, 0))
        m = Image.new("L", (bw, bh), 0); ImageDraw.Draw(m).rounded_rectangle((0, 0, bw - 1, bh - 1), bh // 2, fill=255)
        g = grad(Image.new("RGBA", (bw, bh), (255, 255, 255, 255)), (255, 90, 190), (255, 150, 90), axis=1); g.putalpha(m)
        pill.alpha_composite(g)
        fb = font("unbounded", int(bh * .42)); tw = ImageDraw.Draw(pill).textlength(badge, font=fb)
        ImageDraw.Draw(pill).text(((bw - tw) / 2, bh * .5 - fb.size * .62), badge, font=fb, fill=(255, 255, 255))
        pill = pill.rotate(6, resample=Image.BICUBIC, expand=True)
        layer = Image.new("RGBA", base.size, (0, 0, 0, 0)); layer.alpha_composite(pill, (bx, by))
        glow(base, layer, (0, 0), 30, 1, (255, 90, 190)); base.alpha_composite(layer); S["badge"] = (bx, by, bx + bw, by + bh)
    # зона цены
    py = cov_y1 + 30
    fp = font("unbounded", 78 if L["tall"] else 62)
    f, lines = _fit(d, price, "unbounded", fp.size, W - 2 * MX, 1, min_fs=36)
    tim = text_img(price, f, pad=0); gim = grad(Image.new("RGBA", tim.size, (255, 255, 255, 255)), (195, 92, 255), (43, 200, 255), axis=1); gim.putalpha(tim.split()[3])
    base.alpha_composite(gim, ((W - gim.width) // 2, py)); S["price"] = ((W - gim.width) // 2, py, (W + gim.width) // 2, py + gim.height)
    yy = py + gim.height + 16
    if old_price:
        fo = font("manrope", 34, "Bold"); tw = d.textlength(old_price, font=fo)
        d.text(((W - tw) / 2, yy), old_price, font=fo, fill=MUTED); d.line(((W - tw) / 2 - 6, yy + 24, (W + tw) / 2 + 6, yy + 24), fill=PINK + (255,), width=4)
        S["old_price"] = ((W - tw) / 2, yy, (W + tw) / 2, yy + 44); yy += 52
    if label:
        lined(d, yy, label.upper(), font("text", 24), MUTED, 6, W=W, length=50); S["label"] = (MX, yy, W - MX, yy + 36)
    if cta: S["cta"] = _cta(base, L, H - 142 if L["tall"] else H - 124, cta)
    return base, S


# ------------------------------------------------------------ 3. ОБЪЯВЛЕНИЕ / КАНАЛ
def announce(size, tag="ОБЪЯВЛЕНИЕ", headline="ГОЛОСОВАНИЕ", subline="Выберите в комментариях", art=None, covers=(), cta="Читать в канале: t.me/psshopgo", ghost=None, slots=None):
    L = _layout(size); W, H = size; base = _bg(size); S = Slots()
    _ghost(base, ghost or tag.split()[0], H * .62)
    _kicker(base, L, tag); S["tag"] = (W - 520, 50, W - MX, 120)
    # огромный заголовок (1–2 строки)
    L2 = dict(L); L2["head_fs"] = int(L["head_fs"] * 1.25)
    hb, y = _headline(base, L2, headline, L["head_y"], 2); S["headline"] = hb
    d = ImageDraw.Draw(base)
    if subline:
        f, lines = _fit(d, subline, "manrope", L["sub_fs"], W - 2 * MX, 2, "SemiBold", 22)
        y += 10
        for ln in lines: d.text((MX, y), ln, font=f, fill=MUTED); y += int(f.size * 1.35)
        S["subline"] = (MX, hb[3] + 10, W - MX, y)
    bottom = H - (176 if cta else 100)
    box = (MX, y + 24, W - MX, bottom); S["art_or_covers"] = box
    if covers: _covers_row(base, list(covers), box)
    else: _art_slot(base, art, box, "ФОТО / АРТ", 2)
    if cta: S["cta"] = _cta(base, L, H - 132 if L["tall"] else H - 118, cta)
    return base, S


KINDS = {"news": news, "promo": promo, "announce": announce}


def _guard():
    """Защита от повтора арта (репо ps-shop-autopost, tools/art_guard.py). Нет её или сломалась: рисуем без проверки."""
    here = os.path.dirname(os.path.abspath(__file__))
    for d in (os.path.join(os.getcwd(), "tools"), os.path.join(here, "..", "..", "..", "..", "tools"), os.path.expanduser("~/Work/PS-Shop/ps-shop-autopost/tools")):
        if os.path.exists(os.path.join(d, "art_guard.py")):
            try:
                sys.path.append(os.path.abspath(d))
                import art_guard
                return art_guard
            except Exception as e: print("⚠️ проверка повтора арта не запустилась:", e)
    return None


def render(kind, out, size=(1080, 1350), show_slots=False, **slots):
    g = None if show_slots else _guard()
    if g:
        no = g.before_render(out, slots.get("art"), slots.get("covers") or ())
        if no: sys.exit(no)
    base, S = KINDS[kind](size, **slots)
    if show_slots:
        d = ImageDraw.Draw(base, "RGBA"); f = font("manrope", 22, "Bold")
        for name, b in S.items():
            if not b: continue
            d.rectangle([int(v) for v in b], outline=(255, 235, 60, 255), width=3)
            d.rectangle((b[0], b[1], b[0] + 12 + d.textlength(name, font=f), b[1] + 30), fill=(255, 235, 60, 255))
            d.text((b[0] + 6, b[1] + 3), name, font=f, fill=(0, 0, 0, 255))
    base.convert("RGB").save(out, quality=97) if out.lower().endswith((".jpg", ".jpeg")) else base.convert("RGB").save(out)
    if g:
        try: g.after_render(kind, out, slots.get("art"), slots.get("covers") or ())
        except Exception as e: print("⚠️ арт не записан:", e)
    return S


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("kind", choices=KINDS); ap.add_argument("out")
    ap.add_argument("--size", default="1080x1350", choices=SIZES); ap.add_argument("--slots", action="store_true")
    for k in ("kicker", "tag", "headline", "subline", "caption", "badge", "price", "old_price", "label", "cta", "art", "ghost"): ap.add_argument("--" + k)
    ap.add_argument("--covers", nargs="*")
    a = vars(ap.parse_args()); kind, out, size, sl = a["kind"], a["out"], SIZES[a["size"]], a["slots"]
    kw = {k: v for k, v in a.items() if k not in ("kind", "out", "size", "slots") and v is not None}
    kw = {k: v for k, v in kw.items() if k in KINDS[kind].__code__.co_varnames}
    render(kind, out, size, sl, **kw); print("ok", out)
