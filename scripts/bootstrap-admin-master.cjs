'use strict';
// Desativado na arquitetura v7: a identidade do único Master é provisionada
// automaticamente durante a configuração local inicial; nunca promova um gestor.
console.error('[CheckPoint] Este bootstrap legado foi desativado. Use npm run dev em uma instalação local segura para provisionar o único Admin Master.');
process.exitCode = 1;
