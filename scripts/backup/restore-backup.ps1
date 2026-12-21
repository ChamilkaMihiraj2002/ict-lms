param(
    [Parameter(Mandatory = $true)]
    [string]$EncryptedBackup,
    [Parameter(Mandatory = $true)]
    [string]$TargetDatabaseName,
    [Parameter(Mandatory = $true)]
    [string]$ConfirmationText,
    [string]$SevenZip = "C:\Program Files\7-Zip\7z.exe"
)
$ErrorActionPreference = "Stop"

# Safe database recovery workflow. This script is limited to explicitly named test/staging databases.

if ($ConfirmationText -ne "RESTORE INTO TEST DATABASE") {
    throw "Restore cancelled. The exact confirmation text is required."
}

if (-not ($TargetDatabaseName -match "(?i)(test|staging)") -or
    ($TargetDatabaseName -match "(?i)(prod|production|main|primary)")) {
    throw "Refusing an unsafe target name. Use an explicitly named test or staging database."
}

if ([string]::IsNullOrWhiteSpace($env:PGSERVICE)) {
    throw "PGSERVICE is not configured."
}

if (-not (Test-Path -LiteralPath $EncryptedBackup)) {
    throw "Encrypted backup does not exist."
}

if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
    throw "pg_restore is not installed or is not available in PATH."
}

if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
    throw "psql is not installed or is not available in PATH."
}

if (-not (Test-Path -LiteralPath $SevenZip)) {
    throw "7-Zip executable not found."
}

& $SevenZip t $EncryptedBackup
if ($LASTEXITCODE -ne 0) {
    throw "Encrypted archive verification failed."
}

$TempDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("ict-lms-recovery-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TempDirectory -Force | Out-Null

try {
    & $SevenZip x -y "-p" "-o$TempDirectory" $EncryptedBackup
    if ($LASTEXITCODE -ne 0) {
        throw "Encrypted archive extraction failed."
    }

    $DumpFiles = @(Get-ChildItem -LiteralPath $TempDirectory -Filter "*.dump" -File)
    if ($DumpFiles.Count -ne 1) {
        throw "Expected exactly one PostgreSQL dump in the encrypted archive."
    }

    $DumpFile = $DumpFiles[0].FullName

    & pg_restore --list $DumpFile | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL dump archive validation failed."
    }

    $StartedAt = Get-Date
    $TargetConnection = "service=$env:PGSERVICE dbname=$TargetDatabaseName"

    & pg_restore `
        --dbname="$TargetConnection" `
        --clean `
        --if-exists `
        --no-owner `
        --no-acl `
        --exit-on-error `
        $DumpFile

    if ($LASTEXITCODE -ne 0) {
        throw "Database restoration failed."
    }

    $PublicTableCount = (& psql "$TargetConnection" -v ON_ERROR_STOP=1 -tAc "SELECT count(*) FROM information_schema.tables WHERE table_schema='public';").Trim()
    if ($LASTEXITCODE -ne 0) {
        throw "Post-restoration database verification failed."
    }

    $CompletedAt = Get-Date
    $RecoveryMetadata = [ordered]@{
        startedAt = $StartedAt.ToUniversalTime().ToString("o")
        completedAt = $CompletedAt.ToUniversalTime().ToString("o")
        durationSeconds = [Math]::Round(($CompletedAt - $StartedAt).TotalSeconds, 3)
        targetDatabaseName = $TargetDatabaseName
        archive = $EncryptedBackup
        archiveSha256 = (Get-FileHash -LiteralPath $EncryptedBackup -Algorithm SHA256).Hash
        archiveValidation = "PASSED"
        restoreValidation = "PASSED"
        publicTableCount = [int]$PublicTableCount
    }

    $MetadataFile = Join-Path $PSScriptRoot ("recovery-" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".json")
    $RecoveryMetadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $MetadataFile -Encoding UTF8

    Write-Host "Post-restoration public table count: $PublicTableCount"
    Write-Host "Recovery metadata: $MetadataFile"
}
finally {
    Remove-Item -LiteralPath $TempDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
