(function(){
  function showFallback(title, msg) {
    var root = document.getElementById('root');
    if (!root || root.getAttribute('data-mounted') === '1') return;
    root.innerHTML =
      '<div style="width:100%;height:100vh;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;background:#0f1115;color:#f3f4f6;padding:24px;text-align:center;font-family:system-ui,-apple-system,sans-serif;box-sizing:border-box;">' +
      '<div style="width:18px;height:18px;border-radius:5px;background:#ff4500;"></div>' +
      '<strong style="font-size:18px;">' + title + '</strong>' +
      '<p style="font-size:13.5px;color:#9ca3af;max-width:360px;margin:0;line-height:1.5;">' + msg + '</p>' +
      '<button type="button" onclick="window.location.reload()" style="background:#ff4500;color:#fff;border:none;border-radius:999px;padding:11px 24px;font-weight:700;font-size:14px;cursor:pointer;">Recharger la page</button>' +
      '</div>';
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
