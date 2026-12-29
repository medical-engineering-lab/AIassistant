@echo off
chcp 65001 >nul
cd /d "%~dp0backend"

where python >nul 2>nul
if errorlevel 1 (
  echo [错误] 未检测到 Python，请先安装 Python 3.9+（安装时勾选 Add Python to PATH）
  pause
  exit /b 1
)

if not exist "data\app.db" (
  echo [初始化] 安装依赖并导入已有题库...
  python -m pip install -r requirements.txt
  python scripts\import_xlsx.py
)

echo [启动] http://127.0.0.1:8000
python run.py
pause
