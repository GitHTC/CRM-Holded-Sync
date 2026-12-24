/**
 * Correo abierto en Gmail -> panel de la extensión.
 *
 * - Lee remitentes, destinatarios y asunto de la conversación visible (no el cuerpo).
 * - Solo trabaja mientras el panel está abierto y la vista de CRM ha pedido el correo.
 * - Los datos se envían únicamente al iframe de la propia extensión.
 */
(() => {
  if (window.top !== window) return;

  const PANEL_ID = 'holded-sync-panel-container'; // creado por content.js
  const POLL_MS = 1000;
  const MAX_PEOPLE = 10;

  let extensionOrigin;
  try {
    extensionOrigin = new URL(chrome.runtime.getURL('/')).origin;
  } catch (e) {
    return; // extensión recargada: contexto invalidado
  }

  let subscriber = null; // ventana del panel que ha pedido el correo abierto
  let lastSent = null;

  const isVisible = (el) => el.getClientRects().length > 0;

  function readOpenEmail() {
    // Gmail conserva en el DOM vistas anteriores ocultas: solo interesa la visible
    const heading = [...document.querySelectorAll('h2.hP')].find(isVisible);
    if (!heading) return null;
    const view = heading.closest('[role="main"]') || document;

    // Del mensaje más reciente al más antiguo: primero remitentes, después destinatarios
    const people = new Map();
    const collect = (selector) => {
      [...view.querySelectorAll(selector)].reverse().forEach((n) => {
        const email = (n.getAttribute('email') || '').trim().toLowerCase();
        if (!email.includes('@') || people.has(email)) return;
        const name = (n.getAttribute('name') || n.textContent || '').trim();
        people.set(email, { email, name: name.slice(0, 200) });
      });
    };
    collect('span.gD[email]');
    collect('span.g2[email]');

    const subject = (heading.textContent || '').trim().slice(0, 200);
    return {
      threadId: heading.getAttribute('data-legacy-thread-id') || subject,
      subject,
      people: [...people.values()].slice(0, MAX_PEOPLE),
    };
  }

  function panelFrame() {
    const panel = document.getElementById(PANEL_ID);
    if (!panel || panel.style.display === 'none') return null;
    return panel.querySelector('iframe');
  }

  function sync() {
    if (!subscriber || document.hidden) return;
    const frame = panelFrame();
    if (!frame || frame.contentWindow !== subscriber) return;
    const email = readOpenEmail();
    const key = JSON.stringify(email);
    if (key === lastSent) return;
    lastSent = key;
    subscriber.postMessage({ action: 'openEmail', email }, extensionOrigin);
  }

  window.addEventListener('message', (event) => {
    if (event.origin !== extensionOrigin) return;
    if (!event.data || event.data.action !== 'requestOpenEmail') return;
    const frame = panelFrame();
    if (!frame || event.source !== frame.contentWindow) return;
    subscriber = event.source;
    lastSent = null;
    sync();
  });

  setInterval(sync, POLL_MS);
})();
