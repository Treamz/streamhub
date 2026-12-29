export const LANGS = ['en', 'uk', 'ru'] as const;
export type Lang = (typeof LANGS)[number];
export const LANG_SHORT: Record<Lang, string> = { en: 'EN', uk: 'UA', ru: 'RU' };

type Keys =
  | 'title' | 'tagline' | 'animeTag' | 'all' | 'none' | 'on'
  | 'sourcesH' | 'sourcesHint' | 'sourcesNone' | 'sourcesWarn'
  | 'catalogsH' | 'catalogsHint' | 'movies' | 'series' | 'searchTag'
  | 'qualityH' | 'qualityHint' | 'q480' | 'qUnknown'
  | 'sortH' | 'sortHint' | 'sortSource' | 'sortQuality'
  | 'linkH' | 'linkHint' | 'install' | 'installIn' | 'copy' | 'copied' | 'copyPrompt' | 'web' | 'language' | 'actions'
  | 'modulesH' | 'modulesHint' | 'moduleUrl' | 'moduleKey' | 'add' | 'checking' | 'remove' | 'moduleDown' | 'moduleAlways' | 'saving' | 'saveFailed' | 'moduleDup' | 'moduleMax'
  | 'searchPh' | 'clear' | 'filterLang' | 'filterKind' | 'kindMovie' | 'kindSeries' | 'kindAnime' | 'onlyOn' | 'resetFilters'
  | 'countOn' | 'shownOn' | 'shownOff' | 'noMatch' | 'expand' | 'collapse' | 'groupSwitch'
  | 'priorityH' | 'priorityHint' | 'priorityQuality' | 'priorityEmpty' | 'resetOrder' | 'moveUp' | 'moveDown' | 'dragHint' | 'showAll' | 'showLess' | 'offByDefault';

