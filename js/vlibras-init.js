(function () {
  'use strict';
  try {
    if (!window.__exVlibrasIniciado && window.VLibras && window.VLibras.Widget) {
      window.__exVlibrasIniciado = true;
      new window.VLibras.Widget('https://vlibras.gov.br/app');
    }
  } catch { /* falha isolada do widget externo */ }
})();
