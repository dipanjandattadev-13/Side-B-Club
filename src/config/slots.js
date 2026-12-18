/* SIDE B CLUB - media slot registry (src/config/slots.js).
   Single source of truth for EVERY image and video the site shows. The
   public site, the build sync, the admin UI and the API all read this list:
   nothing may hard-code a media path outside it.

   Alt text is not editable in the admin. Each slot carries a fixed alt
   string, or `productAlt: true` so the alt is derived from the live product
   name plus its colour name. */

const MB = 1024 * 1024;
const PHOTO_WIDTHS = [480, 800, 1200];
const POSTER_WIDTHS = [720, 1280];
const SHARE_WIDTHS = [1200];
const FOLDER = 'side-b-club/slots';

/** Hard upload limits enforced by the API (Cloudinary free plan: 10 MB image, 100 MB video). */
const IMAGE_MAX_BYTES = 10 * MB;
const VIDEO_MAX_BYTES = Math.round(60 * MB);

/** Seed photo files (public/media/photos/<name>) with their intrinsic size. */
const PHOTOS = {
  'cap-wear.jpg': [1200, 1800],
  'cassette-man.jpg': [1200, 1800],
  'cassette-vest.jpg': [1200, 1800],
  'cassette-woman.jpg': [1200, 1800],
  'cassette-woman2.jpg': [1200, 1800],
  'penny-board.jpg': [1200, 800],
  'shoe-tying.jpg': [1200, 800],
  'skate-pink.jpg': [1200, 800],
  'skate-river.jpg': [1200, 800],
  'skater-denim.jpg': [1200, 1800],
  'skater-graffiti.jpg': [1200, 1800],
  'skater-jump.jpg': [1200, 1800],
  'skater-ramp.jpg': [1200, 800],
  'sneaker-red.jpg': [1200, 1500],
  'sneakers-pair.jpg': [1200, 800],
  'tee-basic.jpg': [1200, 800],
  'teens-skate.jpg': [1200, 1800],
  'walkman-hands.jpg': [1200, 800],
};

/** Build one registry entry; freezes it so no module can mutate the registry. */
function entry({
  key,
  kind,
  section,
  label,
  where,
  aspect,
  minWidth,
  maxBytes,
  targetBytes,
  seed,
  widths,
  renderWidth,
  alt,
  productAlt,
  productId,
}) {
  const [width, height] = seed.size;
  return Object.freeze({
    key,
    kind,
    section,
    label,
    where,
    aspect,
    aspectLabel: aspectLabel(aspect),
    minWidth,
    maxBytes,
    targetBytes,
    widths: Object.freeze(widths),
    /** Output width for video renditions (keeps managed clips small). */
    renderWidth: renderWidth ?? null,
    seedPath: seed.path,
    seedWidth: width,
    seedHeight: height,
    alt: alt ?? null,
    productAlt: Boolean(productAlt),
    productId: productId ?? null,
    folder: FOLDER,
  });
}

/** Human label for an aspect ratio, e.g. 1.777 -> "16:9". */
function aspectLabel(aspect) {
  const known = [
    [16 / 9, '16:9'],
    [9 / 16, '9:16'],
    [3 / 2, '3:2'],
    [2 / 3, '2:3'],
    [4 / 5, '4:5'],
    [1200 / 630, '1.91:1'],
  ];
  const hit = known.find(([value]) => Math.abs(value - aspect) < 0.01);
  return hit ? hit[1] : aspect.toFixed(2);
}

const photo = (name) => ({ path: `media/photos/${name}`, size: PHOTOS[name] });
const poster = (name, width, height) => ({ path: `media/photos/${name}`, size: [width, height] });
const video = (name, width, height) => ({ path: `media/videos/${name}`, size: [width, height] });

const image = (def) =>
  entry({
    kind: 'image',
    maxBytes: IMAGE_MAX_BYTES,
    targetBytes: 400 * 1024,
    ...def,
  });

const clip = (def) =>
  entry({
    kind: 'video',
    ...def,
  });

