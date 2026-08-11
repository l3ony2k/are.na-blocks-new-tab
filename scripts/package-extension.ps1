[CmdletBinding()]
param(
    [Parameter()]
    [ValidatePattern('^\d+\.\d+\.\d+$')]
    [string]$ExpectedVersion
)

$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

function Get-FullPath {
    param([Parameter(Mandatory)][string]$Path)

    return [System.IO.Path]::GetFullPath($Path)
}

function Assert-Condition {
    param(
        [Parameter(Mandatory)][bool]$Condition,
        [Parameter(Mandatory)][string]$Message
    )

    if (!$Condition) {
        throw $Message
    }
}

function Test-ExactArray {
    param(
        [AllowNull()][object]$Actual,
        [Parameter(Mandatory)][object[]]$Expected
    )

    $actualItems = @($Actual)
    if ($actualItems.Count -ne $Expected.Count) {
        return $false
    }
    for ($index = 0; $index -lt $Expected.Count; $index += 1) {
        if ([string]$actualItems[$index] -cne [string]$Expected[$index]) {
            return $false
        }
    }
    return $true
}

function Assert-GeneratedTarget {
    param(
        [Parameter(Mandatory)][string]$Path,
        [Parameter(Mandatory)][string[]]$AllowedTargets,
        [Parameter(Mandatory)][string]$DistRoot
    )

    $resolvedPath = Get-FullPath $Path
    $resolvedDistRoot = Get-FullPath $DistRoot
    $distPrefix = $resolvedDistRoot.TrimEnd([System.IO.Path]::DirectorySeparatorChar, [System.IO.Path]::AltDirectorySeparatorChar) + [System.IO.Path]::DirectorySeparatorChar
    $insideDist = $resolvedPath.StartsWith($distPrefix, [System.StringComparison]::OrdinalIgnoreCase)
    $isAllowed = $AllowedTargets | Where-Object {
        $resolvedPath.Equals((Get-FullPath $_), [System.StringComparison]::OrdinalIgnoreCase)
    }

    Assert-Condition $insideDist "Refusing to modify a target outside dist: $resolvedPath"
    Assert-Condition ([bool]$isAllowed) "Refusing to modify an undeclared generated target: $resolvedPath"
}

function Copy-DirectoryContents {
    param(
        [Parameter(Mandatory)][string]$Source,
        [Parameter(Mandatory)][string]$Destination
    )

    Get-ChildItem -LiteralPath $Source -Force | ForEach-Object {
        Copy-Item -LiteralPath $_.FullName -Destination $Destination -Recurse -Force
    }
}

function Assert-BrowserContracts {
    param(
        [Parameter(Mandatory)][hashtable]$ChromeManifest,
        [Parameter(Mandatory)][hashtable]$FirefoxManifest,
        [Parameter(Mandatory)][string]$Version
    )

    Assert-Condition ($ChromeManifest.version -ceq $Version) "Chrome manifest version does not match $Version."
    Assert-Condition ($ChromeManifest.background.service_worker -ceq "scripts/background.js") "Chrome must use the background service worker."
    Assert-Condition ($ChromeManifest.background.type -ceq "module") "Chrome background must remain a module."
    Assert-Condition (@($ChromeManifest.permissions) -ccontains "favicon") "Chrome must retain the favicon permission."

    Assert-Condition ($FirefoxManifest.version -ceq $Version) "Firefox manifest version does not match $Version."
    Assert-Condition (!(@($FirefoxManifest.permissions) -ccontains "favicon")) "Firefox must not include the favicon permission."
    Assert-Condition (!$FirefoxManifest.background.ContainsKey("service_worker")) "Firefox must not include a background service worker."
    Assert-Condition (Test-ExactArray $FirefoxManifest.background.scripts @("scripts/background.js")) "Firefox must use scripts/background.js as its background script."
    Assert-Condition ($FirefoxManifest.background.type -ceq "module") "Firefox background must remain a module."
    Assert-Condition ($FirefoxManifest.browser_specific_settings.gecko.id -ceq "abnt@lok.computer") "Firefox extension ID does not match the release contract."
    Assert-Condition ($FirefoxManifest.browser_specific_settings.gecko.strict_min_version -ceq "140.0") "Firefox minimum version must be 140.0."
    Assert-Condition (Test-ExactArray $FirefoxManifest.browser_specific_settings.gecko.data_collection_permissions.required @("none")) "Firefox required data permission must be none."
    Assert-Condition (Test-ExactArray $FirefoxManifest.browser_specific_settings.gecko.data_collection_permissions.optional @("authenticationInfo")) "Firefox optional data permission must be authenticationInfo."
}

