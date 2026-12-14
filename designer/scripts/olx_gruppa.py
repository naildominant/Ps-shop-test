"""Коллажи для групповых объявлений OLX / BIR BIR PS SHOP (задача №35, 14.12.2026).

Запуск: python olx_gruppa.py FONTS_DIR
FONTS_DIR: папка с unbounded-800.ttf, manrope-700.ttf, manrope-500.ttf
(собраны из designer/brand-kit/fonts/site/*.woff2 через fontTools).
Выход: designer/output/olx/gruppa/<slug>.jpg и wall.jpg
"""
import os, sys, random
from PIL import Image, ImageDraw, ImageFont, ImageFilter

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
COV = os.path.join(ROOT, 'src/static/covers')
LOGO = os.path.join(ROOT, 'designer/brand-kit/logo/logo-transparent-full.png')
OUT = os.path.join(ROOT, 'designer/output/olx/gruppa')
FD = sys.argv[1]
W, H = 1200, 900

def font(name, size):
    return ImageFont.truetype(os.path.join(FD, name), size)

def bg():
    im = Image.new('RGB', (W, H), '#07061A')
    glow = Image.new('RGB', (W, H), '#07061A')
    d = ImageDraw.Draw(glow)
    d.ellipse((-300, -350, 650, 450), fill='#5B1F99')
    d.ellipse((700, 450, 1550, 1250), fill='#1B3F9E')
    d.ellipse((350, 250, 900, 700), fill='#2A1D6E')
    glow = glow.filter(ImageFilter.GaussianBlur(170))
    return Image.blend(im, glow, 0.9)

def grad_text(base, xy, text, fnt):
    d = ImageDraw.Draw(base)
    l, t, r, b = d.textbbox(xy, text, font=fnt)
    mask = Image.new('L', base.size, 0)
    ImageDraw.Draw(mask).text(xy, text, font=fnt, fill=255)
    g = Image.new('RGB', (r - l + 2, 1))
    stops = [(0, (0xC3, 0x5C, 0xFF)), (0.5, (0x8A, 0x6C, 0xFF)), (1, (0x2B, 0xC8, 0xFF))]
    for x in range(g.width):
        p = x / max(1, g.width - 1)
        for (a, ca), (bb, cb) in zip(stops, stops[1:]):
            if a <= p <= bb:
                k = (p - a) / (bb - a)
                g.putpixel((x, 0), tuple(int(ca[i] + (cb[i] - ca[i]) * k) for i in range(3)))
    g = g.resize((g.width, b - t + 2))
    layer = base.copy()
    layer.paste(g, (l, t))
    base.paste(layer, (0, 0), mask)

def cover(slug, w, h):
    im = Image.open(os.path.join(COV, slug + '.webp')).convert('RGB')
    s = max(w / im.width, h / im.height)
    im = im.resize((int(im.width * s) + 1, int(im.height * s) + 1), Image.LANCZOS)
    x, y = (im.width - w) // 2, (im.height - h) // 2
    im = im.crop((x, y, x + w, y + h))
    m = Image.new('L', (w, h), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, w - 1, h - 1), 16, fill=255)
    return im, m

def logo(base, x, y, h):
    lg = Image.open(LOGO).convert('RGBA')
    lg = lg.resize((int(lg.width * h / lg.height), h), Image.LANCZOS)
    base.paste(lg, (x, y), lg)