export const TEXT: Record<Lang, Record<Keys, string>> = {
  en: {
    title: 'settings', tagline: 'Films, series and anime from many sources in one addon.', animeTag: 'anime', all: 'All', none: 'None', on: 'on',
    sourcesH: 'Sources', sourcesHint: 'Where to look for streams. Sources that are off are not asked.',
    sourcesNone: 'Sources are not available right now.', sourcesWarn: 'Turn on at least one source.',
    catalogsH: 'Catalogs', catalogsHint: 'Rows on the Stremio board and in search.', movies: 'Movies', series: 'Series', searchTag: 'search',
    qualityH: 'Quality', qualityHint: 'Streams of the qualities you untick are hidden.', q480: '480p and lower', qUnknown: 'Unmarked',
    sortH: 'Sorting', sortHint: 'The order of streams under a title.', sortSource: 'By source', sortQuality: 'By quality',
    linkH: 'Link', linkHint: 'The manifest address with these settings.',
    install: 'Install', installIn: 'Install in', copy: 'Copy', copied: 'Copied', copyPrompt: 'Copy the address', web: 'Stremio Web', language: 'Language', actions: 'Other ways to install',
    modulesH: 'Your modules', modulesHint: 'StreamHub modules running on your own servers, by address. Their sources and catalogs join the lists above.',
    moduleUrl: 'https://server or http://IP:port', moduleKey: 'Key, if any', add: 'Add', checking: 'Checking…', remove: 'Remove',
    moduleDown: 'Not answering right now', moduleAlways: 'No sources to switch: always asked', saving: 'Saving the settings…', saveFailed: 'Could not save the settings. Try again.',
    moduleDup: 'This module is already added.', moduleMax: 'Up to 5 modules.',
    searchPh: 'Search sources', clear: 'Clear', filterLang: 'Language', filterKind: 'Content', kindMovie: 'Movies', kindSeries: 'Series', kindAnime: 'Anime',
    onlyOn: 'Only on', resetFilters: 'Reset filters', countOn: '{n} of {m} on', shownOn: 'Turn on shown', shownOff: 'Turn off shown',
    noMatch: 'No sources match the filters.', expand: 'Show', collapse: 'Hide', groupSwitch: 'All sources of the group',
    priorityH: 'Order of streams', priorityHint: 'Streams of the sources higher up come first. Drag a source or use the arrows.',
    priorityQuality: 'Best quality first, whatever the source.', priorityEmpty: 'Turn on a source to order it.', resetOrder: 'Default order',
    moveUp: 'Move up', moveDown: 'Move down', dragHint: 'Drag to reorder', showAll: 'Show all {n}', showLess: 'Show fewer', offByDefault: 'off by default',
  },
  uk: {
    title: 'налаштування', tagline: 'Фільми, серіали й аніме з багатьох джерел в одному аддоні.', animeTag: 'аніме', all: 'Усі', none: 'Жодного', on: 'увімк.',
    sourcesH: 'Джерела', sourcesHint: 'Звідки шукати потоки. Вимкнені джерела не опитуються.',
    sourcesNone: 'Джерела зараз недоступні.', sourcesWarn: 'Увімкніть хоча б одне джерело.',
    catalogsH: 'Каталоги', catalogsHint: 'Рядки на головній і в пошуку Stremio.', movies: 'Фільми', series: 'Серіали', searchTag: 'пошук',
    qualityH: 'Якість', qualityHint: 'Потоки якостей без позначки приховуються.', q480: '480p і нижче', qUnknown: 'Без позначки',
    sortH: 'Сортування', sortHint: 'Порядок потоків під назвою.', sortSource: 'За джерелом', sortQuality: 'За якістю',
    linkH: 'Посилання', linkHint: 'Адреса маніфесту з цими налаштуваннями.',
    install: 'Встановити', installIn: 'Встановити в', copy: 'Копіювати', copied: 'Скопійовано', copyPrompt: 'Скопіюйте адресу', web: 'Stremio Web', language: 'Мова', actions: 'Інші способи встановлення',
    modulesH: 'Ваші модулі', modulesHint: 'Модулі StreamHub на ваших серверах, за адресою. Їхні джерела й каталоги додаються до списків вище.',
    moduleUrl: 'https://сервер або http://IP:порт', moduleKey: 'Ключ, якщо є', add: 'Додати', checking: 'Перевірка…', remove: 'Прибрати',
    moduleDown: 'Зараз не відповідає', moduleAlways: 'Без перемикачів джерел: опитується завжди', saving: 'Зберігаємо налаштування…', saveFailed: 'Не вдалося зберегти налаштування. Спробуйте ще раз.',
    moduleDup: 'Цей модуль уже додано.', moduleMax: 'Не більше 5 модулів.',
    searchPh: 'Пошук джерел', clear: 'Очистити', filterLang: 'Мова', filterKind: 'Вміст', kindMovie: 'Фільми', kindSeries: 'Серіали', kindAnime: 'Аніме',
    onlyOn: 'Лише увімкнені', resetFilters: 'Скинути фільтри', countOn: 'Увімкнено {n} з {m}', shownOn: 'Увімкнути показані', shownOff: 'Вимкнути показані',
    noMatch: 'Жодне джерело не підходить під фільтри.', expand: 'Показати', collapse: 'Сховати', groupSwitch: 'Усі джерела групи',
    priorityH: 'Порядок потоків', priorityHint: 'Потоки джерел вище в списку йдуть першими. Перетягніть джерело або скористайтеся стрілками.',
    priorityQuality: 'Спершу найкраща якість, з будь-якого джерела.', priorityEmpty: 'Увімкніть джерело, щоб задати порядок.', resetOrder: 'Типовий порядок',
    moveUp: 'Вище', moveDown: 'Нижче', dragHint: 'Перетягніть, щоб змінити порядок', showAll: 'Показати всі {n}', showLess: 'Показати менше', offByDefault: 'типово вимкнено',
  },
  ru: {
    title: 'настройки', tagline: 'Фильмы, сериалы и аниме из многих источников в одном аддоне.', animeTag: 'аниме', all: 'Все', none: 'Ни одного', on: 'вкл.',
    sourcesH: 'Источники', sourcesHint: 'Где искать потоки. Выключенные источники не опрашиваются.',
    sourcesNone: 'Источники сейчас недоступны.', sourcesWarn: 'Включите хотя бы один источник.',
    catalogsH: 'Каталоги', catalogsHint: 'Ряды на главной и в поиске Stremio.', movies: 'Фильмы', series: 'Сериалы', searchTag: 'поиск',
    qualityH: 'Качество', qualityHint: 'Потоки качеств без галочки скрываются.', q480: '480p и ниже', qUnknown: 'Без пометки',
    sortH: 'Сортировка', sortHint: 'Порядок потоков под названием.', sortSource: 'По источнику', sortQuality: 'По качеству',
    linkH: 'Ссылка', linkHint: 'Адрес манифеста с этими настройками.',
    install: 'Установить', installIn: 'Установить в', copy: 'Копировать', copied: 'Скопировано', copyPrompt: 'Скопируйте адрес', web: 'Stremio Web', language: 'Язык', actions: 'Другие способы установки',
    modulesH: 'Ваши модули', modulesHint: 'Модули StreamHub на ваших серверах, по адресу. Их источники и каталоги добавляются в списки выше.',
    moduleUrl: 'https://сервер или http://IP:порт', moduleKey: 'Ключ, если есть', add: 'Добавить', checking: 'Проверка…', remove: 'Убрать',
    moduleDown: 'Сейчас не отвечает', moduleAlways: 'Без переключателей источников: опрашивается всегда', saving: 'Сохраняем настройки…', saveFailed: 'Не удалось сохранить настройки. Попробуйте ещё раз.',
    moduleDup: 'Этот модуль уже добавлен.', moduleMax: 'Не больше 5 модулей.',
    searchPh: 'Поиск источников', clear: 'Очистить', filterLang: 'Язык', filterKind: 'Контент', kindMovie: 'Фильмы', kindSeries: 'Сериалы', kindAnime: 'Аниме',
    onlyOn: 'Только включённые', resetFilters: 'Сбросить фильтры', countOn: 'Включено {n} из {m}', shownOn: 'Включить показанные', shownOff: 'Выключить показанные',
    noMatch: 'Ни один источник не подходит под фильтры.', expand: 'Показать', collapse: 'Скрыть', groupSwitch: 'Все источники группы',
    priorityH: 'Порядок потоков', priorityHint: 'Потоки источников выше в списке идут первыми. Перетащите источник или используйте стрелки.',
    priorityQuality: 'Сначала лучшее качество, из любого источника.', priorityEmpty: 'Включите источник, чтобы задать порядок.', resetOrder: 'Порядок по умолчанию',
    moveUp: 'Выше', moveDown: 'Ниже', dragHint: 'Перетащите, чтобы изменить порядок', showAll: 'Показать все {n}', showLess: 'Показать меньше', offByDefault: 'по умолчанию выключено',
  },
};

