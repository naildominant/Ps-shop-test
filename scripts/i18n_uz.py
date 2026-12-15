"""Узбекская версия сайта (латиница). Русский текст -> узбекский.

Перевод делается при сборке: scripts/build.py берёт готовую русскую страницу и заменяет тексты.
Чтобы поправить перевод — измените строку справа. Названия игр и отзывы клиентов не переводим.
"""
import re

# Полные тексты (совпадение всей строки/фразы)
UZ = {
    # шапка, меню, подвал
    'PS SHOP — игры для PS4 и PS5 в Ташкенте': 'PS SHOP — Toshkentda PS4 va PS5 uchun o‘yinlar',
    'К содержимому': 'Asosiy qismga o‘tish',
    'Каталог': 'Katalog',
    'Подписки': 'Obunalar',
    'Аренда PS5': 'PS5 ijarasi',
    'Установка': 'O‘rnatish',
    'Отзывы': 'Fikrlar',
    'Акции': 'Aksiyalar',
    'О нас': 'Biz haqimizda',
    'PS SHOP — на главную': 'PS SHOP — bosh sahifa',
    'Разделы': 'Bo‘limlar',
    'Найти игру': 'O‘yin qidirish',
    'Поиск': 'Qidiruv',
    'Корзина': 'Savat',
    'Закрыть': 'Yopish',
    'Магазин': 'Do‘kon',
    'Каталог игр': 'O‘yinlar katalogi',
    'Подписки PS Plus и EA Play': 'PS Plus va EA Play obunalari',
    'Как происходит установка': 'O‘rnatish qanday bo‘ladi',
    'Связь': 'Aloqa',
    'По всем вопросам': 'Barcha savollar bo‘yicha',
    'Telegram-канал': 'Telegram-kanal',
    'Сообщество игроков': 'O‘yinchilar hamjamiyati',
    'Цифровые игры и подписки для PlayStation 4 и PlayStation 5 в Ташкенте. Работаем более 3 лет. На связи 24/7.':
        'Toshkentda PlayStation 4 va PlayStation 5 uchun raqamli o‘yinlar va obunalar. 3 yildan ortiq ishlayapmiz. 24/7 aloqadamiz.',
    'PS SHOP — независимый магазин. PlayStation, PS4 и PS5 — товарные знаки их владельцев.':
        'PS SHOP — mustaqil do‘kon. PlayStation, PS4 va PS5 — o‘z egalarining savdo belgilari.',
    'Главная': 'Bosh sahifa',
    'Навигация': 'Navigatsiya',
    # главная
    'Предзаказ': 'Oldindan buyurtma',
    'Выход 19 ноября': '19-noyabrda chiqadi',
    'Джейсон, Люсия и Вайс-Сити. Оформите заранее, и в день релиза игра уже будет на вашей консоли.':
        'Jeyson, Lyusiya va Vays-Siti. Oldindan rasmiylashtiring — chiqqan kuniyoq o‘yin konsolingizda bo‘ladi.',
    'дней': 'kun', 'часов': 'soat', 'минут': 'daqiqa', 'секунд': 'soniya',
    'GTA 6 уже вышла': 'GTA 6 allaqachon chiqdi',
    'Уже вышла': 'Chiqdi',
    'Количество ограничено': 'Soni cheklangan',
    'Джейсон, Люсия и Вайс-Сити. GTA 6 уже вышла. Количество ограничено, успейте оформить.': 'Jeyson, Lyusiya va Vays-Siti. GTA 6 allaqachon chiqdi. Soni cheklangan, ulgurib qoling.',
    'Оформить': 'Rasmiylashtirish',
    'Наши клиенты заходят в игру 18 ноября в 23:30.': 'Mijozlarimiz o‘yinga 18-noyabr soat 23:30 da kirishadi.',
    'До выхода GTA 6': 'GTA 6 chiqishigacha',
    'Подбросить геймпад': 'Geympadni otish',
    'жмяк!': 'bos!',
    'Почему PS SHOP': 'Nega PS SHOP',
    'Подключим дистанционно': 'Masofadan ulab beramiz',
    'Консоль никуда везти не нужно': 'Konsolni hech qayerga olib borish shart emas',
    'Гарантия': 'Kafolat',
    'Работоспособность, замена или возврат': 'Ishlashi, almashtirish yoki pulni qaytarish',
    'На связи 24/7': '24/7 aloqadamiz',
    'Поможем и после покупки': 'Xariddan keyin ham yordam beramiz',
    'Для PS4 и PS5': 'PS4 va PS5 uchun',
    'Хиты': 'Xitlar', 'Хит': 'Xit',
    'Смотреть все': 'Hammasini ko‘rish',
    'от': 'dan',
    'Новинки': 'Yangiliklar', 'Новинка': 'Yangi',
    'Акция': 'Aksiya',
    'Предзаказы': 'Oldindan buyurtmalar',
    'Сотни игр по подписке, онлайн с друзьями и облачные сохранения. Есть EA Play.':
        'Obuna bo‘yicha yuzlab o‘yinlar, do‘stlar bilan onlayn va bulutli saqlash. EA Play ham bor.',
    'сум': 'so‘m',
    'сум / месяц': 'so‘m / oy',
    'Выбрать подписку': 'Obunani tanlash',
    'Привезём консоль с двумя джойстиками, установим и настроим у вас дома в Ташкенте.':
        'Konsolni ikkita joystik bilan olib kelamiz, Toshkentda uyingizda o‘rnatib, sozlab beramiz.',
    'сум / сутки': 'so‘m / sutka',
    'Смотреть цены': 'Narxlarni ko‘rish',
    'Играть вместе': 'Birga o‘ynash',
    'До 200 000 сум': '200 000 so‘m gacha',
    'Все отзывы': 'Barcha fikrlar',
    'Для VR': 'VR uchun',
    'Доп. услуги': 'Qo‘shimcha xizmatlar',
    'Чистка консоли': 'Konsolni tozalash',
    'Почистим вашу PS4 или PS5. Стоимость и сроки подскажем в Telegram.': 'PS4 yoki PS5 ingizni tozalab beramiz. Narxi va muddatini Telegramda aytamiz.',
    'Узнать цену': 'Narxini bilish',
    'Аксессуары': 'Aksessuarlar',
    'Поможем подобрать аксессуары для PlayStation. Наличие и цены — в Telegram.': 'PlayStation uchun aksessuar tanlashga yordam beramiz. Bor-yo‘qligi va narxlari — Telegramda.',
    'Гарантии': 'Kafolatlar',
    'Отзывы клиентов': 'Mijozlar fikrlari',
    'Игра работает': 'O‘yin ishlaydi',
    'Игра запустится и будет работать. Если что-то пойдёт не так, разберёмся сразу, а не «когда-нибудь».':
        'O‘yin ishga tushadi va ishlaydi. Biror narsa chiqsa, «qachondir» emas, darhol hal qilamiz.',
    'Замена или возврат': 'Almashtirish yoki qaytarish',
    'Если проблему не получилось решить, заменим игру или вернём деньги. Без долгих споров.':
        'Muammoni hal qilib bo‘lmasa, o‘yinni almashtiramiz yoki pulni qaytaramiz. Uzoq bahslarsiz.',
    'Аккаунт в безопасности': 'Akkaunt xavfsiz',
    'Игра ставится через отдельного пользователя на консоли. Ваш личный профиль и данные остаются нетронутыми.':
        'O‘yin konsoldagi alohida foydalanuvchi orqali o‘rnatiladi. Shaxsiy profilingiz va ma’lumotlaringizga tegilmaydi.',
    'Понятная инструкция': 'Tushunarli yo‘riqnoma',
    'Пришлём подробную пошаговую инструкцию. Справится даже тот, кто впервые держит джойстик.':
        'Batafsil qadam-baqadam yo‘riqnoma yuboramiz. Joystikni birinchi marta ushlagan odam ham uddalaydi.',
    'Не пропадаем после оплаты. Пишите в любое время: подскажем, поможем, быстро решим.':
        'To‘lovdan keyin yo‘qolib qolmaymiz. Istalgan vaqtda yozing: maslahat beramiz, yordam beramiz, tez hal qilamiz.',
    # чат
    'Помощник': 'Yordamchi',
    'Помощник PS SHOP': 'PS SHOP yordamchisi',
    'Открыть чат-помощник': 'Chat-yordamchini ochish',
    'Чат-помощник PS SHOP': 'PS SHOP chat-yordamchisi',
    'Закрыть чат': 'Chatni yopish',
    'Сообщение': 'Xabar',
    'Название игры или вопрос': 'O‘yin nomi yoki savol',
    'Отправить': 'Yuborish',
    # каталог
    'Каталог игр для PS4 и PS5 — PS SHOP': 'PS4 va PS5 uchun o‘yinlar katalogi — PS SHOP',
    'Все игры из нашего канала с актуальными ценами для PS4 и PS5.': 'Kanalimizdagi barcha o‘yinlar, PS4 va PS5 uchun dolzarb narxlar bilan.',
    'Все': 'Hammasi',
    'Русская озвучка': 'Rus tilida ovoz',
    'На русском': 'Rus tilida',
    'Для компании': 'Kompaniya uchun',
    'Сортировка': 'Saralash',
    'Сначала новые': 'Avval yangilari',
    'Сначала дешевле': 'Avval arzonlari',
    'Сначала дороже': 'Avval qimmatlari',
    'По алфавиту': 'Alifbo bo‘yicha',
    'Фильтры': 'Filtrlar',
    'Не нашли нужную игру?': 'Kerakli o‘yinni topmadingizmi?',
    'Напишите нам, найдём за 10 минут.': 'Bizga yozing, 10 daqiqada topamiz.',
    'Написать в Telegram': 'Telegramga yozish',
    'Показать ещё': 'Yana ko‘rsatish',
    # подписки
    'Подписки PS Plus и EA Play в Ташкенте — PS SHOP': 'Toshkentda PS Plus va EA Play obunalari — PS SHOP',
    'PS Plus для PS4 и PS5 и EA Play. Подписка на 12 месяцев выходит выгоднее всего: один раз оформили и играете весь год.':
        'PS4 va PS5 uchun PS Plus hamda EA Play. 12 oylik obuna eng foydalisi: bir marta rasmiylashtirasiz — yil bo‘yi o‘ynaysiz.',
    'Онлайн-игры с друзьями, ежемесячные игры и облачные сохранения.': 'Do‘stlar bilan onlayn o‘yinlar, har oylik o‘yinlar va bulutli saqlash.',
    '1 месяц': '1 oy', '3 месяца': '3 oy', '12 месяцев': '12 oy',
    'В корзину': 'Savatga',
    'В корзине': 'Savatda',
    'Выгоднее всего': 'Eng foydali',
    'Всё из Essential и каталог из сотен игр для PS4 и PS5.': 'Essential’dagi hammasi va PS4, PS5 uchun yuzlab o‘yinlar katalogi.',
    'Всё из Extra, классические игры и пробные версии новинок.': 'Extra’dagi hammasi, klassik o‘yinlar va yangiliklarning sinov versiyalari.',
    'Что входит': 'Nimalar kiradi',
    'Большая коллекция игр EA: спорт, гонки, экшен и кооператив.': 'EA o‘yinlarining katta to‘plami: sport, poyga, ekshn va kooperativ.',
    'Полный список на сайте EA': 'To‘liq ro‘yxat EA saytida',
    'Подписки оформляются так же, как игры: добавьте в корзину и отправьте заявку. Подключим дистанционно.':
        'Obunalar ham o‘yinlar kabi rasmiylashtiriladi: savatga qo‘shing va ariza yuboring. Masofadan ulab beramiz.',
    'PS Plus Essential, Extra и Deluxe (Premium) на 1, 3 и 12 месяцев, EA Play. Цены в сумах, подключим дистанционно.':
        'PS Plus Essential, Extra va Deluxe (Premium) 1, 3 va 12 oyga, EA Play. Narxlar so‘mda, masofadan ulab beramiz.',
    # аренда
    'Аренда PS5 в Ташкенте — PS SHOP': 'Toshkentda PS5 ijarasi — PS SHOP',
    'Привезём PlayStation 5, установим и настроим у вас дома. Отлично для вечера с друзьями или турнира в FC.':
        'PlayStation 5 ni olib kelamiz, uyingizda o‘rnatib, sozlab beramiz. Do‘stlar bilan kecha yoki FC turniri uchun ajoyib.',
    'Забронировать в Telegram': 'Telegramda band qilish',
    'Группа аренды @psshop_arenda': 'Ijara guruhi @psshop_arenda',
    'PlayStation 5 и 2 джойстика: играйте вдвоём': 'PlayStation 5 va 2 ta joystik: ikki kishi o‘ynang',
    'Игры по подписке PS Plus': 'PS Plus obunasidagi o‘yinlar',
    'Доставка по Ташкенту': 'Toshkent bo‘ylab yetkazib berish',
    'Установка и настройка у вас дома': 'Uyingizda o‘rnatish va sozlash',
    'Прокат': 'Ijara', 'сутки': 'sutka', 'суток': 'sutka',
    'Продление': 'Uzaytirish',
    'Бронирование': 'Band qilish',
    'Чтобы забронировать консоль, внесите предоплату': 'Konsolni band qilish uchun oldindan to‘lov qiling',
    'Мы бронируем консоль за вами': 'Konsolni siz uchun band qilamiz',
    'Готовим консоль для вас': 'Konsolni siz uchun tayyorlaymiz',
    # установка
    'Как происходит установка игры — PS SHOP': 'O‘yin qanday o‘rnatiladi — PS SHOP',
    'Пять простых шагов, и игра на вашей консоли. Приезжать никуда не нужно, а если запутаетесь, проведём за руку.':
        'Beshta oddiy qadam — va o‘yin konsolingizda. Hech qayerga borish shart emas, adashsangiz, qo‘lingizdan ushlab o‘tkazamiz.',
    'Получаете данные аккаунта': 'Akkaunt ma’lumotlarini olasiz',
    'После оплаты пришлём логин и пароль от аккаунта с игрой, плюс подробную инструкцию.':
        'To‘lovdan keyin o‘yinli akkauntning login va parolini, yana batafsil yo‘riqnoma yuboramiz.',
    'Добавляете нового пользователя': 'Yangi foydalanuvchi qo‘shasiz',
    'На PlayStation выберите «Добавить пользователя» и войдите с нашими данными. Ваш аккаунт остаётся на месте: на одной консоли помещается до 16 аккаунтов.':
        'PlayStation’da «Foydalanuvchi qo‘shish»ni tanlang va bizning ma’lumotlar bilan kiring. Akkauntingiz joyida qoladi: bitta konsolda 16 tagacha akkaunt sig‘adi.',
    'Открываете Библиотеку': 'Kutubxonani ochasiz',
    'Войдите в новый профиль и откройте «Библиотеку». Игра уже ждёт там.': 'Yangi profilga kiring va «Kutubxona»ni oching. O‘yin o‘sha yerda kutyapti.',
    'Устанавливаете и играете': 'O‘rnatasiz va o‘ynaysiz',
    'Нажмите «Загрузить», дождитесь окончания установки и запускайте игру.': '«Yuklab olish»ni bosing, o‘rnatish tugashini kuting va o‘yinni ishga tushiring.',
    'Мы рядом на каждом шаге': 'Har bir qadamda yoningizdamiz',
    'Если что-то непонятно, пишите в Telegram: подскажем по шагам или подключим дистанционно. Всё под ключ.':
        'Biror narsa tushunarsiz bo‘lsa, Telegramga yozing: qadam-baqadam tushuntiramiz yoki masofadan ulab beramiz. Hammasi tayyor holda.',
    'Выбрать игру': 'O‘yin tanlash',
    'Задать вопрос в Telegram': 'Telegramda savol berish',
    'Как установить игру из PS SHOP на PS4 или PS5: пять простых шагов, инструкция и поддержка 24/7.':
        'PS SHOP’dan o‘yinni PS4 yoki PS5’ga qanday o‘rnatish: beshta oddiy qadam, yo‘riqnoma va 24/7 yordam.',
    # отзывы
    'Отзывы клиентов — PS SHOP': 'Mijozlar fikrlari — PS SHOP',
    'Что пишут наши клиенты. Ещё сотни отзывов — в нашей группе в Telegram.': 'Mijozlarimiz nima yozishadi. Yana yuzlab fikrlar — Telegramdagi guruhimizda.',
    'Все отзывы в Telegram': 'Barcha fikrlar Telegramda',
    'Отзывы клиентов PS SHOP о покупке игр и подписок для PS4 и PS5 в Ташкенте.': 'Toshkentda PS4 va PS5 uchun o‘yin va obuna xaridi haqida PS SHOP mijozlari fikrlari.',
    'Отзыв в Telegram': 'Telegramdagi fikr',
    # о нас
    'О нас — PS SHOP': 'Biz haqimizda — PS SHOP',
    'Привет! Мы — PS SHOP, и мы такое же сообщество игроков, как и вы. Всё началось с простой мысли: в Ташкенте купить игру для PlayStation должно быть так же легко, как включить консоль. Без поездок по городу, переплат и сомнений, заработает ли.':
        'Salom! Biz — PS SHOP, va biz ham xuddi siz kabi o‘yinchilar hamjamiyatimiz. Hammasi oddiy fikrdan boshlangan: Toshkentda PlayStation uchun o‘yin sotib olish konsolni yoqishdek oson bo‘lishi kerak. Shahar bo‘ylab yurishlarsiz, ortiqcha to‘lovlarsiz va «ishlarmikan?» degan shubhalarsiz.',
    'Мы работаем уже более 3 лет. За это время через нас прошли сотни игр и подписок, и за каждой стоит конкретный человек: кто-то собирал друзей на вечер FC, кто-то покупал первую игру ребёнку, кто-то наконец добрался до игры, о которой давно мечтал. Для нас нет «маленьких» заказов — мы ценим каждого клиента и помним, что вы выбрали нас.':
        'Biz 3 yildan ortiq ishlayapmiz. Shu vaqt ichida qo‘limizdan yuzlab o‘yin va obunalar o‘tdi, har birining ortida aniq bir inson turibdi: kimdir do‘stlarini FC kechasiga yig‘gan, kimdir farzandiga birinchi o‘yinini olgan, kimdir nihoyat uzoq orzu qilgan o‘yiniga yetgan. Biz uchun «kichik» buyurtma yo‘q — har bir mijozni qadrlaymiz va bizni tanlaganingizni unutmaymiz.',
    'Мы на связи 24/7 и не пропадаем после оплаты: поможем с установкой, подскажем, решим любой вопрос. А если у вас есть идея, как сделать PS SHOP лучше, — пишите, мы всегда открыты к предложениям.':
        'Biz 24/7 aloqadamiz va to‘lovdan keyin yo‘qolib qolmaymiz: o‘rnatishda yordam beramiz, maslahat beramiz, har qanday savolni hal qilamiz. PS SHOP’ni yanada yaxshi qilish bo‘yicha g‘oyangiz bo‘lsa — yozing, takliflarga doim ochiqmiz.',
    'Спасибо, что вы с нами. Увидимся в игре!': 'Biz bilan ekaningiz uchun rahmat. O‘yinda ko‘rishamiz!',
    'Основатель и CEO — Наиль Гайнуллин': 'Asoschi va CEO — Nail Gaynullin',
    'Написать нам': 'Bizga yozish',
    'Сообщество игроков в Telegram': 'Telegramdagi o‘yinchilar hamjamiyati',
    'PS SHOP — сообщество игроков из Ташкента. Цифровые игры и подписки для PS4 и PS5, работаем более 3 лет.':
        'PS SHOP — Toshkentdagi o‘yinchilar hamjamiyati. PS4 va PS5 uchun raqamli o‘yinlar va obunalar, 3 yildan ortiq ishlayapmiz.',
    # акции
    'Акции и скидки на игры PS4 и PS5 — PS SHOP': 'PS4 va PS5 o‘yinlariga aksiya va chegirmalar — PS SHOP',
    'Скидки из нашего Telegram-канала. Когда акция заканчивается, снова действует обычная цена.':
        'Telegram-kanalimizdagi chegirmalar. Aksiya tugagach, yana odatiy narx amal qiladi.',
    'Акция завершилась': 'Aksiya tugadi',
    'Пост в канале': 'Kanaldagi post',
    'Скидки и акции на игры для PlayStation 4 и 5 в PS SHOP.': 'PS SHOP’da PlayStation 4 va 5 o‘yinlariga chegirma va aksiyalar.',
    'Сейчас акций нет': 'Hozir aksiyalar yo‘q',
    'Следите за каналом: скидки появляются там первыми.': 'Kanalni kuzatib boring: chegirmalar birinchi bo‘lib o‘sha yerda chiqadi.',
    # 404
    'Страница не найдена — PS SHOP': 'Sahifa topilmadi — PS SHOP',
    'Такой страницы нет': 'Bunday sahifa yo‘q',
    'Возможно, игру убрали из каталога. Посмотрите похожие или напишите нам.': 'Ehtimol, o‘yin katalogdan olib tashlangan. O‘xshashlarini ko‘ring yoki bizga yozing.',
    'Открыть каталог': 'Katalogni ochish',
    'Страница не найдена': 'Sahifa topilmadi',
    # страница игры
    'Цифровая версия. Подключим дистанционно.': 'Raqamli versiya. Masofadan ulab beramiz.',
    'Предзаказ: игра станет доступна в день выхода.': 'Oldindan buyurtma: o‘yin chiqqan kuni ochiladi.',
    'Язык': 'Til', 'Издание': 'Nashr', 'Игроков': 'O‘yinchilar', 'Платформа': 'Platforma', 'Дата выхода': 'Chiqish sanasi',
    'Русские субтитры': 'Rus tilida subtitrlar',
    'Английский язык': 'Ingliz tili',
    'Уточните у менеджера': 'Menejerdan aniqlang',
    'Геймплей': 'Geympley',
    'Популярное': 'Ommabop',
    'Похожие игры': 'O‘xshash o‘yinlar',
    'Для игры нужен шлем PS VR / PS VR2.': 'O‘yin uchun PS VR / PS VR2 shlemi kerak.',
    'Для этой игры нужна подписка PS Plus.': 'Bu o‘yin uchun PS Plus obunasi kerak.',
    'Платформа ': 'Platforma ',
}

