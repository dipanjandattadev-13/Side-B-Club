/* SIDE B CLUB — crew deck structure (src/data/crew.js).
   Names, order and the media slot keys of the six concept profiles. Media
   and alt text come from the slot registry / media manifest. */

export const CREW = Object.freeze([
  Object.freeze({
    id: 'the-originals',
    name: 'The Originals',
    kind: 'video',
    profileLabel: 'Concept profile · video',
    mediaSlot: 'crew.1.photo',
    videoSlot: 'crew.1.video',
  }),
  Object.freeze({
    id: 'the-skater',
    name: 'The Skater',
    kind: 'image',
    profileLabel: 'Concept profile · photo',
    mediaSlot: 'crew.2.photo',
  }),
  Object.freeze({
    id: 'the-crew',
    name: 'The Crew',
    kind: 'image',
    profileLabel: 'Concept profile · photo',
    mediaSlot: 'crew.3.photo',
  }),
  Object.freeze({
    id: 'the-makers',
    name: 'The Makers',
    kind: 'image',
    profileLabel: 'Concept profile · photo',
    mediaSlot: 'crew.4.photo',
  }),
  Object.freeze({
    id: 'the-locals',
    name: 'The Locals',
    kind: 'image',
    profileLabel: 'Concept profile · photo',
    mediaSlot: 'crew.5.photo',
  }),
  Object.freeze({
    id: 'the-regulars',
    name: 'The Regulars',
    kind: 'image',
    profileLabel: 'Concept profile · photo',
    mediaSlot: 'crew.6.photo',
  }),
]);
