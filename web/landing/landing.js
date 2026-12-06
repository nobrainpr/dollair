/* Landing-only navigation. Documents use their own document navigation module. */
(() => {
  'use strict';
  const storage = {
    set(key, value) { try { localStorage.setItem(key, value); } catch { /* Links still carry the referral. */ } }
  };
  const incoming = new URL(location.href);
  const referral = (incoming.searchParams.get('ref') || '').toUpperCase();
  const validReferral = /^[A-Z2-9]{8}$/.test(referral) ? referral : '';
  if (validReferral) storage.set('dl-ref', validReferral);

  if (validReferral) document.querySelectorAll('a[data-play]').forEach(link => {
    const url = new URL(link.getAttribute('href'), location.href);
    if (url.origin !== location.origin) return;
    url.searchParams.set('ref', validReferral);
    link.setAttribute('href', url.pathname + url.search + url.hash);
  });
})();
