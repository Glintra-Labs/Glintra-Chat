# ChatDemo Android manual build script (no Gradle):
# aapt2 + javac + d8 + zipalign + apksigner, self-signed APK.
#
# Usage (from android/):
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Mode release
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Mode debug
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Mode release -NoVersionBump
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -Mode release -SkipFrontend
#   powershell -ExecutionPolicy Bypass -File .\build.ps1 -StorePass xxx -KeyPass xxx
#
# Passwords come from -StorePass/-KeyPass or env vars CHATDEMO_STORE_PASS / CHATDEMO_KEY_PASS.
# Keystore and passwords are NOT committed (android/keystore/ is gitignored).
# Always reuse the same keystore for the same package, or users must uninstall first.

param(
    [ValidateSet('debug', 'release')]
    [string]$Mode = 'release',
    [string]$Keystore = '',
    [string]$StorePass = '',
    [string]$KeyPass = '',
    [switch]$NoVersionBump,
    [switch]$SkipFrontend,
    [string]$Sdk = 'D:\DSH\tools\android-sdk',
    [string]$Jdk = 'D:\DSH\tools\jdk21\jdk-21.0.12.1+1'
)

$ErrorActionPreference = 'Stop'
$androidDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$projectRoot = Split-Path -Parent $androidDir

# ---------- toolchain ----------
$buildTools = Join-Path $Sdk 'build-tools\35.0.0'
$androidJar = Join-Path $Sdk 'platforms\android-35\android.jar'
$aapt2 = Join-Path $buildTools 'aapt2.exe'
$zipalign = Join-Path $buildTools 'zipalign.exe'
$javaBin = Join-Path $Jdk 'bin'
$javac = Join-Path $javaBin 'javac.exe'
$keytool = Join-Path $javaBin 'keytool.exe'
$javaExe = Join-Path $javaBin 'java.exe'
$apksignerJar = Join-Path $buildTools 'apksigner.jar'
$d8Jar = Join-Path $buildTools 'd8.jar'
# Python is used only for packing assets with canonical zip entry names.
$pythonExe = 'C:\Users\41760\.dsh\dsh-runtimes\dsh-primary-runtime\dependencies\python\python.exe'

foreach ($tool in @($aapt2, $zipalign, $javac, $keytool, $javaExe, $apksignerJar, $d8Jar, $androidJar, $pythonExe)) {
    if (-not (Test-Path $tool)) {
        Write-Error "Missing tool: $tool"
        exit 1
    }
}
$env:PATH = "$javaBin;$env:PATH"
$env:JAVA_HOME = $Jdk

# ---------- version ----------
$versionFile = Join-Path $androidDir 'version.properties'
if (Test-Path $versionFile) {
    $props = @{}
    Get-Content $versionFile | ForEach-Object {
        if ($_ -match '^\s*(\w+)\s*=\s*(\d+)\s*$') { $props[$matches[1]] = [int]$matches[2] }
        elseif ($_ -match '^\s*name\s*=\s*(\S+)\s*$') { $props['name'] = $matches[1] }
    }
    $versionCode = [int]$props['code']
    $versionName = if ($props['name']) { [string]$props['name'] } else { '0.0.1' }
} else {
    $versionCode = 1
    $versionName = '0.0.1'
}
if (-not $NoVersionBump) {
    $versionCode += 1
}
# User-visible version is read from version.properties (name=), e.g. 1.2.1.
# Bump the last number by 0.0.1 for each release (1.2.1 -> 1.2.2 -> ...);
# versionCode keeps increasing per build (required for install-updates).
"code=$versionCode`nname=$versionName" | Set-Content $versionFile -Encoding ascii
Write-Host "== versionCode=$versionCode versionName=$versionName =="