/** Every media slot on the site, grouped by where it appears. */
export const SLOTS = Object.freeze([
  /* ---------- hero ---------- */
  image({
    key: 'hero.poster.desktop',
    section: 'Hero',
    label: 'Hero poster (desktop)',
    where: 'Shown in the hero clip window before the desktop video plays.',
    aspect: 16 / 9,
    minWidth: 1600,
    widths: POSTER_WIDTHS,
    seed: poster('hero-desktop-poster.webp', 1600, 900),
    alt: 'First frame of the hero clip: a skater in a yellow shirt holding a board in an alley beside a rusted warehouse',
  }),
  image({
    key: 'hero.poster.mobile',
    section: 'Hero',
    label: 'Hero poster (phone)',
    where: 'Shown in the hero clip window on phones (under 1024 px wide).',
    aspect: 9 / 16,
    minWidth: 720,
    widths: POSTER_WIDTHS,
    seed: poster('hero-mobile-poster.webp', 720, 1280),
    alt: 'First frame of the mobile hero clip: a skater in a yellow sweatshirt and beanie on a skateboard beside a graffiti-covered brick wall',
  }),
  clip({
    key: 'hero.video.desktop',
    section: 'Hero',
    label: 'Hero video (desktop)',
    where: 'Ambient clip in the hero window at 1024 px and wider. Muted, looping, no controls.',
    aspect: 16 / 9,
    minWidth: 1280,
    maxBytes: VIDEO_MAX_BYTES,
    targetBytes: 3 * MB,
    widths: [],
    renderWidth: 1280,
    seed: video('hero-desktop.mp4', 1920, 1080),
    alt: 'Skateboarders in motion - SIDE B CLUB campaign clip',
  }),
  clip({
    key: 'hero.video.mobile',
    section: 'Hero',
    label: 'Hero video (phone)',
    where: 'Ambient clip in the hero window under 1024 px. Only this file loads on phones.',
    aspect: 9 / 16,
    minWidth: 480,
    maxBytes: VIDEO_MAX_BYTES,
    targetBytes: 1.5 * MB,
    widths: [],
    renderWidth: 720,
    seed: video('hero-mobile.mp4', 720, 1280),
    alt: 'Skateboarders in motion - SIDE B CLUB campaign clip',
  }),

  /* ---------- duo ---------- */
  image({
    key: 'duo.left.photo',
    section: 'Duo portraits',
    label: 'Crossing portrait, left',
    where: 'The pink-jacket portrait that crosses the other card while you scroll.',
    aspect: 3 / 2,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('skate-pink.jpg'),
    alt: 'Skater in a pink jacket sitting with her board',
  }),
  image({
    key: 'duo.right.photo',
    section: 'Duo portraits',
    label: 'Crossing portrait, right',
    where: 'The denim-jacket portrait that crosses the other card while you scroll.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('skater-denim.jpg'),
    alt: 'Man in a denim jacket carrying a skateboard outside a skate shop',
  }),

  /* ---------- maker ---------- */
  image({
    key: 'maker.portrait.photo',
    section: 'Meet the maker',
    label: 'Maker portrait',
    where: 'Portrait inside the maker stage behind the illustration.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('cassette-woman2.jpg'),
    alt: 'Red-haired woman in a denim vest holding a cassette tape',
  }),

  /* ---------- story ---------- */
  image({
    key: 'og.photo.main',
    section: 'Behind the club',
    label: 'Story photo, main',
    where: 'Large photo at the top-left of the OG Runner story grid.',
    aspect: 3 / 2,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('penny-board.jpg'),
    alt: 'Feet in white sneakers riding a mint-green penny board',
  }),
  image({
    key: 'og.photo.detail',
    section: 'Behind the club',
    label: 'Story photo, detail',
    where: 'Smaller photo at the bottom-right of the OG Runner story grid.',
    aspect: 3 / 2,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('shoe-tying.jpg'),
    alt: 'Hands tying a black sneaker beside a skateboard',
  }),

  /* ---------- crew ---------- */
  image({
    key: 'crew.1.photo',
    section: 'Crew deck',
    label: 'Crew 01 poster (The Originals)',
    where: 'Poster of the first crew slide, shown before its clip plays and under reduced motion.',
    aspect: 9 / 16,
    minWidth: 720,
    widths: POSTER_WIDTHS,
    seed: poster('crew-skater-poster.webp', 720, 1280),
    alt: 'First frame of the crew clip: a young man in a white t-shirt holding a red skateboard in front of a graffiti wall',
  }),
  clip({
    key: 'crew.1.video',
    section: 'Crew deck',
    label: 'Crew 01 clip (The Originals)',
    where: 'Clip that plays only while the first crew slide is active and on screen.',
    aspect: 9 / 16,
    minWidth: 480,
    maxBytes: VIDEO_MAX_BYTES,
    targetBytes: 2 * MB,
    widths: [],
    renderWidth: 720,
    seed: video('crew-skater.mp4', 720, 1280),
    alt: 'Crew concept profile clip',
  }),
  image({
    key: 'crew.2.photo',
    section: 'Crew deck',
    label: 'Crew 02 photo (The Skater)',
    where: 'Second slide of the crew deck.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('skater-jump.jpg'),
    alt: 'Skater riding a ledge under a bridge',
  }),
  image({
    key: 'crew.3.photo',
    section: 'Crew deck',
    label: 'Crew 03 photo (The Crew)',
    where: 'Third slide of the crew deck.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('teens-skate.jpg'),
    alt: 'Two friends in bright yellow and pink jumpers posing with a skateboard',
  }),
  image({
    key: 'crew.4.photo',
    section: 'Crew deck',
    label: 'Crew 04 photo (The Makers)',
    where: 'Fourth slide of the crew deck.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('cassette-vest.jpg'),
    alt: 'Woman in a denim vest holding a cassette tape to her eye',
  }),
  image({
    key: 'crew.5.photo',
    section: 'Crew deck',
    label: 'Crew 05 photo (The Locals)',
    where: 'Fifth slide of the crew deck.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('cassette-man.jpg'),
    alt: 'Man holding two cassette tapes over his eyes',
  }),
  image({
    key: 'crew.6.photo',
    section: 'Crew deck',
    label: 'Crew 06 photo (The Regulars)',
    where: 'Sixth slide of the crew deck.',
    aspect: 2 / 3,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo('skater-graffiti.jpg'),
    alt: 'Skater in sunglasses sitting on a graffiti-covered ledge with his board',
  }),

  /* ---------- collection: one slot per product image / colourway ---------- */
  product('product.graphic-tee.photo', 'SIDE B Graphic Tee', 'tee-basic.jpg', 3 / 2, {
    alt: 'Rack of plain white t-shirts in a shop',
  }),
  product('product.og-runner.white-navy', 'OG Runner - White / Navy', 'sneaker-red.jpg', 4 / 5, {
    alt: 'Grey and yellow sneaker floating on a pale background',
    productAlt: true,
  }),
  product('product.og-runner.cream-grey', 'OG Runner - Cream / Grey', 'sneakers-pair.jpg', 3 / 2, {
    alt: 'Pair of grey and gold sneakers on a dark backdrop',
    productAlt: true,
  }),
  product('product.rewind-track-jacket.photo', 'Rewind Track Jacket', 'skater-denim.jpg', 2 / 3, {
    alt: 'Man in a denim jacket carrying a skateboard outside a skate shop',
  }),
  product('product.good-times-crewneck.photo', 'Good Times Crewneck', 'cassette-vest.jpg', 2 / 3, {
    alt: 'Woman in a denim vest holding a cassette tape to her eye',
  }),
  product('product.offbeat-track-pant.photo', 'Offbeat Track Pant', 'skater-ramp.jpg', 3 / 2, {
    alt: 'Close-up of sneakers on a skateboard rolling along a ledge',
  }),
  product('product.tape-club-ringer-tee.photo', 'Tape Club Ringer Tee', 'cassette-woman2.jpg', 2 / 3, {
    alt: 'Red-haired woman in a denim jacket holding a cassette tape',
  }),
  product('product.motion-flare-legging.photo', 'Motion Flare Legging', 'skate-pink.jpg', 3 / 2, {
    alt: 'Skater in a pink jacket sitting with her board',
  }),
  product('product.sidekick-utility-bag.photo', 'Sidekick Utility Bag', 'walkman-hands.jpg', 3 / 2, {
    alt: 'Hands holding a portable cassette player',
  }),
  product('product.playback-sport-short.photo', 'Playback Sport Short', 'skater-jump.jpg', 2 / 3, {
    alt: 'Skater riding a ledge under a bridge',
  }),
  product('product.sunset-shades.photo', 'Sunset Shades', 'cassette-woman.jpg', 2 / 3, {
    alt: 'Woman with blue-lit hair holding a cassette tape in a neon-lit room',
  }),
  product('product.side-b-classic-cap.photo', 'Side B Classic Cap', 'cap-wear.jpg', 2 / 3, {
    alt: 'Man in a leather jacket and aviator sunglasses against a tiled wall',
  }),
  product('product.rewind-roller.photo', 'Rewind Roller', 'skate-river.jpg', 3 / 2, {
    alt: 'Skater in a pink jacket and white cap sitting with her board',
  }),
  product('product.good-times-sport-socks.photo', 'Good Times Sport Socks', 'shoe-tying.jpg', 3 / 2, {
    alt: 'Hands tying a sneaker on a skateboard',
  }),

  /* ---------- share ---------- */
  image({
    key: 'site.og',
    section: 'Share image',
    label: 'Social share image',
    where: 'Open Graph / Twitter preview card (1200 x 630). Not shown on the page itself.',
    aspect: 1200 / 630,
    minWidth: 1200,
    widths: SHARE_WIDTHS,
    seed: { path: 'media/share/og-cover.jpg', size: [1200, 630] },
    alt: 'SIDE B CLUB - a skater in a yellow shirt holding a board in an alley',
  }),
]);