def pill(base, x, y, text, fnt, gold=False):
    d = ImageDraw.Draw(base)
    l, t, r, b = d.textbbox((0, 0), text, font=fnt)
    w, h = r - l + 44, b - t + 26
    if gold:
        d.rounded_rectangle((x, y, x + w, y + h), h // 2, fill='#FFCD78')
        d.text((x + 22 - l, y + 13 - t), text, font=fnt, fill='#1A1030')
    else:
        d.rounded_rectangle((x, y, x + w, y + h), h // 2, fill='#1A1640', outline='#6A55FF', width=2)
        d.text((x + 22 - l, y + 13 - t), text, font=fnt, fill='#F2EFFF')
    return w

def make(slug, lines, sub, covers, chips, badge=None):
    im = bg()
    d = ImageDraw.Draw(im)
    # обложки справа: 3 колонки, со сдвигом
    cw, ch, gap = 168, 224, 16
    x0 = W - 3 * cw - 2 * gap - 40
    shift = [-60, 30, -20]
    k = 0
    for col in range(3):
        y = 40 + shift[col]
        while y < H and k < len(covers):
            c, m = cover(covers[k], cw, ch)
            im.paste(c, (x0 + col * (cw + gap), y), m)
            y += ch + gap
            k += 1
    # затемнение к тексту
    fade = Image.new('L', (W, H), 0)
    fd = ImageDraw.Draw(fade)
    for x in range(W):
        a = 255 if x < x0 - 120 else max(0, int(255 * (1 - (x - (x0 - 120)) / 260)))
        fd.line((x, 0, x, H), fill=a)
    im = Image.composite(bg(), im, Image.eval(fade, lambda v: 0) ) if False else im
    over = Image.new('RGB', (W, H), '#07061A')
    im = Image.composite(over, im, Image.eval(fade, lambda v: int(v * 0.85)))
    # глоу обратно на левую часть
    left = bg().crop((0, 0, W, H))
    im = Image.composite(left, im, Image.eval(fade, lambda v: int(v * 0.8)))
    d = ImageDraw.Draw(im)
    logo(im, 56, 44, 120)
    maxw = x0 - 56 - 70
    def fit(name, size, texts):
        while size > 20:
            f = font(name, size)
            if max(d.textlength(t, font=f) for t in texts) <= maxw:
                return f
            size -= 2
        return font(name, size)
    f1 = fit('unbounded-800.ttf', 64, lines)
    y = 210
    for s in lines:
        grad_text(im, (56, y), s, f1)
        y += f1.size + 14
    y += 10
    fs = fit('manrope-700.ttf', 34, sub)
    for s in sub:
        d.text((58, y), s, font=fs, fill='#F2EFFF')
        y += 46
    y += 26
    fc = font('manrope-700.ttf', 26)
    x = 56
    for i, c in enumerate(chips):
        w = pill(im, x, y, c, fc)
        x += w + 12
        if i < len(chips) - 1 and x + 260 > x0 - 40:
            x = 56
            y += 66
    if badge:
        pill(im, 56, H - 110, badge, font('manrope-700.ttf', 30), gold=True)
    os.makedirs(OUT, exist_ok=True)
    im.save(os.path.join(OUT, slug + '.jpg'), quality=92)

def wall():
    names = sorted(f[:-5] for f in os.listdir(COV) if f.endswith('.webp') and 'vr' not in f)
    random.seed(35)
    pick = random.sample(names, 28)
    im = bg()
    cw, ch, g = 150, 200, 14
    cols = 7
    x0 = (W - cols * cw - (cols - 1) * g) // 2
    for i, s in enumerate(pick):
        c, m = cover(s, cw, ch)
        r, k = divmod(i, cols)
        im.paste(c, (x0 + k * (cw + g), -60 + r * (ch + g)), m)
    dark = Image.new('RGB', (W, 260), '#07061A')
    mask = Image.linear_gradient('L').resize((W, 260)).point(lambda v: min(255, v * 3))
    im.paste(dark, (0, H - 260), mask)
    d = ImageDraw.Draw(im)
    logo(im, 56, H - 175, 130)
    grad_text(im, (230, H - 160), 'Более 1000 игр', font('unbounded-800.ttf', 54))
    d.text((232, H - 82), 'PS5 и PS4  ·  установка навсегда  ·  Ташкент', font=font('manrope-700.ttf', 32), fill='#F2EFFF')
    im.save(os.path.join(OUT, 'wall.jpg'), quality=92)

ADS = [
    ('1000-igr', ['ИГРЫ ДЛЯ', 'PLAYSTATION'], ['Более 1000 игр на PS5 и PS4', 'Навсегда, с гарантией'],
     ['grand-theft-auto-vi', 'ea-sports-fc-27', 'spider-man-2', 'god-of-war-ragnarok', 'red-dead-redemption-2',
      'mortal-kombat-1', 'elden-ring', 'ghost-of-yotei', 'hogwarts-legacy', 'nba-2k27', 'tekken-8', 'gta-5'],
     ['PS5', 'PS4', 'Ташкент', 'Гарантия 5 лет'], 'Цена договорная'),
    ('ustanovka', ['УСТАНОВИМ', 'ЛЮБУЮ ИГРУ'], ['На PS5 и PS4 за 15 минут', 'Удалённо, консоль везти не нужно'],
     ['ea-sports-fc-27', 'call-of-duty-black-ops-7', 'the-last-of-us-part-2-remastered', 'forza-horizon-5',
      'it-takes-two', 'ufc-5', 'resident-evil-4', 'gran-turismo-7', 'cyberpunk-2077', 'minecraft', 'uncharted-4', 'split-fiction'],
     ['Быстро', 'Навсегда', 'Поддержка 24/7'], 'Цена договорная'),
    ('vosstanovlenie', ['ВОССТАНОВИМ', 'ИГРЫ'], ['Игры заблокировались или пропали?', 'Вернём на вашу PS5 и PS4'],
     ['gta-5', 'ea-sports-fc-27', 'mortal-kombat-11', 'red-dead-redemption-2', 'spider-man-miles-morales',
      'god-of-war-2018', 'the-last-of-us-part-1', 'horizon-forbidden-west', 'tekken-7', 'fc-26', 'ghost-of-tsushima', 'resident-evil-village'],
     ['PS5', 'PS4', 'Быстро', 'Честно'], 'Цена договорная'),
    ('ps-plus', ['PS PLUS', 'ПОДПИСКИ'], ['Essential, Extra, Deluxe', 'Сотни игр в каталоге'],
     ['astro-bot', 'horizon-zero-dawn', 'death-stranding', 'red-dead-redemption-2', 'it-takes-two',
      'marvel-s-spider-man', 'ghost-of-tsushima', 'days-gone', 'hogwarts-legacy', 'crash-bandicoot-4-it-s-about-time', 'cuphead', 'detroit-become-human'],
     ['1 месяц', '3 месяца', '12 месяцев'], 'Цена договорная'),
    ('novinki', ['НОВИНКИ', '2026–2027'], ['Самые ожидаемые игры на PS5', 'Предзаказ и установка в день выхода'],
     ['grand-theft-auto-vi', '007-first-light', 'marvel-s-wolverine-deluxe', 'resident-evil-9-requiem',
      'ghost-of-yotei', 'crimson-desert', 'death-stranding-2', 'saros-deluxe', 'call-of-duty-black-ops-7',
      'battlefield-6', 'onimusha-way-of-the-sword', 'silent-hill-f'],
     ['PS5', 'Предзаказ', 'В день выхода'], 'Цена договорная'),
]

if __name__ == '__main__':
    for a in ADS:
        make(*a)
    wall()
    print('ok', OUT)
