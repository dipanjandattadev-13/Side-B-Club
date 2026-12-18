/* SIDE B CLUB — application entry (src/main.js).
   Loads the generated site data (with seed fallback), applies media and
   content to the static markup, mounts the original SVG art, then wires the
   interaction modules together. Each behaviour lives in its own feature
   module; this file is wiring only. */

import './styles/index.css';
import { qs } from './lib/dom.js';
import { initMotionPreference } from './lib/motion.js';
import { initLoader } from './features/loader.js';
import { mountSymbols, mountMenuArt, mountSkater } from './art/mount.js';
import { loadSiteData } from './data/site-data.js';
import { buildProducts } from './data/catalogue.js';
import { CREW } from './data/crew.js';
import { applyPageMedia, applyBrowserChrome, applyDeveloperCredit } from './data/view.js';
import { altForSlot } from './config/slots.js';
import { initScroll } from './lib/scroll.js';
import { initChoreography, splitTitles } from './features/choreography.js';
import { animateSkater } from './features/rider.js';
import { initMenu } from './features/menu.js';
import { initHeroEntrance } from './features/hero.js';
import { applyHeroMedia, initHeroVideo } from './features/hero-video.js';
import { initMaker } from './features/maker.js';
import { initProducts } from './features/products.js';
import { renderLookbook, initLookbook } from './features/lookbook.js';
import { initCrew } from './features/crew.js';
import { initDecor } from './features/decor.js';
import { initDialogs } from './features/dialogs.js';

async function start() {
  const root = document.documentElement;
  root.classList.remove('no-js');
  root.classList.add('js');

  const loader = initLoader();
  initMotionPreference();
  mountSymbols(document);
  mountMenuArt(document);
  applyDeveloperCredit();
  applyBrowserChrome();

  let data;
  try {
    data = await loadSiteData();
  } catch (error) {
    console.error('[SIDE B CLUB] Unable to load site data; rendering the committed seed content.', error);
    loader.fail();
    return;
  }
  root.dataset.contentSource = data.source;

  try {
    const products = buildProducts(data.products, data.media);
    const crew = CREW.map((member) => ({ ...member, alt: altForSlot(member.mediaSlot) }));

    applyPageMedia(data.media);
    const heroVideo = qs('#heroVideo');
    const detachHeroPoster = applyHeroMedia(heroVideo, data.media);
    const heroVideoCtl = initHeroVideo(heroVideo);

    splitTitles(document);

    const scrollCtl = initScroll();
    const dialogsCtl = initDialogs({ scroll: scrollCtl });

    const menuCtl = initMenu({
      menu: qs('#playerMenu'),
      button: qs('#menuOpenBtn'),
      label: qs('#menuBtnLabel'),
      closeButton: qs('#menuCloseBtn'),
      onNavigate: (target) => scrollCtl.navigate(target),
      onOpen: () => scrollCtl.lock(),
      onClose: () => scrollCtl.unlock(),
    });

    const makerCtl = initMaker(qs('#makerIllustration'), {
      preset: 'desk',
      placement: 'left',
      scale: 1,
    });
    const productsCtl = initProducts({
      grid: qs('#productGrid'),
      kicker: qs('#productsKicker'),
      products,
    });
    const lookRows = renderLookbook(qs('#lookRows'), products);
    const lookbookCtl = initLookbook(qs('#lookbook'), lookRows);

    const crewCtl = initCrew({
      section: qs('#crew'),
      deck: qs('#crewDeck'),
      titleSet: qs('#crewTitleSet'),
      indexEl: qs('#crewIndex'),
      totalEl: qs('#crewTotal'),
      kindEl: qs('#crewKind'),
      caption: qs('#crewCaption'),
      prevBtn: qs('#crewPrev'),
      nextBtn: qs('#crewNext'),
      members: crew,
      media: data.media,
    });

    const skaterContainer = qs('[data-character="skater"]');
    const skaterMarkup = mountSkater(skaterContainer, {
      instance: 'rider-skater',
      label:
        'Illustration of a skateboarder in a green jacket and orange cap pulling a mid-air trick on a yellow skateboard',
    });
    const rig = skaterMarkup
      ? animateSkater(skaterContainer, {
          seed: 'rider-skater',
          scroll: { trigger: '.rider', start: 'top 85%', end: 'bottom 15%' },
        })
      : null;

    const choreography = initChoreography();
    const decorCtl = initDecor();
    const heroEntrance = initHeroEntrance();

    const app = {
      source: data.source,
      products,
      components: {
        scrollCtl,
        dialogsCtl,
        menuCtl,
        heroVideoCtl,
        makerCtl,
        productsCtl,
        lookbookCtl,
        crewCtl,
        rig,
        choreography,
        decorCtl,
        heroEntrance,
      },
      destroy() {
        detachHeroPoster?.();
        dialogsCtl.destroy();
        heroEntrance.destroy();
        decorCtl.destroy();
        choreography.destroy();
        rig?.destroy();
        crewCtl.destroy();
        lookbookCtl.destroy();
        productsCtl.destroy();
        makerCtl?.destroy?.();
        heroVideoCtl.destroy();
        menuCtl.destroy();
        scrollCtl.destroy();
      },
    };
    window.__sideB = app;
  } catch (error) {
    console.error('[SIDE B CLUB] Unable to start the page interactions.', error);
  }
  loader.ready();
}

start();