/**
 * Build a product image slot. Every product slot derives its alt text in code
 * from the live product name plus its colour name; the alt string here is the
 * fixed fallback used only when the product context is missing.
 */
function product(key, label, file, aspect, { alt }) {
  const name = key.split('.')[1];
  return image({
    key,
    section: 'Collection',
    label: `Product image: ${label}`,
    where: 'Product grid card and the matching lookbook row.',
    aspect,
    minWidth: 1200,
    widths: PHOTO_WIDTHS,
    seed: photo(file),
    alt: alt ?? '',
    productAlt: true,
    productId: name,
  });
}

/** Video slots that show another slot's image as their poster. */
export const VIDEO_POSTER_SLOT = Object.freeze({
  'hero.video.desktop': 'hero.poster.desktop',
  'hero.video.mobile': 'hero.poster.mobile',
  'crew.1.video': 'crew.1.photo',
});

/** Map key -> slot definition. */
export const SLOT_MAP = Object.freeze(Object.fromEntries(SLOTS.map((slot) => [slot.key, slot])));

/** All slot keys in registry order. */
export const SLOT_KEYS = Object.freeze(SLOTS.map((slot) => slot.key));

/**
 * Look up a slot or throw: an unknown key is always a programming error.
 * @param {string} key
 */
export function getSlot(key) {
  const slot = SLOT_MAP[key];
  if (!slot) throw new Error(`Unknown media slot: ${key}`);
  return slot;
}