# Шаблоны: (регулярное выражение по русскому тексту, замена)
PATTERNS = [
    (r'^(\S+) \(онлайн\)$', r'\1 (onlayn)'),
    (r'^(\d+) \(онлайн до (\d+)\)$', r'\1 (onlayn, \2 gacha)'),
    (r'^В корзину: (.+)$', r'Savatga: \1'),
    (r'^([\d\s]+) сум$', r'\1 so‘m'),
    (r'^Вы вносите предоплату ([\d\s]+) сум$', r'Siz \1 so‘m oldindan to‘laysiz'),
    (r'^Аренда PlayStation 5 в Ташкенте: ([\d\s]+) сум в сутки, доставка, установка и настройка дома\.$', r'Toshkentda PlayStation 5 ijarasi: sutkasiga \1 so‘m, yetkazib berish, uyda o‘rnatish va sozlash.'),
    (r'^сейчас ([\d\s]+) сум$', r'hozir \1 so‘m'),
    (r'^Экономия ([\d\s]+) сум$', r'\1 so‘m tejaysiz'),
    (r'^([\d\s]+) сум/сутки$', r'\1 so‘m/sutka'),
    (r'^(\d+) игр$', r'\1 ta o‘yin'),
    (r'^от ([\d\s]+)$', r'\1 dan'),
    (r'^Действует до (\d\d\.\d\d)$', r'\1 gacha amal qiladi'),
    (r'^Акция до (\d\d\.\d\d)$', r'Aksiya \1 gacha'),
    (r'^(.+) — ([\d\s]+) сум для (PS4 и PS5|PS5|PS4) \| PS SHOP$', lambda m: f'{m.group(1)} — {m.group(3).replace(" и ", " va ")} uchun {m.group(2)} so‘m | PS SHOP'),
    (r'^(.+) — ([\d\s]+) сум \| PS SHOP$', r'\1 — \2 so‘m | PS SHOP'),
    (r'^(.+) — ([\d\s]+) сум$', r'\1 — \2 so‘m'),
    (r'^(.+) для (PS4 и PS5|PS5|PS4): (от )?([\d\s]+) сум\. (.+?)\. Подключим дистанционно, гарантия, на связи 24/7\.$',
     lambda m: f'{m.group(1)} — {m.group(2).replace(" и ", " va ")} uchun {m.group(4)} so‘m{" dan" if m.group(3) else ""}. {UZ.get(m.group(5), m.group(5))}. Masofadan ulab beramiz, kafolat, 24/7 aloqadamiz.'),
    (r'^(\d+) цифровых игр для PlayStation 4 и 5, подписки PS Plus и аренда PS5\. Подключим дистанционно, гарантия, на связи 24/7\.$',
     r'PlayStation 4 va 5 uchun \1 ta raqamli o‘yin, PS Plus obunalari va PS5 ijarasi. Masofadan ulab beramiz, kafolat, 24/7 aloqadamiz.'),
    (r'^(\d+) игр для PlayStation 4 и 5 с ценами в сумах\. Поиск, фильтры, предзаказы и хиты\.$',
     r'PlayStation 4 va 5 uchun \1 ta o‘yin, narxlar so‘mda. Qidiruv, filtrlar, oldindan buyurtmalar va xitlar.'),
]


