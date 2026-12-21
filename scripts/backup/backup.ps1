
param(
    [string]$BackupDirectory = (Join-Path $PSScriptRoot "output")
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "backup-security.ps1")

# ==========================================
# ICT LMS - PostgreSQL Database Backup
# ==========================================

# Backup configuration
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupFile = Join-Path $BackupDirectory "ict_lms_$Timestamp.dump"
$MetadataFile = "$BackupFile.metadata.json"
$LogFile = Join-Path $BackupDirectory "ict_lms_$Timestamp.log"

# Require an approved PostgreSQL service configuration.
if ([string]::IsNullOrWhiteSpace($env:PGSERVICE)) {
    throw "PGSERVICE is not configured. Configure an approved PostgreSQL service before running the backup."
}
if ($env:PGSERVICE -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$') {
    throw "PGSERVICE contains unsupported characters."
}

# Check PostgreSQL backup utility.
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw "pg_dump is not installed or is not available in PATH."
}

# Check PostgreSQL restore utility.
if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
    throw "pg_restore is not installed or is not available in PATH."
}

if (-not (Get-Command psql -ErrorAction SilentlyContinue)) {
    throw "psql is not installed or is not available in PATH."
}

$SourceIdentity = Get-R4PostgresIdentity -ServiceName $env:PGSERVICE

# Create backup directory.
New-Item -ItemType Directory -Path $BackupDirectory -Force | Out-Null

function Write-BackupLog {
    param([string]$Message)
    $Line = "$(Get-Date -Format 'o') $Message"
    Add-Content -LiteralPath $LogFile -Value $Line
    Write-Host $Message
}

Write-BackupLog "=========================================="
Write-BackupLog "ICT LMS Database Backup"
Write-BackupLog "Starting PostgreSQL backup..."
Write-BackupLog "Verified source service: $($SourceIdentity.ServiceName)"
Write-BackupLog "Verified source database: $($SourceIdentity.DatabaseName)"
Write-BackupLog "Verified source server: $($SourceIdentity.ServerAddress):$($SourceIdentity.ServerPort)"

# Create a compressed PostgreSQL custom-format backup.
& pg_dump `
    --dbname="service=$env:PGSERVICE" `
    --format=custom `
    --no-owner `
    --no-acl `
    --file="$BackupFile"

# Check backup command result.
if ($LASTEXITCODE -ne 0) {
    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    Write-BackupLog "Database backup failed. Exit code: $LASTEXITCODE"
    throw "Database backup failed. Exit code: $LASTEXITCODE"
}

# Check that the backup file exists and is not empty.
if (-not (Test-Path -LiteralPath $BackupFile) -or
    (Get-Item -LiteralPath $BackupFile).Length -eq 0) {

    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    throw "Backup file was not created correctly."
}

Write-BackupLog "Backup file created successfully."
Write-BackupLog "Validating PostgreSQL backup archive..."

# Verify that PostgreSQL can read the backup archive.
& pg_restore --list "$BackupFile" | Out-Null

if ($LASTEXITCODE -ne 0) {
    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    Write-BackupLog "PostgreSQL backup archive validation failed."
    throw "PostgreSQL backup archive validation failed."
}

$CurrentSourceIdentity = Get-R4PostgresIdentity -ServiceName $env:PGSERVICE
try {
    Assert-R4SamePostgresIdentity -Expected $SourceIdentity -Actual $CurrentSourceIdentity
} catch {
    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    throw "PostgreSQL source identity changed during backup; discarded the dump."
}

# Display backup information.
$BackupSize = (Get-Item -LiteralPath $BackupFile).Length
$BackupHash = (Get-FileHash -LiteralPath $BackupFile -Algorithm SHA256).Hash
$Metadata = [ordered]@{
    timestamp = (Get-Date).ToUniversalTime().ToString("o")
    backupFile = (Split-Path -Leaf $BackupFile)
    fileSizeBytes = $BackupSize
    sha256 = $BackupHash
    format = "PostgreSQL custom format"
    archiveValidation = "PASSED"
    sourceIdentity = (ConvertTo-R4PublicIdentity $SourceIdentity)
}
$Metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $MetadataFile -Encoding UTF8
Write-BackupLog "Backup SHA-256: $BackupHash"
Write-BackupLog "Backup metadata: $MetadataFile"

Write-Host "=========================================="
Write-Host "BACKUP SUCCESSFUL"
Write-Host "=========================================="
Write-Host "Backup file: $BackupFile"
Write-Host "Backup size: $BackupSize bytes"
Write-Host "Archive validation: PASSED"
Write-Host "=========================================="
