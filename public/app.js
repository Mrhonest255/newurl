(function(){
  const $ = (s, r=document) => r.querySelector(s);
  const $$ = (s, r=document) => Array.from(r.querySelectorAll(s));

  // Theme toggle
  const themeBtn = $('#themeToggle');
  if (themeBtn) {
    themeBtn.addEventListener('click', () => {
      const cur = document.documentElement.getAttribute('data-theme') || 'dark';
      const next = cur === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', next);
      try { localStorage.setItem('theme', next); } catch {}
    });
  }

  // Clipboard helper
  window.copyText = async (t) => { try { await navigator.clipboard.writeText(t); alert('Copied'); } catch(e) { console.error(e); } };

  // Recent links persisted locally
  function addRecent(item){
    try{
      const key = 'recent_links_v1';
      const arr = JSON.parse(localStorage.getItem(key) || '[]');
      arr.unshift(item);
      const uniq = [];
      const seen = new Set();
      for (const it of arr){ if (!seen.has(it.shortUrl)){ uniq.push(it); seen.add(it.shortUrl); } }
      localStorage.setItem(key, JSON.stringify(uniq.slice(0, 10)));
      renderRecent();
    }catch{}
  }

  function renderRecent(){
    const el = $('#recentList');
    if (!el) return;
    try{
      const arr = JSON.parse(localStorage.getItem('recent_links_v1') || '[]');
      el.innerHTML = arr.map(x => `<li><a href="${x.shortUrl}" target="_blank">${x.shortUrl}</a> <button class="btn-ghost" onclick="copyText('${x.shortUrl}')">Copy</button></li>`).join('') || '<li class="muted">No recent links</li>';
    }catch{ el.innerHTML = '<li class="muted">No recent links</li>'; }
  }
  renderRecent();

  // Alias availability check
  const aliasInput = document.querySelector('input[name="alias"]');
  const aliasHint = document.getElementById('aliasHint');
  let aliasTimer;
  if (aliasInput && aliasHint){
    aliasInput.addEventListener('input', () => {
      const v = aliasInput.value.trim();
      aliasHint.textContent = '';
      if (!v){ return; }
      clearTimeout(aliasTimer);
      aliasTimer = setTimeout(async () => {
        try{
          const res = await fetch(`/api/check/${encodeURIComponent(v)}`);
          const j = await res.json();
          if (j.valid && j.available){ aliasHint.textContent = 'Available'; aliasHint.style.color = '#45d483'; }
          else if (!j.valid){ aliasHint.textContent = 'Invalid alias'; aliasHint.style.color = '#e02222'; }
          else { aliasHint.textContent = 'Taken'; aliasHint.style.color = '#e0a322'; }
        }catch{}
      }, 300);
    });
  }

  // Enhance result section if present
  const result = document.getElementById('result');
  if (result && result.dataset.short){
    addRecent({ shortUrl: result.dataset.short });
  }
})();