# Названия игр, записанные в канале по-русски: на узбекской версии — оригинальное название.
TITLES = {
    'Черепашки Ниндзя: The Cowabunga Collection': 'Teenage Mutant Ninja Turtles: The Cowabunga Collection',
    'ТАЧКИ 3: ГОНКИ': 'CARS 3: DRIVEN TO WIN',
    'ВЕДЬМАК 3: ДИКАЯ ОХОТА': 'THE WITCHER 3: WILD HUNT',
    'RESIDENT EVIL REMAKE TRILOGY (4 ЧАСТИ СРАЗУ)': 'RESIDENT EVIL REMAKE TRILOGY (4 QISM BIRGA)',
    'RESIDENT EVIL RACCOON CITY EDITION (3 ИГРЫ)': 'RESIDENT EVIL RACCOON CITY EDITION (3 O‘YIN)',
}


def tr(text):
    """Перевод одной строки (текст между тегами или значение атрибута)."""
    core = text.strip()
    if not core or not re.search(r'[А-Яа-яЁё]', core):
        return text
    key = core.replace('\xa0', ' ')  # в ценах неразрывные пробелы
    if key in UZ:
        return text.replace(core, UZ[key])
    for rx, rep in PATTERNS:
        if re.match(rx, key):
            return text.replace(core, re.sub(rx, rep, key))
    return text