/** MIME types accepted per slot kind (used by the admin and the API). */
export const ALLOWED_MIME = Object.freeze({
  image: Object.freeze(['image/jpeg', 'image/png', 'image/webp', 'image/avif']),
  video: Object.freeze(['video/mp4', 'video/webm']),
});

/** Cloudinary formats allowed in a signed upload, per slot kind. */
export const ALLOWED_FORMATS = Object.freeze({
  image: 'jpg,png,webp,avif',
  video: 'mp4,webm',
});

/** Generic credit line stored on admin-managed media. */
export const MANAGED_CREDIT = 'Owner-supplied / AI-generated media (admin-managed)';

/**
 * Alt text for a slot. Product slots derive it from the live name and colour;
 * everything else uses the fixed description from the registry.
 * @param {string} key
 * @param {{ productName?: string, colourName?: string }} [parts]
 * @returns {string}
 */
export function altForSlot(key, parts = {}) {
  const slot = SLOT_MAP[key];
  if (!slot) return '';
  if (slot.productAlt && parts.productName) {
    return parts.colourName ? `${parts.productName} - ${parts.colourName}` : parts.productName;
  }
  return slot.alt || '';
}

/**
 * True when a byte size fits the slot's hard upload limit.
 * @param {string} key
 * @param {number} bytes
 */
export function fitsUploadLimit(key, bytes) {
  const slot = SLOT_MAP[key];
  return Boolean(slot) && Number.isFinite(bytes) && bytes > 0 && bytes <= slot.maxBytes;
}

/**
 * How far an uploaded width/height ratio is from the slot recommendation,
 * as a fraction (0.05 = 5 percent).
 * @param {string} key
 * @param {number} width
 * @param {number} height
 */
export function aspectDrift(key, width, height) {
  const slot = SLOT_MAP[key];
  if (!slot || !width || !height) return 0;
  const actual = width / height;
  return Math.abs(actual - slot.aspect) / slot.aspect;
}
