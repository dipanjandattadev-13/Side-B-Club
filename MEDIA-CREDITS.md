# MEDIA-CREDITS.md — SIDE B CLUB

All seed photography and video in this project is free stock from **Pexels**
(<https://www.pexels.com/license/>). The files are stored in `public/media/`
and are the committed fallback for every media slot in
[`src/config/slots.js`](src/config/slots.js). Media uploaded later through the
admin (`/admin`) replaces a slot's seed asset and carries the generic credit
line "Owner-supplied / AI-generated media (admin-managed)".

`content/media.seed.json` is the machine-readable version of this list and is
checked by `npm run validate:content`.

## Photos — originals (`public/media/photos/*.jpg`, 18 files)

Each original is kept next to its optimised WebP renditions
(`<name>-480.webp`, `-800.webp`, `-1200.webp`). Source pattern:
`https://images.pexels.com/photos/{id}/pexels-photo-{id}.jpeg?auto=compress&cs=tinysrgb&w=1200`

| File                | Pexels ID | Page                                   |
| ------------------- | --------- | -------------------------------------- |
| cap-wear.jpg        | 1124468   | https://www.pexels.com/photo/1124468/  |
| cassette-man.jpg    | 9493693   | https://www.pexels.com/photo/9493693/  |
| cassette-vest.jpg   | 10597979  | https://www.pexels.com/photo/10597979/ |
| cassette-woman.jpg  | 12641153  | https://www.pexels.com/photo/12641153/ |
| cassette-woman2.jpg | 10597987  | https://www.pexels.com/photo/10597987/ |
| penny-board.jpg     | 6632171   | https://www.pexels.com/photo/6632171/  |
| shoe-tying.jpg      | 5368998   | https://www.pexels.com/photo/5368998/  |
| skate-pink.jpg      | 8413781   | https://www.pexels.com/photo/8413781/  |
| skate-river.jpg     | 8413765   | https://www.pexels.com/photo/8413765/  |
| skater-denim.jpg    | 7946227   | https://www.pexels.com/photo/7946227/  |
| skater-graffiti.jpg | 32211838  | https://www.pexels.com/photo/32211838/ |
| skater-jump.jpg     | 7946124   | https://www.pexels.com/photo/7946124/  |
| skater-ramp.jpg     | 5037534   | https://www.pexels.com/photo/5037534/  |
| sneaker-red.jpg     | 2529148   | https://www.pexels.com/photo/2529148/  |
| sneakers-pair.jpg   | 1598505   | https://www.pexels.com/photo/1598505/  |
| tee-basic.jpg       | 5698856   | https://www.pexels.com/photo/5698856/  |
| teens-skate.jpg     | 5325922   | https://www.pexels.com/photo/5325922/  |
| walkman-hands.jpg   | 10598792  | https://www.pexels.com/photo/10598792/ |

## Photos — posters and share image (3 WebP + 1 JPEG, derived)

These are first-frame posters (and the social share crop) taken from the seed
videos or the photos above, so they carry the same Pexels credit.

| File                                  | Made from                     | Pexels ID |
| ------------------------------------- | ----------------------------- | --------- |
| media/photos/hero-desktop-poster.webp | hero-desktop.mp4 first frame  | 5899389   |
| media/photos/hero-mobile-poster.webp  | hero-mobile.mp4 first frame   | 5560226   |
| media/photos/crew-skater-poster.webp  | crew-skater.mp4 first frame   | 4759273   |
| media/share/og-cover.jpg (1200 × 630) | hero-desktop-poster.webp crop | 5899389   |

## Videos (`public/media/videos/*.mp4`, 3 files)

| File             | Size        | Pexels ID | CDN file                                                                     |
| ---------------- | ----------- | --------- | ---------------------------------------------------------------------------- |
| hero-desktop.mp4 | 1920 × 1080 | 5899389   | https://videos.pexels.com/video-files/5899389/5899389-hd_1920_1080_24fps.mp4 |
| hero-mobile.mp4  | 720 × 1280  | 5560226   | https://videos.pexels.com/video-files/5560226/5560226-hd_1080_1920_25fps.mp4 |
| crew-skater.mp4  | 720 × 1280  | 4759273   | https://videos.pexels.com/video-files/4759273/4759273-hd_1080_1920_25fps.mp4 |

## Font

Roboto Flex (variable, Latin subset) is self-hosted at
`public/fonts/roboto-flex-latin-var.woff2` under the SIL Open Font License 1.1.
The page does not load fonts from any third-party CDN.

## Illustrations

All vector artwork is original to this project and lives in `src/art/`
(`stitch-art.js`, `symbols.js`, `characters.js`, `maker.js`, `mount.js`):

- Symbols: `sym-bolt`, `sym-donut`, `sym-donut-alt` (pink-icing variant alternated with
  `sym-donut`), `sym-orb`, `sym-star`, `sym-note`, `sym-palm`, `sym-cassette`, `sym-sun`,
  `sym-sneaker` — inlined as `<symbol>` definitions and referenced with `<use>`.
- Scenes: `tape-blue`, `tape-yellow`, `tape-green`, `tape-orange` (menu tapes),
  `player-body`, `skater` (rider scene), `maker-desk`, `maker-sketch`,
  `maker-tape` (maker presets).

Fills and strokes reference the CSS roles in `src/styles/tokens.css`; the SVG
data contains no scripts or inline styles. Decorative pieces are `aria-hidden`;
the skater and maker artworks carry `role="img"` and a descriptive label.