# ---- PS Shop Prime (приставки и аксессуары) ----
UZ.update({
    'PS Shop Prime: приставки и аксессуары PlayStation в Ташкенте': 'PS Shop Prime: Toshkentda PlayStation konsollari va aksessuarlari',
    'PS5 Slim, PS5 Pro, DualSense, PULSE, PlayStation Portal и PS VR2 в Ташкенте. Оригинал, проверка при вас, доставка по Ташкенту бесплатно.': 'Toshkentda PS5 Slim, PS5 Pro, DualSense, PULSE, PlayStation Portal va PS VR2. Original, sizning ko‘z o‘ngingizda tekshiruv, Toshkent bo‘ylab yetkazib berish bepul.',
    'Приставки и аксессуары PlayStation': 'PlayStation konsollari va aksessuarlari',
    'PS5, геймпады, наушники, Portal и PS VR2. Пишите менеджеру: уточнит точную цену и наличие.': 'PS5, geympadlar, quloqchinlar, Portal va PS VR2. Menejerga yozing: aniq narx va mavjudligini aytadi.',
    'Связаться с менеджером': 'Menejer bilan bog‘lanish',
    'Позвонить': 'Qo‘ng‘iroq qilish',
    'Менеджер Руслан:': 'Menejer Ruslan:',
    'Что у нас есть': 'Bizda nima bor',
    'Цены указаны «от». Точную цену и наличие подтвердит менеджер.': 'Narxlar «dan» ko‘rinishida. Aniq narx va mavjudligini menejer tasdiqlaydi.',
    'Как купить': 'Qanday sotib olish',
    'Пишете менеджеру': 'Menejerga yozasiz',
    'Он уточняет точную цену и наличие': 'U aniq narx va mavjudligini aytadi',
    'Предоплата 50% или 100%': 'Oldindan to‘lov 50% yoki 100%',
    'Доставка по Ташкенту бесплатно, в регионы по договорённости': 'Toshkent bo‘ylab yetkazib berish bepul, viloyatlarga kelishuv asosida',
    'Остаток после доставки': 'Qolgan summa yetkazib berilgandan keyin',
    'Почему PS SHOP': 'Nega PS SHOP',
    'Оригинал': 'Original',
    'Только официальная продукция Sony': 'Faqat Sony rasmiy mahsulotlari',
    'Проверка при вас': 'Sizning ko‘z o‘ngingizda tekshiruv',
    'Проверяете технику при получении': 'Texnikani olayotganda tekshirasiz',
    'Игры и PS Plus сразу': 'O‘yinlar va PS Plus darhol',
    'Ставим игры и подписку PS Plus на ваш аккаунт от PS SHOP': 'O‘yinlar va PS Plus obunasini PS SHOP’dan sizning akkauntingizga o‘rnatamiz',
    'Выберите технику, остальное сделаем мы': 'Texnikani tanlang, qolganini biz qilamiz',
    'Цвет': 'Rang',
    'Не нашли нужную модель?': 'Kerakli modelni topmadingizmi?',
    'Напишите менеджеру, он подберёт технику под ваш бюджет.': 'Menejerga yozing, u byudjetingizga mos texnika tanlab beradi.',
    'Смотреть Prime': 'Prime’ni ko‘rish',
    'PS Shop Prime: приставки и аксессуары': 'PS Shop Prime: konsollar va aksessuarlar',
    # названия и описания товаров
    'PS5 Slim с дисководом': 'PS5 Slim diskovod bilan',
    'Без дисковода, игры в цифровом виде': 'Diskovodsiz, o‘yinlar raqamli ko‘rinishda',
    'Играйте с дисков и цифровых игр': 'Disklardan va raqamli o‘yinlardan o‘ynang',
    'Самая мощная PS5: 4K и высокая частота кадров': 'Eng kuchli PS5: 4K va yuqori kadr chastotasi',
    'Беспроводной геймпад PS5, 7 цветов': 'PS5 simsiz geympadi, 7 xil rang',
    'Про-геймпад: настройка кнопок и стиков': 'Pro geympad: tugmalar va stiklarni sozlash',
    'Наушники PULSE Elite': 'PULSE Elite quloqchinlari',
    'Беспроводные наушники с планарными динамиками': 'Planar dinamikli simsiz quloqchinlar',
    'Наушники PULSE 3D': 'PULSE 3D quloqchinlari',
    'Беспроводные наушники с объёмным звуком 3D': '3D hajmli tovushli simsiz quloqchinlar',
    'Игры с вашей PS5 на экране 8 дюймов по Wi-Fi': 'PS5 o‘yinlari 8 dyuymli ekranda Wi-Fi orqali',
    'Зарядная станция DualSense': 'DualSense zaryadlash stansiyasi',
    'Заряжает два геймпада одновременно': 'Ikkita geympadni bir vaqtda zaryadlaydi',
    'Виртуальная реальность для PS5 в 4K HDR': 'PS5 uchun virtual reallik 4K HDR da',
    'Белый': 'Oq', 'Чёрный (Midnight Black)': 'Qora (Midnight Black)', 'Синий (Cobalt Blue)': 'Ko‘k (Cobalt Blue)', 'Красный (Cosmic Red)': 'Qizil (Cosmic Red)',
    'Розовый (Nova Pink)': 'Pushti (Nova Pink)', 'Фиолетовый (Galactic Purple)': 'Binafsha (Galactic Purple)', 'Голубой (Starlight Blue)': 'Havorang (Starlight Blue)',
})
PATTERNS.extend([
    (r'^от \$(\d+)$', r'$\1 dan'),
    (r'^PS5 от \$(\d+), DualSense от \$(\d+), PULSE, Portal и PS VR2\. Оригинал, проверка при вас, доставка по Ташкенту бесплатно\.$',
     r'PS5 $1 dan, DualSense $2 dan, PULSE, Portal va PS VR2. Original, sizning ko‘z o‘ngingizda tekshiruv, Toshkent bo‘ylab yetkazib berish bepul.'.replace('$1', r'\1').replace('$2', r'\2')),
])


