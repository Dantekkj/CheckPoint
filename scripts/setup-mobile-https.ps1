# Compatibilidade: preparação ÚNICA da CA local. npm run dev emite/renova o certificado automaticamente.
param([string]$IpAddress)
$ErrorActionPreference = 'Stop'
if (-not (Get-Command mkcert -ErrorAction SilentlyContinue)) {
  Write-Host 'Instale o mkcert uma unica vez: winget install --id FiloSottile.mkcert -e' -ForegroundColor Yellow
  Write-Host 'Abra um terminal novo depois de instalar e tente novamente.'
  exit 1
}
& mkcert -install
if ($LASTEXITCODE -ne 0) { throw 'Falha ao instalar a CA local.' }
Write-Host ''
Write-Host 'Pronto: basta executar npm run dev na pasta CheckPoint.' -ForegroundColor Green
Write-Host 'O npm run dev inclui automaticamente os IPs locais e configura HTTPS.'
if ($IpAddress) { Write-Host 'O parametro antigo -IpAddress nao e mais necessario.' }
Write-Host 'Para habilitar o microfone no celular, instale/confie SOMENTE no rootCA.pem publico no seu proprio aparelho.'
Write-Host 'Caminho da CA publica:'
& mkcert -CAROOT
Write-Host 'NUNCA copie, envie ou instale rootCA-key.pem no celular.' -ForegroundColor Yellow
