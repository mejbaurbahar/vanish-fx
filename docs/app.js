(() => {
  // 1. Browser Auto-Detection for Store Redirect
  const ua = navigator.userAgent;
  let label = 'Chrome';
  let target = 'https://chromewebstore.google.com/detail/ochhajgoohlfmckcjdoloahaefhdfgak';
  if (/Firefox\//i.test(ua)) {
    label = 'Firefox';
    target = 'https://addons.mozilla.org/en-US/firefox/search/?q=Vanish%20FX';
  } else if (/Edg\//i.test(ua)) {
    label = 'Microsoft Edge';
    target = 'https://microsoftedge.microsoft.com/addons/search/Vanish%20FX';
  } else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    label = 'Safari (Apple)';
    target = 'https://apps.apple.com/us/search?term=Vanish%20FX';
  }

  const detEl = document.getElementById('detectedBrowser');
  const btn = document.getElementById('smartInstallBtn');
  if (detEl) detEl.textContent = label;
  if (btn) {
    btn.textContent = 'GET FOR ' + label.toUpperCase() + ' ↗';
    btn.href = target;
    btn.target = '_blank';
  }

  // 2. Navigation Drawer Toggle
  const menuBtn = document.getElementById('menuToggle');
  const closeBtn = document.getElementById('menuClose');
  const drawer = document.getElementById('navDrawer');
  if (menuBtn && drawer) {
    menuBtn.addEventListener('click', () => drawer.classList.add('open'));
  }
  if (closeBtn && drawer) {
    closeBtn.addEventListener('click', () => drawer.classList.remove('open'));
  }

  // 3. Scroll-Triggered Reveal Animations
  const reveals = document.querySelectorAll('.reveal');
  if ('IntersectionObserver' in window) {
    const io = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('in-view');
            io.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    reveals.forEach((el) => io.observe(el));
  } else {
    reveals.forEach((el) => el.classList.add('in-view'));
  }

  // 4. Subtle Mouse Parallax on Hero Stickers
  const hero = document.querySelector('.hero-frame');
  const stickers = document.querySelectorAll('.sticker');
  if (hero && stickers.length) {
    hero.addEventListener('mousemove', (e) => {
      const rect = hero.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      stickers.forEach((st, idx) => {
        const depth = (idx % 2 === 0 ? 18 : -14);
        st.style.marginLeft = `${nx * depth}px`;
        st.style.marginTop = `${ny * depth}px`;
      });
    });
  }
})();