# ---- Prime: расширенный каталог ----
UZ.update({
    'Приставки и аксессуары PlayStation в Ташкенте': 'Toshkentda PlayStation konsollari va aksessuarlari',
    'PS5 и PS4, геймпады, наушники, аксессуары и диски. Пишите менеджеру: уточнит точную цену и наличие.': 'PS5 va PS4, geympadlar, quloqchinlar, aksessuarlar va disklar. Menejerga yozing: aniq narx va mavjudligini aytadi.',
    'Приставки PS5 и PS4, джойстики DualSense, наушники PULSE, PlayStation Portal, PS VR2, аксессуары и диски в Ташкенте. Оригинал, проверка при вас, доставка по Ташкенту бесплатно.': 'Toshkentda PS5 va PS4 konsollari, DualSense geympadlari, PULSE quloqchinlari, PlayStation Portal, PS VR2, aksessuarlar va disklar. Original, sizning ko‘z o‘ngingizda tekshiruv, Toshkent bo‘ylab yetkazib berish bepul.',
    'Все': 'Hammasi', 'Приставки': 'Konsollar', 'Джойстики': 'Geympadlar', 'Наушники': 'Quloqchinlar', 'Аксессуары': 'Aksessuarlar', 'Диски': 'Disklar',
    'Разделы': 'Bo‘limlar',
    'PS5 первой версии': 'PS5 birinchi versiya',
    'С дисководом или Digital, классический корпус': 'Diskovodli yoki Digital, klassik korpus',
    'Мощная PS4 с поддержкой 4K': '4K qo‘llab-quvvatlaydigan kuchli PS4',
    'Компактная PS4, тысячи игр': 'Ixcham PS4, minglab o‘yinlar',
    'DualSense: коллекционные цвета': 'DualSense: kolleksion ranglar',
    'Chroma Indigo, Pearl, Teal, Sterling Silver, Volcanic Red, Grey Camouflage и другие': 'Chroma Indigo, Pearl, Teal, Sterling Silver, Volcanic Red, Grey Camouflage va boshqalar',
    'DualSense: лимитированные серии': 'DualSense: limitlangan seriyalar',
    'Astro Bot, GTA VI, Gran Turismo 30th': 'Astro Bot, GTA VI, Gran Turismo 30th',
    'Геймпад для PS4': 'PS4 uchun geympad',
    'Наушники PULSE Explore': 'PULSE Explore quloqchinlari',
    'Беспроводные наушники-вкладыши': 'Simsiz quloqchinlar-vkladishlar',
    'Зарядная станция PS VR2 Sense': 'PS VR2 Sense zaryadlash stansiyasi',
    'Заряжает два контроллера PS VR2 Sense': 'Ikkita PS VR2 Sense kontrollerini zaryadlaydi',
    'Панели для PS5 Slim': 'PS5 Slim uchun panellar',
    'Сменные панели разных цветов': 'Turli rangdagi almashtiriladigan panellar',
    'Съёмный дисковод для PS5': 'PS5 uchun ajratiladigan diskovod',
    'Для PS5 Digital, подключается по USB': 'PS5 Digital uchun, USB orqali ulanadi',
    'Вертикальная подставка PS5': 'PS5 uchun vertikal tagligi',
    'USB-адаптер для PULSE Elite и PULSE Explore': 'PULSE Elite va PULSE Explore uchun USB adapter',
    'Подставка для PS5 Slim': 'PS5 Slim uchun tagligi',
    'Камера для стримов и видео на PS5': 'PS5 uchun striming va video kamerasi',
    'Пульт для фильмов и стриминга': 'Filmlar va striming uchun pult',
    'SSD M.2 для PS5': 'PS5 uchun SSD M.2',
    'Больше памяти для игр': 'O‘yinlar uchun ko‘proq xotira',
    'Кабель HDMI': 'HDMI kabeli',
    'Для 4K и высокой частоты кадров': '4K va yuqori kadr chastotasi uchun',
    'Игры на дисках PS4 и PS5': 'PS4 va PS5 disklaridagi o‘yinlar',
    'Хиты и новинки на дисках': 'Disklardagi xitlar va yangiliklar',
})


