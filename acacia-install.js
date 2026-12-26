// --- INSTALL AS AN APP (works on https or localhost) ---
(function () {
  var standalone = () => (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));
  let deferred = null, pill = null;
  const hidden = () => { try { return Date.now() < Number(localStorage.getItem('acx_install_hidden') || 0); } catch (e) { return false; } };
  const hide = (days) => { if (days) { try { localStorage.setItem('acx_install_hidden', Date.now() + days * 864e5); } catch (e) {} } if (pill) { pill.remove(); pill = null; } };
  function show(label, onclick) {
    if (pill || standalone() || hidden() || !document.body) return;
    pill = document.createElement('div');
    pill.style.cssText = 'position:fixed;bottom:16px;left:16px;z-index:70;display:flex;align-items:center;gap:6px;background:#141514;color:#fff;border-radius:999px;padding:9px 8px 9px 16px;font:600 13px system-ui,Segoe UI,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.35);cursor:pointer;max-width:calc(100vw - 80px)';
    pill.innerHTML = '<span></span><button type="button" aria-label="Dismiss" style="padding:0 8px;opacity:.85;font-size:16px;line-height:1;background:none;border:0;color:inherit;cursor:pointer">&times;</button>';
    pill.firstChild.textContent = label;
    pill.addEventListener('click', e => { if (e.target.tagName === 'BUTTON') return hide(7); onclick(); });
    document.body.appendChild(pill);
  }
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); deferred = e; show('Install app', () => { if (!deferred) return; deferred.prompt(); deferred.userChoice.then(() => { deferred = null; hide(); }, () => {}); }); });
  window.addEventListener('appinstalled', () => hide());
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
  if (ios) window.addEventListener('load', () => setTimeout(() => show('Install: tap Share, then Add to Home Screen', () => hide(7)), 2500));
})();