/** Source descriptions by source id; a source not listed keeps its provider's own text. */
export const SOURCE_TEXT: Record<string, Record<Lang, string>> = {
  animeon: { en: 'Anime in Ukrainian: search, dubs, episodes', uk: 'Аніме українською: пошук, озвучки, серії', ru: 'Аниме на украинском: поиск, озвучки, серии' },
  uakino: { en: 'Films, series, cartoons in Ukrainian', uk: 'Фільми, серіали, мультфільми', ru: 'Фильмы, сериалы, мультфильмы на украинском' },
  uaserials: { en: 'Series and films in Ukrainian', uk: 'Серіали й фільми', ru: 'Сериалы и фильмы на украинском' },
  uaflix: { en: 'Films, series, anime in Ukrainian', uk: 'Фільми, серіали, аніме', ru: 'Фильмы, сериалы, аниме на украинском' },
  eneyida: { en: 'Films and series in Ukrainian', uk: 'Фільми й серіали', ru: 'Фильмы и сериалы на украинском' },
  uafilm: { en: 'Films and series in Ukrainian (klonua)', uk: 'Фільми й серіали (klonua)', ru: 'Фильмы и сериалы на украинском (klonua)' },
  kinotron: { en: 'Films and series in Ukrainian', uk: 'Фільми й серіали', ru: 'Фильмы и сериалы на украинском' },
  anitube: { en: 'Anime in Ukrainian: dubs, Ashdi/Moon players', uk: 'Аніме: озвучки, плеєри Ashdi/Moon', ru: 'Аниме на украинском: озвучки, плееры Ashdi/Moon' },
  animeua: { en: 'Anime in Ukrainian', uk: 'Аніме', ru: 'Аниме на украинском' },
  rezka: { en: 'Films and series, Russian dubs', uk: 'Фільми й серіали, російська озвучка', ru: 'Фильмы и сериалы, русская озвучка' },
  kodik: { en: 'Anime, films and series, Russian dubs', uk: 'Аніме, фільми й серіали, російська озвучка', ru: 'Аниме, фильмы и сериалы, русская озвучка' },
  miruro: { en: 'Anime in English: subtitles and dub', uk: 'Аніме англійською: субтитри та дубляж', ru: 'Аниме на английском: субтитры и дубляж' },
  anikoto: { en: 'Anime in English: subtitles and dub', uk: 'Аніме англійською: субтитри та дубляж', ru: 'Аниме на английском: субтитры и дубляж' },
  sweetfox: { en: 'Films and series in English, up to 4K', uk: 'Фільми та серіали англійською, до 4K', ru: 'Фильмы и сериалы на английском, до 4K' },
  cinejoy: { en: 'Films and series in English, up to 4K', uk: 'Фільми та серіали англійською, до 4K', ru: 'Фильмы и сериалы на английском, до 4K' },
  huhu: { en: 'Films and series, mostly German dubs', uk: 'Фільми та серіали, переважно німецька озвучка', ru: 'Фильмы и сериалы, в основном немецкая озвучка' },
  flemmix: { en: 'Films and series in French: VF and VOSTFR', uk: 'Фільми та серіали французькою: озвучка (VF) і субтитри (VOSTFR)', ru: 'Фильмы и сериалы на французском: озвучка (VF) и субтитры (VOSTFR)' },
};

