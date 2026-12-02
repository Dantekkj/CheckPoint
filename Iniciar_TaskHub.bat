@echo off
echo Iniciando TaskHub Backend...
cd /d "%~dp0backend"

:: Instala as dependencias se não existirem
if not exist "node_modules" (
    echo Instalando dependencias do backend...
    call npm.cmd install
)

:: Inicia o backend em uma nova janela
start "TaskHub Backend" cmd /k "npm.cmd start"

:: Aguarda alguns segundos para garantir que a API iniciou
timeout /t 3 >nul

echo Abrindo o TaskHub Frontend...
cd /d "%~dp0frontend"

:: Abre o HTML diretamente
start login.html