# ---------- frontend build ----------
if (-not $SkipFrontend) {
    Write-Host '== frontend build =='
    $env:NODE_ENV = 'production'
    Remove-Item (Join-Path $projectRoot 'dist') -Recurse -Force -ErrorAction SilentlyContinue
    Push-Location $projectRoot
    cmd /c "node_modules\.bin\rspack.cmd build -c rspack.config.ts"
    if ($LASTEXITCODE -ne 0) { throw 'frontend build failed' }
    Pop-Location
}
$dist = Join-Path $projectRoot 'dist'
if (-not (Test-Path (Join-Path $dist 'index.html'))) {
    throw 'dist/index.html missing; build the frontend first (drop -SkipFrontend)'
}

# ---------- clean + dirs ----------
$build = Join-Path $androidDir 'build'
Remove-Item $build -Recurse -Force -ErrorAction SilentlyContinue
$assetsWeb = Join-Path $build 'assets\web'
$classes = Join-Path $build 'classes'
$dex = Join-Path $build 'dex'
New-Item -ItemType Directory -Force -Path $assetsWeb, $classes, $dex | Out-Null
Copy-Item (Join-Path $dist '*') $assetsWeb -Recurse -Force

# ---------- 1. aapt2 compile + link ----------
# NOTE: do NOT use aapt2 -A for the frontend assets. On Windows, aapt2 writes the
# sub-directory separator as a backslash into the zip entry names, and Android's
# AssetManager cannot open "web/index.html" then (FileNotFoundException on device).
# Assets are added afterwards with Python's zipfile using forward slashes.
Write-Host '== aapt2 compile + link =='
& $aapt2 compile --dir (Join-Path $androidDir 'res') -o (Join-Path $build 'res.zip')
if ($LASTEXITCODE -ne 0) { throw 'aapt2 compile failed' }
& $aapt2 link `
    -o (Join-Path $build 'base.apk') `
    --manifest (Join-Path $androidDir 'AndroidManifest.xml') `
    -I $androidJar `
    --version-code $versionCode `
    --version-name $versionName `
    --auto-add-overlay `
    (Join-Path $build 'res.zip')
if ($LASTEXITCODE -ne 0) { throw 'aapt2 link failed' }

# ---------- 1b. add frontend assets with canonical entry names ----------
Write-Host '== pack web assets =='
$packAssets = Join-Path $androidDir 'packAssets.py'
& $pythonExe $packAssets (Join-Path $build 'base.apk') $assetsWeb 'assets/web/'
if ($LASTEXITCODE -ne 0) { throw 'pack web assets failed' }

# ---------- 2. javac ----------
# --release 8 + android.jar on classpath: JDK 21 javac rejects -bootclasspath;
# d8 later verifies/desugars against --min-api 29. -nowarn keeps stderr clean.
Write-Host '== javac =='
$javaFiles = Get-ChildItem (Join-Path $androidDir 'java') -Recurse -Filter '*.java' | Select-Object -ExpandProperty FullName
$javaList = ($javaFiles -join ' ')
& $javac --release 8 -classpath $androidJar -nowarn -encoding UTF-8 -d $classes $javaList.Split(' ')
if ($LASTEXITCODE -ne 0) { throw 'javac failed' }
if (-not (Get-ChildItem $classes -Recurse -Filter '*.class')) { throw 'javac produced no classes' }

# ---------- 3. d8 ----------
Write-Host '== d8 =='
$classList = (Get-ChildItem $classes -Recurse -Filter '*.class' | Select-Object -ExpandProperty FullName) -join ' '
& $javaExe -cp $d8Jar com.android.tools.r8.D8 --release --min-api 29 --lib $androidJar --output $dex $classList.Split(' ')
if ($LASTEXITCODE -ne 0) { throw 'd8 failed' }

# ---------- 4. assemble: add classes.dex into base.apk ----------
& (Join-Path $javaBin 'jar.exe') uf (Join-Path $build 'base.apk') -C $dex classes.dex
if ($LASTEXITCODE -ne 0) { throw 'jar assembly failed' }

# ---------- 5. zipalign ----------
Write-Host '== zipalign =='
$aligned = Join-Path $build 'aligned.apk'
& $zipalign -f 4 (Join-Path $build 'base.apk') $aligned
if ($LASTEXITCODE -ne 0) { throw 'zipalign failed' }

# ---------- 6. sign (v1 + v2) ----------
Write-Host '== apksigner =='
$keystoreDir = Join-Path $androidDir 'keystore'
New-Item -ItemType Directory -Force -Path $keystoreDir | Out-Null
if ($Mode -eq 'debug') {
    $ks = Join-Path $keystoreDir 'debug.keystore'
    $alias = 'androiddebugkey'
    if ($StorePass -eq '') { $StorePass = 'android' }
    if ($KeyPass -eq '') { $KeyPass = 'android' }
    $out = Join-Path $androidDir "Glintra-Chat-debug-v$versionName.apk"
} else {
    $ks = if ($Keystore -ne '') { $Keystore } else { Join-Path $keystoreDir 'chatdemo.keystore' }
    $alias = 'chatdemo'
    if ($StorePass -eq '') { $StorePass = $env:CHATDEMO_STORE_PASS }
    if ($KeyPass -eq '') { $KeyPass = $env:CHATDEMO_KEY_PASS }
    if ([string]::IsNullOrEmpty($StorePass)) { throw 'release signing needs -StorePass or CHATDEMO_STORE_PASS' }
    $out = Join-Path $androidDir "Glintra-Chat-v$versionName.apk"
}
if ($KeyPass -eq '') { $KeyPass = $StorePass }
if (-not (Test-Path $ks)) {
    Write-Host "== generating keystore: $ks =="
    & $keytool -genkeypair -keystore $ks -alias $alias -keyalg RSA -keysize 2048 `
        -validity 10000 -storepass $StorePass -keypass $KeyPass `
        -dname 'CN=ChatDemo, OU=Personal, O=Personal, C=CN'
    if ($LASTEXITCODE -ne 0) { throw 'keytool failed' }
}
# v2-only: task requires "must contain v2 signature (mandatory on Android 11+)".
# All devices from Android 10 (minSdk 29) to 15 support v2. build-tools 35 apksigner
# writes ONLY the v3 block when v2+v3 are both enabled, so v3 is disabled explicitly
# to guarantee the v2 block exists.
# NOTE: true/false values must be quoted strings, otherwise PowerShell converts them
# to booleans and stringifies as True/False, which Java does not accept.
& $javaExe -jar $apksignerJar sign --ks $ks --ks-key-alias $alias --ks-pass "pass:$StorePass" --key-pass "pass:$KeyPass" --v1-signing-enabled 'false' --v2-signing-enabled 'true' --v3-signing-enabled 'false' --out $out $aligned
if ($LASTEXITCODE -ne 0) { throw 'apksigner failed' }

# 清理历史版本的无版本号产物，避免新旧 APK 混淆
Remove-Item (Join-Path $androidDir 'app-debug.apk'), (Join-Path $androidDir 'app-release.apk') -Force -ErrorAction SilentlyContinue

# ---------- 7. verify ----------
Write-Host '== verify =='
& $javaExe -jar $apksignerJar verify -v $out 2>&1 | Select-String -Pattern 'v1 scheme|v2 scheme|v3 scheme|Verifies' | ForEach-Object { $_.Line.Trim() }
& $javaExe -jar $apksignerJar verify --print-certs $out 2>&1 | Select-Object -First 3 | ForEach-Object { $_.Trim() }
& $aapt2 dump badging $out 2>&1 | Select-String -Pattern 'package:|sdkVersion|targetSdkVersion|uses-permission|launchable-activity|supports-screens|application-label:' | ForEach-Object { $_.Line.Trim() }

$size = [math]::Round((Get-Item $out).Length / 1MB, 2)
Write-Host ''
Write-Host '== done =='
Write-Host "APK: $out ($size MB)"
Write-Host "versionCode=$versionCode versionName=$versionName"
Write-Host "Install: adb install -r `"$out`" (or copy to device and tap)"
