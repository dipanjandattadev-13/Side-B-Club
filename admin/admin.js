/* SIDE B CLUB - admin app (admin/admin.js).
   Vanilla JS, no framework: the admin only edits 13 names/prices and the media
   slots, so a small DOM helper is enough. Everything shown here comes from
   /api/admin/* (JSON) or the media manifest; every value is inserted with
   textContent / attributes, never as HTML. Mutations send the per-session CSRF
   token in the x-sbc-csrf header. */

import './admin.css';

const root = document.getElementById('adminRoot');

const ERROR_MESSAGES = {
  state: 'Sign-in expired or was tampered with. Please try again.',
  denied: 'GitHub sign-in was cancelled.',
  forbidden: 'That GitHub account is not allowed to use this admin.',
  config: 'GitHub sign-in is not configured on this deployment.',
  exchange: 'GitHub sign-in could not be completed. Please try again.',
  github: 'GitHub did not answer the user lookup. Please try again.',
};

const MIME_BY_EXT = {
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  avif: 'image/avif',
  mp4: 'video/mp4',
  webm: 'video/webm',
};

const state = {
  session: null,
  content: null,
  previews: {},
  manifest: null,
  busy: false,
  error: new URLSearchParams(location.search).get('error') || '',
};

/* ------------------------------------------------------------------ helpers */

function h(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props || {})) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'class') node.className = value;
    else if (key === 'text') node.textContent = value;
    else if (key === 'dataset') Object.assign(node.dataset, value);
    else if (key.startsWith('on') && typeof value === 'function')
      node.addEventListener(key.slice(2).toLowerCase(), value);
    else if (key in node && key !== 'list' && key !== 'type' && key !== 'form') node[key] = value;
    else node.setAttribute(key, value === true ? '' : String(value));
  }
  for (const child of children.flat(Infinity)) {
    if (child === null || child === undefined || child === false) continue;
    node.append(child instanceof Node ? child : document.createTextNode(String(child)));
  }
  return node;
}

