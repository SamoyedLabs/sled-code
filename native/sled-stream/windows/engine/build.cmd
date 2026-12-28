@echo off
rem build.cmd <unpacked LiveKit library folder> <output .node file>
rem Needs the Visual Studio 2022 C++ build tools. Node's headers are not needed.
setlocal
if "%~2"=="" exit /b 2
for /f "usebackq delims=" %%i in (`"%ProgramFiles(x86)%\Microsoft Visual Studio\Installer\vswhere.exe" -all -products * -latest -property installationPath`) do set VS=%%i
if not defined VS exit /b 1
call "%VS%\VC\Auxiliary\Build\vcvars64.bat" >nul || exit /b 1
set W=%~f1
set OUT=%~f2
set OBJ=%TEMP%\sled-engine-%RANDOM%%RANDOM%
mkdir "%OBJ%" || exit /b 1
cd /d "%~dp0"
cl /nologo /std:c++20 /O2 /MT /MP /EHsc /Zc:__cplusplus /bigobj /wd4068 /DWEBRTC_WIN /DNOMINMAX /DWIN32_LEAN_AND_MEAN /DNDEBUG /D_WIN32_WINNT=0x0A00 /I"%W%\include" /I"%W%\include\third_party\abseil-cpp" /Fo"%OBJ%\\" /LD addon.cpp details.cpp gpu.cpp rtc.cpp sound.cpp /Fe:"%OUT%" /link /OPT:REF /IMPLIB:"%OBJ%\engine.lib" "%W%\lib\webrtc.lib" d3d11.lib windowscodecs.lib dxgi.lib dxguid.lib windowsapp.lib winmm.lib ws2_32.lib iphlpapi.lib secur32.lib crypt32.lib bcrypt.lib ole32.lib oleaut32.lib strmiids.lib dmoguids.lib wmcodecdspuuid.lib msdmo.lib amstrmid.lib user32.lib gdi32.lib advapi32.lib shcore.lib dwmapi.lib shlwapi.lib uuid.lib
set RESULT=%ERRORLEVEL%
rmdir /s /q "%OBJ%"
exit /b %RESULT%
