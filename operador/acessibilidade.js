/* Compatibilidade: a acessibilidade unificada agora reside em /js/acessibilidade.js */
(function () {
  'use strict';
  if (window.ExAcessibilidade && !window.ExOperadorAcessibilidade) {
    window.ExOperadorAcessibilidade = window.ExAcessibilidade;
  }
})();