# ---- Консоли и аксессуары (бывший пункт «PRIME»), 15.12 ----
UZ.update({
    'Консоли и аксессуары': 'Konsollar va aksessuarlar',
    'Консоли и аксессуары PlayStation': 'PlayStation konsollari va aksessuarlari',
    'Консоли и аксессуары PlayStation в Ташкенте: PS5, PS4, DualSense | PS SHOP': 'Toshkentda PlayStation konsollari va aksessuarlari: PS5, PS4, DualSense | PS SHOP',
    'Приставки PS5 и PS4, джойстики DualSense, наушники PULSE, рули, PlayStation Portal, PS VR2 и игры на дисках в Ташкенте. Оригинал, проверка при вас, доставка по Ташкенту бесплатно.': 'Toshkentda PS5 va PS4 konsollari, DualSense geympadlari, PULSE quloqchinlari, rullar, PlayStation Portal, PS VR2 va diskdagi o‘yinlar. Original, sizning ko‘z o‘ngingizda tekshiruv, Toshkent bo‘ylab yetkazib berish bepul.',
    'PS5 и PS4, джойстики, наушники, рули, аксессуары и игры на дисках. Пишите менеджеру: уточнит точную цену и наличие.': 'PS5 va PS4, geympadlar, quloqchinlar, rullar, aksessuarlar va diskdagi o‘yinlar. Menejerga yozing: aniq narx va mavjudligini aytadi.',
    'Смотреть товары': 'Mahsulotlarni ko‘rish',
    'Только оригинальная техника и аксессуары': 'Faqat original texnika va aksessuarlar',
    'Наушники и колонки': 'Quloqchin va kolonkalar', 'Рули': 'Rullar', 'Вариант': 'Variant',
    'Без дисковода, игры в цифровом виде. 1 ТБ или 825 ГБ': 'Diskovodsiz, o‘yinlar raqamli ko‘rinishda. 1 TB yoki 825 GB',
    'Игры на дисках и цифровые. 1 ТБ или 825 ГБ': 'Diskdagi va raqamli o‘yinlar. 1 TB yoki 825 GB',
    'Самая мощная PS5, 2 ТБ: 4K и высокая частота кадров': 'Eng kuchli PS5, 2 TB: 4K va yuqori kadr chastotasi',
    'С дисководом или Digital, 825 ГБ, классический корпус': 'Diskovodli yoki Digital, 825 GB, klassik korpus',
    'Панели для PS5': 'PS5 uchun panellar',
    'Сменные панели разных цветов. Скажите менеджеру модель вашей PS5': 'Turli rangdagi almashtiriladigan panellar. Menejerga PS5 modelingizni ayting',
    'Геймпад для PS4, 4 цвета': 'PS4 uchun geympad, 4 xil rang',
    'Чёрный (Jet Black)': 'Qora (Jet Black)', 'Белый (Glacier White)': 'Oq (Glacier White)', 'Красный (Magma Red)': 'Qizil (Magma Red)', 'Синий (Midnight Blue)': 'Ko‘k (Midnight Blue)',
    'Для PS5 Slim Digital и PS5 Pro': 'PS5 Slim Digital va PS5 Pro uchun',
    'DualSense кастом': 'DualSense kastom',
    'Геймпад в индивидуальном оформлении. На фото обычный DualSense, примеры кастома покажет менеджер': 'Individual dizayndagi geympad. Rasmda oddiy DualSense, kastom namunalarini menejer ko‘rsatadi',
    'Лёгкий': 'Yengil', 'Средний': 'O‘rta', 'Мощный': 'Kuchli',
    'Колонки PULSE Elevate': 'PULSE Elevate kolonkalari', 'Беспроводные колонки для PS5': 'PS5 uchun simsiz kolonkalar',
    'Игровой руль с прямым приводом': 'To‘g‘ridan-to‘g‘ri yuritmali o‘yin ruli', 'Игровой руль с педалями': 'Pedalli o‘yin ruli',
    'Руль Gran Turismo с прямым приводом': 'To‘g‘ridan-to‘g‘ri yuritmali Gran Turismo ruli', 'Руль с прямым приводом и педалями': 'To‘g‘ridan-to‘g‘ri yuritmali va pedalli rul',
    'Nacon Revosim 9 Нм': 'Nacon Revosim 9 Nm',
})
PATTERNS.extend([
    (r'^PS5 от \$(\d+), DualSense от \$(\d+), наушники, рули, PS VR2 и игры на дисках\. Оригинал, проверка при вас, доставка по Ташкенту бесплатно\.$',
     r'PS5 $\1 dan, DualSense $\2 dan, quloqchinlar, rullar, PS VR2 va diskdagi o‘yinlar. Original, sizning ko‘z o‘ngingizda tekshiruv, Toshkent bo‘ylab yetkazib berish bepul.'),
])
