/* SIDE B CLUB — native <dialog> panels (src/features/dialogs.js).
   The footer "Legal notice" and "Credits" buttons open real <dialog>
   elements with showModal(): the browser handles focus trapping, Escape and
   the inert background. While a dialog is open the page scroll is locked
   through the scroll controller (Lenis stopped), and closing returns focus to
   the button that opened it. Backdrop clicks close too. */

export function initDialogs({ scroll } = {}) {
  const controller = new AbortController();
  const { signal } = controller;
  const dialogs = new Map();
  let openCount = 0;

  function closeDialog(dialog) {
    if (!dialog || !dialog.open) return;
    if (typeof dialog.close === 'function') dialog.close();
    else {
      /* Safari / iOS before 15.4 has no native <dialog> methods. */
      dialog.removeAttribute('open');
      dialog.dispatchEvent(new Event('close'));
    }
  }

  document.querySelectorAll('dialog.site-dialog').forEach((dialog) => {
    dialogs.set(dialog.id, dialog);

    dialog.addEventListener(
      'close',
      () => {
        openCount = Math.max(0, openCount - 1);
        if (openCount === 0) scroll?.unlock?.();
      },
      { signal },
    );

    /* Clicks on the backdrop land on the <dialog> element itself (the content
       sits in .site-dialog-panel), so close only in that case. */
    dialog.addEventListener(
      'click',
      (event) => {
        if (event.target === dialog) closeDialog(dialog);
      },
      { signal },
    );

    dialog.querySelectorAll('[data-dialog-close]').forEach((button) => {
      button.addEventListener('click', () => closeDialog(dialog), { signal });
    });
  });

  document.querySelectorAll('[data-dialog-open]').forEach((opener) => {
    opener.addEventListener(
      'click',
      () => {
        const dialog = dialogs.get(opener.dataset.dialogOpen);
        if (!dialog || dialog.open) return;
        const returnTo = opener;
        dialog.addEventListener(
          'close',
          () => {
            try {
              returnTo.focus({ preventScroll: true });
            } catch {
              /* opener removed */
            }
          },
          { once: true },
        );
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
        openCount += 1;
        scroll?.lock?.();
      },
      { signal },
    );
  });

  return {
    open(id) {
      const dialog = dialogs.get(id);
      if (dialog && typeof dialog.showModal === 'function' && !dialog.open) {
        dialog.showModal();
        openCount += 1;
        scroll?.lock?.();
      }
    },
    close(id) {
      closeDialog(dialogs.get(id));
    },
    destroy() {
      controller.abort();
      dialogs.forEach((dialog) => closeDialog(dialog));
    },
  };
}