function New-RootCorrectArchive {
    param(
        [Parameter(Mandatory)][string]$SourceDirectory,
        [Parameter(Mandatory)][string]$DestinationPath,
        [Parameter(Mandatory)][string]$Version
    )

    $sourceItems = @(Get-ChildItem -LiteralPath $SourceDirectory -Force)
    Assert-Condition ($sourceItems.Count -gt 0) "Cannot archive an empty browser build: $SourceDirectory"
    Compress-Archive -Path $sourceItems.FullName -DestinationPath $DestinationPath -CompressionLevel Optimal

    $archive = [System.IO.Compression.ZipFile]::OpenRead($DestinationPath)
    try {
        $entryNames = @($archive.Entries | ForEach-Object { $_.FullName.Replace("\", "/") })
        Assert-Condition ($entryNames -ccontains "manifest.json") "Archive does not contain manifest.json at its root: $DestinationPath"
        $repositoryEntry = $entryNames | Where-Object {
            $_ -match '^(extension|docs|packaging|\.github|image|website|\.git)(/|$)' -or
            $_ -match '^(AGENTS\.md|README\.md|scripts/package-extension\.ps1)$'
        } | Select-Object -First 1
        Assert-Condition (!$repositoryEntry) "Archive contains repository-only content: $repositoryEntry"

        $manifestEntry = $archive.GetEntry("manifest.json")
        $reader = [System.IO.StreamReader]::new($manifestEntry.Open())
        try {
            $archiveManifest = $reader.ReadToEnd() | ConvertFrom-Json
        } finally {
            $reader.Dispose()
        }
        Assert-Condition ($archiveManifest.version -ceq $Version) "Archive manifest version does not match ${Version}: $DestinationPath"
    } finally {
        $archive.Dispose()
    }
}

$repoRoot = Get-FullPath (Join-Path $PSScriptRoot "..")
$extensionRoot = Join-Path $repoRoot "extension"
$manifestPath = Join-Path $extensionRoot "manifest.json"
$overridePath = Join-Path $repoRoot "packaging/firefox-manifest-overrides.json"
$distRoot = Join-Path $repoRoot "dist"
$chromeOutput = Join-Path $distRoot "chrome"
$firefoxOutput = Join-Path $distRoot "firefox"

Get-Command node -ErrorAction Stop | Out-Null
Get-ChildItem -LiteralPath (Join-Path $extensionRoot "scripts") -Filter "*.js" -File | Sort-Object FullName | ForEach-Object {
    & node --check $_.FullName
    if ($LASTEXITCODE -ne 0) {
        throw "JavaScript syntax validation failed: $($_.FullName)"
    }
}

$chromeManifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json -AsHashtable
$version = [string]$chromeManifest.version
Assert-Condition ($version -match '^\d+\.\d+\.\d+$') "Extension manifest version must use major.minor.patch format."
if ($ExpectedVersion) {
    Assert-Condition ($version -ceq $ExpectedVersion) "Extension manifest version $version does not match expected version $ExpectedVersion."
}

$chromeArchive = Join-Path $distRoot "abnt-chrome-v$version.zip"
$firefoxArchive = Join-Path $distRoot "abnt-firefox-v$version.zip"
$allowedTargets = @($chromeOutput, $firefoxOutput, $chromeArchive, $firefoxArchive)
New-Item -ItemType Directory -Path $distRoot -Force | Out-Null

foreach ($target in $allowedTargets) {
    Assert-GeneratedTarget -Path $target -AllowedTargets $allowedTargets -DistRoot $distRoot
    if (Test-Path -LiteralPath $target) {
        Remove-Item -LiteralPath $target -Recurse -Force
    }
}

New-Item -ItemType Directory -Path $chromeOutput, $firefoxOutput -Force | Out-Null
Copy-DirectoryContents -Source $extensionRoot -Destination $chromeOutput
Copy-DirectoryContents -Source $extensionRoot -Destination $firefoxOutput

$firefoxManifest = Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json -AsHashtable
$overrides = Get-Content -LiteralPath $overridePath -Raw | ConvertFrom-Json -AsHashtable
$knownOverrideOperations = @("remove", "replace", "add")
$unknownOperation = @($overrides.Keys) | Where-Object { $_ -notin $knownOverrideOperations } | Select-Object -First 1
Assert-Condition (!$unknownOperation) "Unknown Firefox manifest override operation: $unknownOperation"

foreach ($permission in @($overrides.remove.permissions)) {
    $firefoxManifest.permissions = @($firefoxManifest.permissions | Where-Object { $_ -cne $permission })
}
foreach ($key in $overrides.replace.Keys) {
    Assert-Condition ($firefoxManifest.ContainsKey($key)) "Cannot replace missing Firefox manifest key: $key"
    $firefoxManifest[$key] = $overrides.replace[$key]
}
foreach ($key in $overrides.add.Keys) {
    Assert-Condition (!$firefoxManifest.ContainsKey($key)) "Cannot add existing Firefox manifest key: $key"
    $firefoxManifest[$key] = $overrides.add[$key]
}

Assert-BrowserContracts -ChromeManifest $chromeManifest -FirefoxManifest $firefoxManifest -Version $version
$generatedFirefoxManifestPath = Join-Path $firefoxOutput "manifest.json"
$firefoxManifest | ConvertTo-Json -Depth 100 | Set-Content -LiteralPath $generatedFirefoxManifestPath -Encoding utf8
$generatedFirefoxManifest = Get-Content -LiteralPath $generatedFirefoxManifestPath -Raw | ConvertFrom-Json -AsHashtable
Assert-BrowserContracts -ChromeManifest $chromeManifest -FirefoxManifest $generatedFirefoxManifest -Version $version

New-RootCorrectArchive -SourceDirectory $chromeOutput -DestinationPath $chromeArchive -Version $version
New-RootCorrectArchive -SourceDirectory $firefoxOutput -DestinationPath $firefoxArchive -Version $version

Write-Host "Packaged Chrome: $chromeArchive"
Write-Host "Packaged Firefox: $firefoxArchive"
