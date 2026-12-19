# SIDE B CLUB

### GOOD TIMES IN MOTION.

SIDE B CLUB is a fictional sportswear and skate-culture concept website I built as a portfolio project. It brings together a product collection, visual stories, a custom illustration system, motion-led interactions and a small private admin area for replacing media.

**Visual inspiration:** [Decathlon Yestalgia](https://decathlonyestalgia.com/en/)

## What I built

- A responsive brand website with a product collection, lookbook, stories and crew sections.
- A custom SVG illustration system and scroll-based interactions.
- A private admin area for uploading new images and videos into the website's fixed media slots.
- 31 managed media slots for replacing the website's existing images and videos.
- Instant updates: an upload is live on the next refresh, and the file it replaced is permanently deleted from Cloudinary.

## Technology

| Part                    | Technology                                            |
| ----------------------- | ----------------------------------------------------- |
| Website                 | Vite, HTML, CSS and vanilla JavaScript                |
| Motion and scrolling    | GSAP and Lenis                                        |
| Admin and backend       | A separate vanilla JavaScript admin, Vercel Functions |
| Admin sign-in           | GitHub OAuth, restricted to the owner account         |
| Content storage         | Upstash Redis                                         |
| Image and video storage | Cloudinary                                            |
| Testing                 | Vitest, Playwright and GitHub Actions                 |
| Hosting                 | Vercel                                                |

## How the admin works

I sign in with the approved GitHub account and upload new images or videos into the existing media slots. There is no draft or publish step: once an upload is verified, it is live on the next refresh. The file it replaced is permanently deleted from Cloudinary, so each slot always holds one uploaded file.

The admin only replaces media in the fixed slots - slots cannot be added or removed. The website's page structure, section layouts, products, artwork and written content remain part of the website itself.

## A few decisions I made

- The public website reads its live content and media from `/api/public`, falling back to the static build files when the API is unavailable. The private admin's API handles media uploads.
- Only the approved owner GitHub account can access the admin.
- The server checks content changes and uploaded media instead of trusting values sent by the browser.
- Private credentials stay in server-side environment variables.
- The existing seed content and media let the website build even before external admin services are connected.

## Hosting

The website and its backend functions are hosted on Vercel. Upstash Redis stores the live content document. Cloudinary stores the media uploaded through the admin and permanently deletes replaced uploads.

## Project note

SIDE B CLUB is a fictional portfolio concept, not a live shop. It does not have a cart, checkout or payment processing.

## Media credits

The photographs, videos, typeface and other credited media are listed in [MEDIA-CREDITS.md](MEDIA-CREDITS.md).