/** Group names on the page: lampa-ua's sites, and every provider that is one source. */
export const PROVIDER_TEXT: Record<string, Record<Lang, string>> = {
  'lampa-ua': { en: 'Ukrainian sites', uk: 'Українські сайти', ru: 'Украинские сайты' },
  cloudstream: { en: 'CloudStream plugins', uk: 'Плагіни CloudStream', ru: 'Плагины CloudStream' },
  other: { en: 'More sources', uk: 'Інші джерела', ru: 'Другие источники' },
};

/** Catalog names by id (AnimeON names its rows in Ukrainian). */
export const CATALOG_TEXT: Record<string, Record<Lang, string>> = {
  'anime-new': { en: 'Anime · New episodes', uk: 'Аніме · Нові серії', ru: 'Аниме · Новые серии' },
  'anime-trending': { en: 'Anime · Trending', uk: 'Аніме · У тренді', ru: 'Аниме · В тренде' },
  'anime-season': { en: 'Anime · This season', uk: 'Аніме · Цього сезону', ru: 'Аниме · Этого сезона' },
  'anime-top': { en: 'Anime · Top rated', uk: 'Аніме · Найкраще', ru: 'Аниме · Лучшее' },
  'anime-movies': { en: 'Anime · Movies', uk: 'Аніме · Фільми', ru: 'Аниме · Фильмы' },
  'animeon-new': { en: 'AnimeON · New episodes', uk: 'AnimeON · Нові серії', ru: 'AnimeON · Новые серии' },
  'animeon-popular': { en: 'AnimeON · Popular', uk: 'AnimeON · Популярне', ru: 'AnimeON · Популярное' },
  'animeon-ongoing': { en: 'AnimeON · Ongoing', uk: 'AnimeON · Онгоїнги', ru: 'AnimeON · Онгоинги' },
  'animeon-top': { en: 'AnimeON · Top rated', uk: 'AnimeON · Найкраще', ru: 'AnimeON · Лучшее' },
  'animeon-movies': { en: 'AnimeON · Movies', uk: 'AnimeON · Фільми', ru: 'AnimeON · Фильмы' },
  'animeon-search': { en: 'AnimeON · Series', uk: 'AnimeON · Серіали', ru: 'AnimeON · Сериалы' },
  'animeon-search-movie': { en: 'AnimeON · Movies', uk: 'AnimeON · Фільми', ru: 'AnimeON · Фильмы' },
};

/** Flags for language chips; a language not listed shows its code. */
export const LANG_FLAG: Record<string, string> = {
  uk: '🇺🇦', ru: '🇷🇺', en: '🇬🇧', de: '🇩🇪', fr: '🇫🇷', es: '🇪🇸', it: '🇮🇹', pt: '🇧🇷', pl: '🇵🇱', tr: '🇹🇷',
  ja: '🇯🇵', ko: '🇰🇷', zh: '🇨🇳', ar: '🇸🇦', hi: '🇮🇳', nl: '🇳🇱', id: '🇮🇩', vi: '🇻🇳', th: '🇹🇭', cs: '🇨🇿',
};

/** A language's name in the page language ("uk" → "Ukrainian" / "українська"), from the browser. */
export function langName(code: string, lang: Lang): string {
  try {
    const name = new Intl.DisplayNames([lang], { type: 'language' }).of(code);
    if (name && name.toLowerCase() !== code) return name.charAt(0).toLocaleUpperCase(lang) + name.slice(1);
  } catch {
    /* no Intl.DisplayNames */
  }
  return code.toUpperCase();
}

export function fill(text: string, values: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (m, k: string) => (k in values ? String(values[k]) : m));
}

export function pickLang(): Lang {
  const q = new URLSearchParams(location.search).get('lang');
  if (q && (LANGS as readonly string[]).includes(q)) return q as Lang;
  try {
    const saved = localStorage.getItem('streamhub-lang');
    if (saved && (LANGS as readonly string[]).includes(saved)) return saved as Lang;
  } catch {
    /* storage blocked */
  }
  return 'en';
}

export function saveLang(lang: Lang) {
  try {
    localStorage.setItem('streamhub-lang', lang);
  } catch {
    /* storage blocked */
  }
}
