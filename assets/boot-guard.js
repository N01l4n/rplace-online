(function(){
  function showFallback(title, msg) {
    var root = document.getElementById('root');
    if (!root || root.getAttribute('data-mounted') === '1') return;
    while (root.firstChild) root.removeChild(root.firstChild);
    var box = document.createElement('div');
    box.style.cssText = 'width:100%;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0c0e13;color:#f3f5f8;padding:24px;text-align:center;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;';
    var dot = document.createElement('div');
    dot.style.cssText = 'width:18px;height:18px;border-radius:5px;background:#ff4500;';
    var h = document.createElement('strong');
    h.style.fontSize = '18px';
    h.textContent = title;
    var p = document.createElement('p');
    p.style.cssText = 'font-size:13.5px;color:#9aa3b2;max-width:360px;margin:0;line-height:1.5;';
    p.textContent = msg;
    var btn = document.createElement('button');
    btn.type = 'button';
    btn.textContent = 'Recharger la page';
    btn.style.cssText = 'background:#ff4500;color:#fff;border:none;border-radius:999px;padding:11px 24px;font-weight:700;font-size:14px;cursor:pointer;';
    btn.addEventListener('click', function(){ window.location.reload(); });
    box.appendChild(dot);
    box.appendChild(h);
    box.appendChild(p);
    box.appendChild(btn);
    root.appendChild(box);
  }
  var hasCanvas = false;
  try {
    var c = document.createElement('canvas');
    hasCanvas = !!(c && c.getContext && c.getContext('2d'));
  } catch (e) {}
  var hasCore = hasCanvas && typeof Promise === 'function' && typeof fetch === 'function' && typeof Uint8Array === 'function';
  if (!hasCore) {
    showFallback(
      'Navigateur trop ancien',
      'Votre navigateur ne prend pas en charge les fonctions de base requises (Canvas 2D / Fetch / ES6). Mettez à jour Chrome, Safari ou Firefox pour accéder à r/place Online.'
    );
    return;
  }
  window.addEventListener('error', function () {
    setTimeout(function () {
      var r = document.getElementById('root');
      if (r && r.getAttribute('data-mounted') !== '1') {
        showFallback(
          'Chargement interrompu',
          'Le démarrage de la toile a été interrompu (connexion lente ou navigateur ancien). Essayez de recharger ou de désactiver la traduction automatique.'
        );
      }
    }, 1500);
  });
  setTimeout(function () {
    var r = document.getElementById('root');
    if (r && r.getAttribute('data-mounted') !== '1') {
      showFallback(
        'Chargement trop long',
        'La connexion semble très lente ou bloquée. Vérifiez votre réseau puis rechargez la toile.'
      );
    }
  }, 18000);
})();
