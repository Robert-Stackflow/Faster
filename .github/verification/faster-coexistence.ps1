param(
    [Parameter(Mandatory)][string]$FasterInstaller,
    [Parameter(Mandatory)][string]$RayburstInstaller
)

$ErrorActionPreference = 'Stop'
if ($env:GITHUB_ACTIONS -ne 'true' -or -not $env:RUNNER_TEMP) {
    throw 'This test installs and uninstalls both applications in a disposable GitHub Actions runner.'
}

$registryRoots = @(
    'HKCU:\Software',
    'HKLM:\Software',
    'HKLM:\Software\WOW6432Node'
)

function Find-HostManifest([string]$Identity) {
    foreach ($root in $registryRoots) {
        $key = "$root\Microsoft\Edge\NativeMessagingHosts\$Identity.browser"
        if (Test-Path -LiteralPath $key) {
            return (Get-Item -LiteralPath $key).GetValue('')
        }
    }
    return $null
}

function Invoke-Nsis([string]$Executable, [string[]]$Options) {
    $result = Start-Process -FilePath $Executable -ArgumentList $Options -WindowStyle Hidden -Wait -PassThru
    if ($result.ExitCode -ne 0) {
        throw "$Executable exited with code $($result.ExitCode)."
    }
}

function Get-Installation($Product) {
    $path = Find-HostManifest $Product.Identity
    if (-not $path) { throw "$($Product.Name) has no Edge native messaging registration." }
    $manifest = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    $hostPath = [IO.Path]::GetFullPath($manifest.path, (Split-Path -Path $path -Parent))
    $expectedHost = Join-Path $Product.Directory "$($Product.Name)-browser-launcher.exe"
    if ($manifest.name -ne "$($Product.Identity).browser" -or $hostPath -ne $expectedHost) {
        throw "$($Product.Name) has an incorrect native messaging owner."
    }
    $files = @((Join-Path $Product.Directory "$($Product.Name).exe"), $hostPath, $path)
    return ((Get-FileHash -LiteralPath $files -Algorithm SHA256).Hash -join '/')
}

function Install-TestProduct($Product) {
    Invoke-Nsis $Product.Installer @('/S', "/D=$($Product.Directory)")
    $data = Join-Path $env:APPDATA $Product.Identity
    $null = New-Item -ItemType Directory -Path $data -Force
    Set-Content -LiteralPath (Join-Path $data 'coexistence-fixture.txt') -Value $Product.Name
    return Get-Installation $Product
}

function Assert-Intact($Product, [string]$Expected) {
    if ((Get-Installation $Product) -ne $Expected) {
        throw "Another installer changed $($Product.Name)'s application or native messaging host."
    }
    $sentinel = Join-Path $env:APPDATA "$($Product.Identity)\coexistence-fixture.txt"
    if ((Get-Content -LiteralPath $sentinel) -ne $Product.Name) {
        throw "Another installer changed $($Product.Name)'s data."
    }
}

function Uninstall-TestProduct($Product) {
    Invoke-Nsis (Join-Path $Product.Directory 'uninstall.exe') @('/S')
    $executable = Join-Path $Product.Directory "$($Product.Name).exe"
    if ((Test-Path -LiteralPath $executable) -or (Find-HostManifest $Product.Identity)) {
        throw "$($Product.Name) left its executable or Edge native messaging registration."
    }
}

$faster = @{
    Name = 'faster'
    Identity = 'com.cloudchewie.faster'
    Installer = (Get-Item -LiteralPath $FasterInstaller).FullName
    Directory = Join-Path $env:RUNNER_TEMP 'Faster-coexistence'
}
$rayburst = @{
    Name = 'rayburst'
    Identity = 'dev.aninsomniacy.rayburst'
    Installer = (Get-Item -LiteralPath $RayburstInstaller).FullName
    Directory = Join-Path $env:RUNNER_TEMP 'Rayburst-coexistence'
}
foreach ($product in @($faster, $rayburst)) {
    if ((Test-Path -LiteralPath $product.Directory) -or (Find-HostManifest $product.Identity)) {
        throw "$($product.Name) is already installed in the test environment."
    }
}

$fasterHash = Install-TestProduct $faster
$rayburstHash = Install-TestProduct $rayburst
Assert-Intact $faster $fasterHash
Uninstall-TestProduct $faster
Assert-Intact $rayburst $rayburstHash

$fasterHash = Install-TestProduct $faster
Assert-Intact $rayburst $rayburstHash
Uninstall-TestProduct $rayburst
Assert-Intact $faster $fasterHash

'Both installers preserved the other application, native messaging host and data.'
