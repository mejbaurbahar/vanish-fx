(() => {
  // 1. Browser Auto-Detection for Store Redirect
  const ua = navigator.userAgent;
  let label = 'Chrome';
  let target = 'download.html'; // Chrome listing is not public yet; restore the store URL on approval
  if (/Firefox\//i.test(ua)) {
    label = 'Firefox';
    target = 'https://addons.mozilla.org/en-US/firefox/addon/vanish-fx-ai-camera-effects/';
  } else if (/Edg\//i.test(ua)) {
    label = 'Microsoft Edge';
    target = 'https://microsoftedge.microsoft.com/addons/detail/vanish-fx-%E2%80%93-ai-camera-eff/kgfddjmhgbamgjceediflclhibmdalco';
  } else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) {
    label = 'Safari (Coming Soon)';
    target = 'download.html#safari';
  }

  const detEl = document.getElementById('detectedBrowser');
  const btn = document.getElementById('smartInstallBtn');
  const stackTitle = document.getElementById('stackStoreTitle');
  if (detEl) detEl.textContent = label;
  if (btn) {
    btn.href = target;
    btn.target = '_blank';
  }
  if (stackTitle) {
    stackTitle.textContent = 'GET FOR ' + label.toUpperCase();
  }

  // 2. Scroll-Triggered Reveal Animations (mobile-safe low threshold + scroll fallback)
  const reveals = document.querySelectorAll('.reveal');
  const revealVisible = () => {
    const vh = window.innerHeight || document.documentElement.clientHeight;
    reveals.forEach((el) => {
      if (el.classList.contains('in-view')) return;
      const rect = el.getBoundingClientRect();
      if (rect.top < vh + 60) {
        el.classList.add('in-view');
      }
    });
  };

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
      { threshold: 0.02, rootMargin: '0px 0px -16px 0px' }
    );
    reveals.forEach((el) => io.observe(el));
    window.addEventListener('scroll', revealVisible, { passive: true });
    window.addEventListener('resize', revealVisible, { passive: true });
    revealVisible();
  } else {
    reveals.forEach((el) => el.classList.add('in-view'));
  }

  // 3. Subtle Mouse Parallax on Hero Tag Pills
  const hero = document.querySelector('.hero-hills');
  const tags = document.querySelectorAll('.tag-pill');
  if (hero && tags.length) {
    hero.addEventListener('mousemove', (e) => {
      const rect = hero.getBoundingClientRect();
      const nx = (e.clientX - rect.left) / rect.width - 0.5;
      const ny = (e.clientY - rect.top) / rect.height - 0.5;
      tags.forEach((t, idx) => {
        const d = idx % 2 === 0 ? 14 : -12;
        t.style.marginLeft = `${nx * d}px`;
        t.style.marginTop = `${ny * d}px`;
      });
    });
  }

  // 4. Creatie Googly-Eyes Mouse Avatar Follower
  if (window.matchMedia && window.matchMedia('(pointer: fine)').matches) {
    const cursorEl = document.createElement('div');
    cursorEl.className = 'creatie-eye-cursor';
    cursorEl.setAttribute('aria-hidden', 'true');
    cursorEl.innerHTML = `
      <div class="creatie-eye"><div class="creatie-pupil"><div class="creatie-glint"></div></div></div>
      <div class="creatie-eye"><div class="creatie-pupil"><div class="creatie-glint"></div></div></div>
    `;
    document.body.appendChild(cursorEl);
    const pupils = cursorEl.querySelectorAll('.creatie-pupil');

    let targetX = -100;
    let targetY = -100;
    let curX = -100;
    let curY = -100;
    let prevX = 0;
    let prevY = 0;
    let visible = false;

    window.addEventListener('mousemove', (e) => {
      targetX = e.clientX + 18;
      targetY = e.clientY + 12;
      if (!visible) {
        curX = targetX;
        curY = targetY;
        visible = true;
        cursorEl.classList.add('visible');
      }
      const dx = Math.max(-4, Math.min(4, (e.clientX - prevX) * 0.35));
      const dy = Math.max(-5, Math.min(5, (e.clientY - prevY) * 0.35));
      prevX = e.clientX;
      prevY = e.clientY;
      pupils.forEach((p) => {
        p.style.transform = `translate(${dx}px, ${dy}px)`;
      });

      const interactive = e.target && e.target.closest && e.target.closest('a, button, .pinned-card, .service-row, .review-card, .faq-pill, .pinned-btn, .tag-pill, .dock-item, .hero-stack-card');
      cursorEl.classList.toggle('is-hover', Boolean(interactive));
    }, { passive: true });

    document.addEventListener('mouseleave', () => {
      visible = false;
      cursorEl.classList.remove('visible');
    });

    const tick = () => {
      curX += (targetX - curX) * 0.22;
      curY += (targetY - curY) * 0.22;
      cursorEl.style.transform = `translate3d(${curX}px, ${curY}px, 0)`;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  }

  // 5. Interactive Pastel FAQ Pills
  document.querySelectorAll('.faq-pill').forEach((pill) => {
    pill.addEventListener('click', () => {
      pill.classList.toggle('open');
    });
  });

  // 6. Full-Buffer Demo Video Preloader (prevents network stalls during playback)
  const demoVideos = document.querySelectorAll('.demo-video-card video');
  if (demoVideos.length > 0 && typeof fetch === 'function') {
    const preloadToBlob = () => {
      const firstSource = demoVideos[0].querySelector('source');
      const videoUrl = firstSource ? firstSource.getAttribute('src') : demoVideos[0].currentSrc;
      if (!videoUrl) return;
      fetch(videoUrl, { cache: 'force-cache' })
        .then((res) => (res.ok ? res.blob() : null))
        .then((blob) => {
          if (!blob) return;
          const blobUrl = URL.createObjectURL(blob);
          demoVideos.forEach((video) => {
            const wasPlaying = !video.paused && !video.ended;
            const time = video.currentTime || 0;
            video.src = blobUrl;
            video.load();
            if (time > 0) {
              video.addEventListener('loadedmetadata', () => {
                video.currentTime = time;
                if (wasPlaying) video.play().catch(() => {});
              }, { once: true });
            }
          });
        })
        .catch(() => {});
    };
    if (document.readyState === 'complete') {
      preloadToBlob();
    } else {
      window.addEventListener('load', preloadToBlob, { once: true });
    }
  }
})();
