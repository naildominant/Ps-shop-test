# OLXIK week 2: "what you get" cards for 7 games, ru and uz. 1200x900. Covers from data/covers-official.
# Art: covers from the owner's channel @psshopgo (posts 766, 1117, 1103, 332).
import sys; sys.path.insert(0, "scripts")
from psfx import *
W, H = 1200, 900; OUT = "output/olx/week2/"; GOLD, TXT, CARD = (255, 205, 120), (242, 239, 255), (22, 18, 52)
C = "assets/covers/"

def save(bg, n): grain(bg, 3, seed=2).convert("RGB").save(OUT + n + ".jpg", quality=92, optimize=True, progressive=True)
def mark(bg):
    bg.alpha_composite(logo(96), (44, 34)); spaced(ImageDraw.Draw(bg), (W - 40, H - 44), "PS SHOP", font("unbounded", 22, "Bold"), TXT, 5, "r")
def blurred(path, dark=.62):
    a = Image.open(path).convert("RGB"); k = W / a.width; a = a.resize((W, int(a.height * k)), Image.LANCZOS).crop((0, 100, W, 1000))
    bg = a.filter(ImageFilter.GaussianBlur(40)).convert("RGBA"); s = np.zeros((H, W, 4)); s[..., :3] = (12, 6, 34)
    s[..., 3] = np.clip(dark + .3 * (1 - np.linspace(0, 1, W) / .7), 0, .93)[None, :] * 255
    bg.alpha_composite(Image.fromarray(s.astype("uint8"))); return bg
def put(bg, path, w, cx, cy, edge, yaw=-14, roll=-3, depth=18):
    c = card3d(Image.open(path), w, Cam(cx, cy, yaw=yaw, pitch=5, roll=roll, focal=1900), (W, H), depth=depth, rad=28, edge=edge)
    shadow(bg, c, (0, 0), (-22, 36), 38, .9); glow(bg, c, (0, 0), 50, 1, edge[1]); bg.alpha_composite(c)
def fit(d, t, mx, size):
    while d.textlength(t, font=font("unbounded", size, "Black")) > mx: size -= 2
    return size
def cover(name, bgart, cards, edge, big, small, mx=540, dark=.62):
    bg = blurred(bgart, dark)
    for a in cards: put(bg, a[0], *a[1:4], edge, *a[4:])
    mark(bg); d = ImageDraw.Draw(bg); sizes = [fit(d, t, mx, s) for t, s, _ in big]
    y = 150 + max(0, (440 - sum(s * 1.16 for s in sizes)) / 2)
    for (t, _, col), s in zip(big, sizes):
        d.text((50, y), t, font=font("unbounded", s, "Black"), fill=col); y += s * 1.16
    d.text((52, 660), small[0], font=font("unbounded", 54, "Bold"), fill=TXT); d.text((52, 735), small[1], font=font("unbounded", 54, "Bold"), fill=GOLD)
    save(bg, name)
def info(name, art, head, rows):
    bg = blurred(art, .7); mark(bg); d = ImageDraw.Draw(bg)
    d.text((170, 82), head, font=font("unbounded", fit(d, head, 960, 50), "Bold"), fill=TXT, anchor="lm")
    for i, (a, b) in enumerate(rows):
        y = 170 + i * 168; l = Image.new("RGBA", (W, H), (0, 0, 0, 0))
        ImageDraw.Draw(l).rounded_rectangle((50, y, W - 50, y + 148), 28, fill=CARD + (225,), outline=(130, 100, 240), width=2); bg.alpha_composite(l)
        d = ImageDraw.Draw(bg); d.ellipse((82, y + 38, 154, y + 110), fill=GOLD); d.line([(101, y + 75), (114, y + 89), (137, y + 60)], fill=(30, 18, 60), width=9, joint="curve")
        d.text((186, y + 52), a, font=font("unbounded", 40, "Bold"), fill=GOLD, anchor="lm"); d.text((186, y + 104), b, font=font("manrope", 33, "SemiBold"), fill=TXT, anchor="lm")
    save(bg, name)
RU, UZ = ("Навсегда", "гарантия 5 лет"), ("Umrbod", "5 yil kafolat")
IRU = [("Навсегда", "Без ежемесячных платежей"), ("Гарантия 5 лет", "Восстановим, заменим или вернём деньги"), ("Удалённо", "Консоль никуда везти не нужно"), ("Поддержка 24/7", "И после покупки тоже")]
IUZ = [("Umrbod", "Oylik to‘lovlarsiz"), ("5 yil kafolat", "Tiklaymiz, almashtiramiz yoki pulni qaytaramiz"), ("Masofadan", "Konsolni olib borish shart emas"), ("24/7 yordam", "Xariddan keyin ham")]
D = "../data/covers-official/"
G = [("god-of-war-ragnarok", "God of War Ragnarök", 2), ("spider-man-2", "Marvel’s Spider-Man 2", 1), ("the-last-of-us-part-2-remastered", "The Last of Us Part II", 2),
     ("elden-ring", "Elden Ring", 2), ("hogwarts-legacy", "Hogwarts Legacy", 2), ("ghost-of-yotei", "Ghost of Yōtei", 1), ("red-dead-redemption-2", "Red Dead Redemption 2", 2)]
import os; os.makedirs(OUT, exist_ok=True)
for slug, name, n in G:
    for lg, INF in (("ru", IRU), ("uz", IUZ)):
        pl = "PS5" if n == 1 else ("PS4 и PS5" if lg == "ru" else "PS4 va PS5")
        info(slug + "_info_" + lg, D + slug + ".jpg", name + " · " + pl, INF)

# --- Week 1 format covers (dark card, big title, "Навсегда / гарантия 5 лет", cover on the right) ---
FIRE, GREEN = ((255, 190, 90), (255, 90, 40)), ((190, 220, 255), (110, 140, 255))
GOLDE, ICE, VIO = ((255, 225, 90), (255, 190, 30)), ((150, 220, 255), (90, 140, 255)), ((230, 170, 255), (150, 110, 255))
T = {"god-of-war-ragnarok": ([("GOD OF", 130, TXT), ("WAR", 190, TXT), ("RAGNARÖK", 100, GOLD)], FIRE),
     "spider-man-2": ([("SPIDER-", 130, TXT), ("MAN", 150, TXT), ("2", 200, GOLD)], VIO),
     "the-last-of-us-part-2-remastered": ([("THE LAST", 120, TXT), ("OF US", 150, TXT), ("PART II", 120, GOLD)], GREEN),
     "elden-ring": ([("ELDEN", 150, TXT), ("RING", 190, GOLD)], GOLDE),
     "hogwarts-legacy": ([("HOGWARTS", 100, TXT), ("LEGACY", 120, GOLD)], GOLDE),
     "ghost-of-yotei": ([("GHOST", 150, TXT), ("OF", 110, TXT), ("YŌTEI", 150, GOLD)], FIRE),
     "red-dead-redemption-2": ([("RED DEAD", 120, TXT), ("REDEMPTION", 80, TXT), ("2", 200, GOLD)], FIRE)}
for slug, (big, edge) in T.items():
    for lg, SM in (("ru", RU), ("uz", UZ)):
        cover(slug + "_cover_" + lg, D + slug + ".jpg", [(D + slug + ".jpg", 500, 920, 450)], edge, big, SM, 520, .72)
