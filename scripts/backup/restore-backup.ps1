param(
    [Parameter(Mandatory = $true)]
    [string]$EncryptedBackup,
    [Parameter(Mandatory = $true)]
    [string]$TargetDatabaseName,
    [string]$SevenZip = "C:\Program Files\7-Zip\7z.exe"
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "backup-security.ps1")

if ([string]::IsNullOrWhiteSpace($env:PGSERVICE) -or
    [string]::IsNullOrWhiteSpace($env:PGSERVICEFILE)) {
    throw "Set PGSERVICE and PGSERVICEFILE to an approved test/staging service."
}

$Overrides = @{
    PGHOST = $env:PGHOST
    PGHOSTADDR = $env:PGHOSTADDR
    PGPORT = $env:PGPORT
    PGDATABASE = $env:PGDATABASE
    PGSSLMODE = $env:PGSSLMODE
    PGSSLROOTCERT = $env:PGSSLROOTCERT
    PGSSLCERT = $env:PGSSLCERT
    PGSSLKEY = $env:PGSSLKEY
}

$Target = Resolve-R4RestoreTarget `
    -ServiceName $env:PGSERVICE `
    -AllowedServiceName $env:R4_RESTORE_ALLOWED_SERVICE `
    -ServiceFile $env:PGSERVICEFILE `
    -AllowedHost $env:R4_RESTORE_ALLOWED_HOST `
    -AllowedServerAddress $env:R4_RESTORE_ALLOWED_SERVER_ADDRESS `
    -AllowedServerPort $env:R4_RESTORE_ALLOWED_SERVER_PORT `
    -TargetDatabaseName $TargetDatabaseName `
    -AllowedDatabaseName $env:R4_RESTORE_ALLOWED_DATABASE `
    -EnvironmentOverrides $Overrides

if (-not (Test-Path -LiteralPath $EncryptedBackup -PathType Leaf)) {
    throw "Encrypted backup does not exist."
}
if (-not (Test-Path -LiteralPath $SevenZip -PathType Leaf)) {
    throw "7-Zip executable not found."
}
foreach ($tool in @("pg_restore", "psql")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "$tool is not installed or is not available in PATH."
    }
}

$EncryptionMetadataPath = "$EncryptedBackup.metadata.json"
if (-not (Test-Path -LiteralPath $EncryptionMetadataPath -PathType Leaf)) {
    throw "Encrypted backup metadata is missing."
}
try {
    $EncryptionMetadata = Get-Content -LiteralPath $EncryptionMetadataPath -Raw | ConvertFrom-Json
    $ArchiveItem = Get-Item -LiteralPath $EncryptedBackup
    $ArchiveHash = (Get-FileHash -LiteralPath $EncryptedBackup -Algorithm SHA256).Hash
    $ValidatedMetadata = Assert-R4EncryptedMetadata `
        -Metadata $EncryptionMetadata `
        -FileSizeBytes $ArchiveItem.Length `
        -Sha256 $ArchiveHash
    $SourceIdentity = $ValidatedMetadata.SourceIdentity
} catch {
    throw "Encrypted backup metadata is invalid."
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
    $DumpFile = $DumpFiles[0]
    $DumpHash = (Get-FileHash -LiteralPath $DumpFile.FullName -Algorithm SHA256).Hash
    if ($DumpFile.Length -ne $ValidatedMetadata.SourceFileSizeBytes -or
        $DumpHash -cne $ValidatedMetadata.SourceSha256) {
        throw "Extracted database dump does not match its source metadata."
    }

    & pg_restore --list $DumpFile.FullName 2>$null | Out-Null
    if ($LASTEXITCODE -ne 0) {
        throw "PostgreSQL dump archive validation failed."
    }

    $Connection = "service=$($Target.ServiceName) dbname=$($Target.DatabaseName)"
    $ActualIdentity = Get-R4PostgresIdentity `
        -ServiceName $Target.ServiceName `
        -DatabaseName $Target.DatabaseName
    Assert-R4VerifiedTarget -Expected $Target -Actual $ActualIdentity

    Write-Host "Verified restore target:"
    Write-Host "Service: $($Target.ServiceName)"
    Write-Host "Configured host: $($Target.ConfiguredHost)"
    Write-Host "Server address: $($ActualIdentity.ServerAddress):$($ActualIdentity.ServerPort)"
    Write-Host "Database: $($ActualIdentity.DatabaseName)"
    $Confirmation = Read-Host "Type 'RESTORE $($ActualIdentity.DatabaseName) ON $($ActualIdentity.ServerAddress)' to continue"
    Assert-R4RestoreConfirmation -Confirmation $Confirmation -Identity $ActualIdentity

    $ExpectedSchema = Get-R4ExpectedSchema `
        -SchemaFile (Join-Path $PSScriptRoot "..\..\prisma\schema.prisma") `
        -MigrationsDirectory (Join-Path $PSScriptRoot "..\..\prisma\migrations")
    $StartedAt = Get-Date
    & pg_restore `
        --dbname="$Connection" `
        --clean `
        --if-exists `
        --no-owner `
        --no-acl `
        --exit-on-error `
        $DumpFile.FullName

    if ($LASTEXITCODE -ne 0) {
        throw "Database restoration failed."
    }

    $RestoredIdentity = Get-R4PostgresIdentity `
        -ServiceName $Target.ServiceName `
        -DatabaseName $Target.DatabaseName
    Assert-R4VerifiedTarget -Expected $Target -Actual $RestoredIdentity

    $SchemaOutput = & psql -X -A -t -F '|' -v ON_ERROR_STOP=1 `
        --dbname $Connection `
        -c (Get-R4SchemaVerificationQuery) 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Post-restoration schema and migration verification query failed."
    }
    $SchemaCheck = Test-R4RestoredSchema `
        -VerificationRows @($SchemaOutput) `
        -ExpectedTables $ExpectedSchema.Tables `
        -ExpectedMigrations $ExpectedSchema.Migrations
    if (-not $SchemaCheck.Valid) {
        throw "Restored database is missing expected tables or successful migrations, or contains failed migrations."
    }

    $CompletedAt = Get-Date
    $RestoredIdentity | Add-Member -NotePropertyName ConfiguredHost -NotePropertyValue $Target.ConfiguredHost
    $RecoveryMetadata = [ordered]@{
        startedAt = $StartedAt.ToUniversalTime().ToString("o")
        completedAt = $CompletedAt.ToUniversalTime().ToString("o")
        durationSeconds = [Math]::Round(($CompletedAt - $StartedAt).TotalSeconds, 3)
        archiveFile = (Split-Path -Leaf $EncryptedBackup)
        archiveSha256 = $ArchiveHash
        sourceBackupTimestamp = $ValidatedMetadata.SourceBackupTimestamp
        sourceSha256 = $ValidatedMetadata.SourceSha256
        sourceIdentity = $SourceIdentity
        targetIdentity = ConvertTo-R4PublicIdentity $RestoredIdentity
        archiveValidation = "PASSED"
        restoreValidation = "PASSED"
        schemaValidation = "PASSED"
        publicTableCount = $SchemaCheck.PublicTableCount
        verifiedMigrationCount = $ExpectedSchema.Migrations.Count
    }
    $MetadataFile = Join-Path $PSScriptRoot ("recovery-" + (Get-Date -Format "yyyyMMdd_HHmmss") + ".json")
    $RecoveryMetadata | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath $MetadataFile -Encoding UTF8

    Write-Host "Post-restoration schema and migration checks passed."
    Write-Host "Recovery metadata: $MetadataFile"
}
finally {
    Remove-Item -LiteralPath $TempDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
