@echo off
cd /d "%~dp0"
rem Libraries live outside this folder so OneDrive does not sync them.
set "VENV=%LOCALAPPDATA%\LastHop\venv"
if not exist "%VENV%" (
  echo Setting up Python, first run only...
  python -m venv "%VENV%" || goto fail
  "%VENV%\Scripts\python" -m pip install -q -r backend\requirements.txt || goto fail
)
if not exist frontend\dist (
  echo Building the interface, first run only...
  pushd frontend
  call npm ci || goto fail
  call npm run build || goto fail
  popd
)
if not exist backend\models\mule_model.joblib (
  echo Training the model, about 7 minutes...
  pushd backend
  "%VENV%\Scripts\python" -m lasthop.train || goto fail
  popd
)
echo LastHop will be ready at http://localhost:8000 in about 15 seconds
cd backend
"%VENV%\Scripts\python" -m uvicorn lasthop.api:app --port 8000
goto :eof
:fail
echo Setup failed. See the message above.
exit /b 1
