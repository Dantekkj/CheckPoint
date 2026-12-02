$ErrorActionPreference = 'Stop'
Push-Location $PSScriptRoot
try { node iniciar.js } finally { Pop-Location }