function formatBytes(bytes) {
  if (!Number.isFinite(bytes)) return '';
  if (bytes >= 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${Math.round(bytes / 1024)} KB`;
}

function formatWhen(iso) {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso || '');
  return date.toLocaleString();
}

let toastTimer = 0;
function toast(message, { error = false } = {}) {
  document.querySelector('.toast')?.remove();
  const node = h('div', { class: `toast${error ? ' error' : ''}`, role: error ? 'alert' : 'status', text: message });
  document.body.append(node);
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => node.remove(), error ? 6000 : 3200);
}

class ApiError extends Error {
  constructor(message, status, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function api(path, { method = 'GET', body } = {}) {
  const headers = { Accept: 'application/json' };
  if (method !== 'GET') {
    headers['Content-Type'] = 'application/json';
    if (state.session?.csrf) headers['x-sbc-csrf'] = state.session.csrf;
  }
  let response;
  try {
    response = await fetch(path, {
      method,
      headers,
      credentials: 'same-origin',
      cache: 'no-store',
      body: method === 'GET' ? undefined : JSON.stringify(body ?? {}),
    });
  } catch {
    throw new ApiError('Network error - is the deployment reachable?', 0, 'network');
  }
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    if (response.status === 401 && path !== '/api/admin/session') {
      state.session = null;
      render();
    }
    throw new ApiError(
      data?.error || `Request failed (HTTP ${response.status})`,
      response.status,
      data?.code || 'error',
    );
  }
  return data;
}

async function refreshManifest() {
  try {
    const response = await fetch('/media/media-manifest.json', { cache: 'no-store' });
    state.manifest = response.ok ? await response.json() : null;
  } catch {
    state.manifest = null;
  }
}

async function refreshContent() {
  state.content = await api('/api/admin/content');
  state.previews = state.content.previews || {};
}

/* ------------------------------------------------------------------ actions */

async function load() {
  try {
    state.session = await api('/api/admin/session');
    await Promise.all([refreshContent(), refreshManifest()]);
  } catch (error) {
    if (error.status !== 401) toast(error.message, { error: true });
    state.session = null;
  }
  render();
}

async function signOut() {
  try {
    await api('/api/admin/session', { method: 'POST', body: {} });
  } catch (error) {
    toast(error.message, { error: true });
  }
  state.session = null;
  state.content = null;
  state.previews = {};
  render();
}

async function saveProducts() {
  const rows = [...document.querySelectorAll('#productRows tr')];
  const products = rows.map((row) => ({
    id: row.dataset.id,
    name: row.querySelector('input[name="name"]').value.trim(),
    price: Number(row.querySelector('input[name="price"]').value),
  }));
  const bad = products.find((p) => !p.name || !Number.isFinite(p.price) || p.price < 0);
  if (bad) {
    toast('Every product needs a name and a price of 0 or more.', { error: true });
    return;
  }
  await run(async () => {
    const result = await api('/api/admin/draft/products', { method: 'PUT', body: { products } });
    state.content.draft = result.draft;
    state.content.dirty = result.dirty;
    toast('Products saved to the draft. Publish to make them live.');
  });
}

async function discardDraft() {
  if (!window.confirm('Throw away all unpublished edits?')) return;
  await run(async () => {
    await api('/api/admin/draft/discard', { method: 'POST', body: {} });
    // Reload the whole admin state so draft previews match the discarded draft.
    await refreshContent();
    render();
    toast('Draft discarded.');
  });
}

async function publish() {
  const note = document.querySelector('#publishNote')?.value.trim() || '';
  const question = state.content?.dirty
    ? 'Publish these changes? The live site will rebuild.'
    : 'The draft matches the published site. Publish anyway (for example after resetting a slot)?';
  if (!window.confirm(question)) return;
  await run(async () => {
    const result = await api('/api/admin/publish', { method: 'POST', body: { note } });
    await refreshContent();
    render();
    toast(
      result.deploy?.triggered
        ? `Published v${result.version}. The rebuild has been triggered.`
        : `Published v${result.version}. Trigger the deploy manually if needed.`,
    );
  });
}

async function rollback(version) {
  if (!window.confirm(`Restore version ${version} as a new published version?`)) return;
  await run(async () => {
    const result = await api('/api/admin/rollback', { method: 'POST', body: { revision: version } });
    await refreshContent();
    render();
    toast(`Restored v${version} as v${result.version}.`);
  });
}

function mimeFor(file) {
  if (file.type) return file.type;
  const ext = String(file.name).split('.').pop().toLowerCase();
  return MIME_BY_EXT[ext] || 'application/octet-stream';
}

async function uploadSlot(slot, fileInput, button) {
  const file = fileInput.files && fileInput.files[0];
  if (!file) {
    toast('Choose a file first.', { error: true });
    return;
  }
  const mime = mimeFor(file);
  if (/svg/i.test(mime) || /\.svg$/i.test(file.name)) {
    toast('SVG files are not accepted. Upload a JPG, PNG, WebP or AVIF image.', { error: true });
    return;
  }
  const allowed =
    slot.kind === 'video' ? ['video/mp4', 'video/webm'] : ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
  if (!allowed.includes(mime)) {
    toast(`This slot accepts ${allowed.join(', ')}.`, { error: true });
    return;
  }
  if (file.size > slot.maxBytes) {
    toast(`File is ${formatBytes(file.size)}; the limit for this slot is ${formatBytes(slot.maxBytes)}.`, {
      error: true,
    });
    return;
  }

  await run(async () => {
    button.disabled = true;
    button.textContent = 'Uploading…';
    let result;
    try {
      const sign = await api('/api/admin/sign-upload', { method: 'POST', body: { slot: slot.key, mime } });
      const form = new FormData();
      form.append('file', file);
      form.append('api_key', sign.upload.apiKey);
      for (const [key, value] of Object.entries(sign.upload.params)) form.append(key, String(value));
      let uploaded;
      try {
        const response = await fetch(sign.upload.uploadUrl, { method: 'POST', body: form });
        uploaded = await response.json().catch(() => null);
        if (!response.ok || !uploaded?.public_id) {
          throw new Error(uploaded?.error?.message || `Cloudinary upload failed (HTTP ${response.status})`);
        }
      } catch (error) {
        throw new ApiError(error.message || 'Upload failed', 0, 'upload_failed');
      }
      result = await api(`/api/admin/slots/${encodeURIComponent(slot.key)}`, {
        method: 'PUT',
        body: { publicId: uploaded.public_id, version: Number(uploaded.version) || 1 },
      });
    } finally {
      // A successful upload re-renders the card, detaching the old button.
      if (button.isConnected) {
        button.disabled = false;
        button.textContent = 'Upload';
      }
    }
    // Only a server-verified upload reaches this point: update the draft,
    // show its preview and re-render the card immediately.
    state.content.draft = result.draft;
    state.content.dirty = result.dirty;
    if (result.preview) state.previews[slot.key] = result.preview;
    else delete state.previews[slot.key];
    render();
    toast('Upload verified and saved to the draft. Publish to make it live.');
  });
}

async function resetSlot(slot) {
  if (!window.confirm(`Reset "${slot.label}" to the built-in seed image? This needs a recent sign-in.`)) return;
  await run(async () => {
    const result = await api(`/api/admin/slots/${encodeURIComponent(slot.key)}`, { method: 'DELETE' });
    state.content.draft = result.draft;
    state.content.dirty = result.dirty;
    delete state.previews[slot.key];
    render();
    toast('Slot reset to its seed asset in the draft.');
  });
}

async function run(task) {
  if (state.busy) return;
  state.busy = true;
  document.body.dataset.busy = 'true';
  try {
    await task();
  } catch (error) {
    if (error.code === 'recent_login_required') {
      toast('Please sign in again (sign out, then sign in) to confirm this action.', { error: true });
    } else {
      toast(error.message || 'Something went wrong.', { error: true });
    }
  } finally {
    state.busy = false;
    delete document.body.dataset.busy;
  }
}

/* ------------------------------------------------------------------ render */

function renderLogin() {
  const wrap = h('div', { class: 'login' }, [
    h('h1', { text: 'SIDE B CLUB — Admin' }),
    h('p', { text: 'This area is private. Sign in with the owner GitHub account to edit the collection and media.' }),
  ]);
  if (state.error && ERROR_MESSAGES[state.error]) {
    wrap.append(h('p', { class: 'status dirty', role: 'alert', text: ERROR_MESSAGES[state.error] }));
  }
  const link = h('a', { class: 'btn', href: '/api/admin/login', text: 'Sign in with GitHub' });
  wrap.append(link);
  return wrap;
}

function renderProducts() {
  const draft = state.content.draft;
  const published = new Map(state.content.published.products.map((product) => [product.id, product]));
  const rows = draft.products.map((product) => {
    const live = published.get(product.id);
    const changed = live && (live.name !== product.name || live.price !== product.price);
    return h(
      'tr',
      { dataset: { id: product.id } },
      h('td', {}, h('code', { text: product.id })),
      h(
        'td',
        {},
        h('input', {
          type: 'text',
          name: 'name',
          value: product.name,
          maxLength: 40,
          'aria-label': `Name for ${product.id}`,
        }),
      ),
      h(
        'td',
        { class: 'price-cell' },
        h('input', {
          type: 'number',
          name: 'price',
          value: String(product.price),
          min: 0,
          max: 9999,
          step: 0.01,
          'aria-label': `USD price for ${product.id}`,
        }),
      ),
      h('td', { text: changed ? 'edited' : '' }),
    );
  });
  return h('section', { class: 'panel' }, [
    h('h2', { text: 'Collection — names and USD prices' }),
    h('p', {
      class: 'hint',
      text: 'Only product names (max 40 characters) and USD prices are editable. Everything else about a product is fixed in code.',
    }),
    h(
      'div',
      { class: 'scroll-x' },
      h('table', { class: 'table' }, [
        h(
          'thead',
          {},
          h(
            'tr',
            {},
            h('th', { text: 'ID' }),
            h('th', { text: 'Name' }),
            h('th', { text: 'Price' }),
            h('th', { text: '' }),
          ),
        ),
        h('tbody', { id: 'productRows' }, rows),
      ]),
    ),
    h(
      'div',
      { class: 'toolbar', style: undefined },
      h('button', {
        type: 'button',
        text: 'Save products to draft',
        onClick: () => saveProducts().catch((error) => toast(error.message, { error: true })),
      }),
    ),
  ]);
}

function assetSrc(src) {
  if (!src) return '';
  return src.startsWith('/') || src.startsWith('https://') ? src : `/${src}`;
}

function slotPreview(slot, value) {
  // A server-verified draft upload takes priority over the built manifest,
  // which only reflects the last published build. Videos preview their poster.
  const draftPreview = value?.publicId ? state.previews?.[slot.key] : null;
  if (draftPreview?.src) {
    return h('img', {
      class: 'slot-preview',
      src: draftPreview.src,
      alt: `Draft preview for ${slot.label}`,
      loading: 'lazy',
    });
  }
  const entry = state.manifest?.slots?.[slot.key];
  if (slot.kind === 'video') {
    const posterKey = entry?.posterSlot;
    const poster = posterKey ? state.manifest?.slots?.[posterKey] : null;
    const src = poster?.src || value?.poster?.src || '';
    if (src) {
      return h('img', {
        class: 'slot-preview',
        src: assetSrc(src),
        alt: `Current poster for ${slot.label}`,
        loading: 'lazy',
      });
    }
    return h('div', { class: 'slot-preview', role: 'img', 'aria-label': `Video slot: ${slot.label}` });
  }
  const src = entry?.src || `/${slot.seedPath}`;
  return h('img', {
    class: 'slot-preview',
    src: assetSrc(src),
    alt: `Current image for ${slot.label}`,
    loading: 'lazy',
  });
}

function renderSlots() {
  const registry = state.content.registry || [];
  const draftSlots = state.content.draft.slots;
  const sections = [];
  for (const slot of registry) {
    let group = sections.find((item) => item.name === slot.section);
    if (!group) {
      group = { name: slot.section, slots: [] };
      sections.push(group);
    }
    group.slots.push(slot);
  }
  const accept = (slot) =>
    slot.kind === 'video' ? 'video/mp4,video/webm' : 'image/jpeg,image/png,image/webp,image/avif';

  const blocks = sections.map((group) =>
    h('div', {}, [
      h('h3', { text: group.name }),
      h(
        'div',
        { class: 'slots-grid' },
        group.slots.map((slot) => {
          const value = draftSlots[slot.key];
          const managed = Boolean(value?.publicId);
          const live = state.content.published.slots[slot.key];
          const pending = managed !== Boolean(live?.publicId) || (managed && live?.publicId !== value?.publicId);
          const fileInput = h('input', {
            type: 'file',
            accept: accept(slot),
            'aria-label': `Choose a new file for ${slot.label}`,
          });
          const uploadBtn = h('button', {
            type: 'button',
            text: 'Upload',
            onClick: () => uploadSlot(slot, fileInput, uploadBtn),
          });
          const meta = managed
            ? `${value.width}×${value.height} · ${value.format} · ${formatBytes(value.bytes)}${pending ? ' · not published yet' : ''}`
            : `${slot.seedWidth}×${slot.seedHeight} seed · needs ≥ ${slot.minWidth}px wide, ${slot.aspectLabel}, max ${formatBytes(slot.maxBytes)}`;
          return h('article', { class: 'slot', dataset: { slot: slot.key } }, [
            h('div', { class: 'slot-head' }, [
              h('div', {}, [
                h('div', { class: 'slot-name', text: slot.label }),
                h('div', { class: 'slot-key', text: slot.key }),
              ]),
              h('span', {
                class: `chip${managed ? ' managed' : ''}${managed && pending ? ' draft' : ''}`,
                text: managed ? (pending ? 'Managed · draft' : 'Managed') : 'Seed',
              }),
            ]),
            slotPreview(slot, value),
            managed && pending
              ? h('div', { class: 'slot-draft-note', text: 'Draft preview — not live until published.' })
              : null,
            h('div', { class: 'slot-meta', text: meta }),
            h('div', { class: 'slot-actions' }, [
              fileInput,
              uploadBtn,
              managed
                ? h('button', { type: 'button', class: 'danger', text: 'Reset', onClick: () => resetSlot(slot) })
                : null,
            ]),
          ]);
        }),
      ),
    ]),
  );

  return h('section', { class: 'panel' }, [
    h('h2', { text: `Media slots (${registry.length})` }),
    h('p', {
      class: 'hint',
      text: 'Uploads are signed by the server, verified with Cloudinary, and only go live after you publish. SVG files are always rejected. Alt text is generated in code and is not editable here.',
    }),
    blocks,
  ]);
}

function renderRevisions() {
  const revisions = state.content.revisions || [];
  if (!revisions.length) {
    return h('section', { class: 'panel' }, [
      h('h2', { text: 'Revisions' }),
      h('p', { class: 'hint', text: 'No published revisions yet. The first publish creates one.' }),
    ]);
  }
  return h('section', { class: 'panel' }, [
    h('h2', { text: 'Revisions' }),
    h('p', {
      class: 'hint',
      text: 'The newest 20 published snapshots. Restoring needs a recent sign-in and creates a new version.',
    }),
    h(
      'ul',
      { class: 'rev-list' },
      revisions.map((revision) =>
        h('li', {}, [
          h('div', { class: 'rev-meta' }, [
            h('strong', { text: `v${revision.version}` }),
            ` · ${formatWhen(revision.at)} · ${revision.by || 'unknown'} · ${revision.managedSlots} managed slot(s)`,
            revision.note ? h('div', { class: 'rev-note', text: revision.note }) : null,
          ]),
          h('button', {
            type: 'button',
            class: 'secondary',
            text: 'Restore',
            onClick: () => rollback(revision.version),
          }),
        ]),
      ),
    ),
  ]);
}

function renderAudit() {
  const audit = (state.content.audit || []).slice(0, 60);
  return h('section', { class: 'panel' }, [
    h('h2', { text: 'Audit log' }),
    audit.length
      ? h(
          'ul',
          { class: 'audit-list' },
          audit.map((entry) =>
            h('li', {}, [
              h('span', { class: 'when', text: formatWhen(entry.at) }),
              h('strong', { text: entry.action || 'event' }),
              h('span', {
                text: [
                  entry.by,
                  entry.slot,
                  entry.version !== undefined ? `v${entry.version}` : null,
                  entry.from !== undefined ? `from v${entry.from}` : null,
                ]
                  .filter(Boolean)
                  .join(' · '),
              }),
            ]),
          ),
        )
      : h('p', { class: 'hint', text: 'Nothing recorded yet.' }),
  ]);
}

function renderApp() {
  const { session, content } = state;
  const dirty = Boolean(content.dirty);
  const expires = new Date(session.expiresAt);
  const topbar = h('div', { class: 'topbar' }, [
    h('div', {}, [
      h('h1', { text: 'SIDE B CLUB — Admin' }),
      h('div', {
        class: 'who',
        text: `Signed in as ${session.login} · session ends ${expires.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}${session.recentLogin ? ' · recent login ✓' : ''}`,
      }),
    ]),
    h('button', { type: 'button', class: 'secondary', text: 'Sign out', onClick: signOut }),
  ]);

  const toolbar = h('section', { class: 'panel' }, [
    h('div', { class: 'toolbar' }, [
      h('span', {
        class: `status ${dirty ? 'dirty' : 'clean'}`,
        role: 'status',
        text: dirty
          ? `Draft has unpublished changes (live: v${content.published.version})`
          : `Published v${content.published.version} — draft matches live`,
      }),
      h('input', {
        type: 'text',
        id: 'publishNote',
        placeholder: 'Publish note (optional)',
        maxLength: 200,
        'aria-label': 'Publish note',
      }),
      h('button', { type: 'button', text: 'Publish', onClick: publish }),
      h('button', {
        type: 'button',
        class: 'secondary',
        text: 'Discard draft',
        onClick: discardDraft,
        disabled: !dirty,
      }),
    ]),
    h('p', {
      class: 'hint',
      text: `Publishing and restoring need a sign-in from the last 10 minutes. Limits: ${content.limits.publishPerHour} publishes/hour, ${content.limits.editPerMinute} edits/minute, ${content.limits.signUploadPerMinute} upload signatures/minute.`,
    }),
  ]);

  return [topbar, toolbar, renderProducts(), renderSlots(), renderRevisions(), renderAudit()];
}

function render() {
  root.replaceChildren();
  if (!state.session) {
    root.append(renderLogin());
    return;
  }
  if (!state.content) {
    root.append(h('p', { class: 'boot', text: 'Loading content…' }));
    return;
  }
  root.append(...renderApp());
}

/* -------------------------------------------------------------------- boot */

load();
