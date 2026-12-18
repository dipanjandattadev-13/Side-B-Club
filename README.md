# SIDE B CLUB

### GOOD TIMES IN MOTION.

SIDE B CLUB is a fictional sportswear and skate-culture concept website I built as a portfolio project. It brings together a product collection, visual stories, a custom illustration system, motion-led interactions and a small private admin area for updating product details and media.

**Visual inspiration:** [Decathlon Yestalgia](https://decathlonyestalgia.com/en/)

## What I built

- A responsive brand website with a product collection, lookbook, stories and crew sections.
- A custom SVG illustration system and scroll-based interactions.
- A private admin area for updating the names and USD prices of 13 products.
- 31 managed media slots for replacing the website's existing images and videos.
- Draft saving, publishing, activity history and the ability to restore an earlier published version.

## Technology

| Part                    | Technology                                            |
| ----------------------- | ----------------------------------------------------- |
| Website                 | Vite, HTML, CSS and vanilla JavaScript                |
| Motion and scrolling    | GSAP and Lenis                                        |
| Admin and backend       | A separate vanilla JavaScript admin, Vercel Functions |
| Admin sign-in           | GitHub OAuth, restricted to the owner account         |
| Content and revisions   | Upstash Redis                                         |
| Image and video storage | Cloudinary                                            |
| Testing                 | Vitest, Playwright and GitHub Actions                 |
| Hosting                 | Vercel                                                |

## How the admin works

I can sign in with the approved GitHub account, update product names or prices, and replace images or videos in the existing media slots. Changes are saved as a draft first. When I publish, the content is stored and Vercel is asked to rebuild the website. The admin also keeps a short history of published versions so an earlier version can be restored.

The admin is intentionally focused on product details and the existing media slots. The website's page structure, section layouts, artwork and most of its written content remain part of the website itself.

## A few decisions I made

- The public website is built as a lightweight static site, while the private admin and its API handle editing and publishing.
- Only the approved owner GitHub account can access the admin.
- The server checks content changes and uploaded media instead of trusting values sent by the browser.
- Private credentials stay in server-side environment variables.
- The existing seed content and media let the website build even before external admin services are connected.

## Hosting

The website and its backend functions are hosted on Vercel. Upstash Redis stores product changes, drafts and revision history. Cloudinary stores the media uploaded through the admin.

## Project note

SIDE B CLUB is a fictional portfolio concept, not a live shop. It does not have a cart, checkout or payment processing.

## Media credits

The photographs, videos, typeface and other credited media are listed in [MEDIA-CREDITS.md](MEDIA-CREDITS.md).
