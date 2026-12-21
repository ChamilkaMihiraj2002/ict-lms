
$ErrorActionPreference = "Stop"

# ==========================================
# ICT LMS - PostgreSQL Database Backup
# ==========================================

# Backup configuration
$BackupDirectory = Join-Path $PSScriptRoot "output"
$Timestamp = Get-Date -Format "yyyyMMdd_HHmmss"
$BackupFile = Join-Path $BackupDirectory "ict_lms_$Timestamp.dump"

# Require an approved PostgreSQL service configuration.
if ([string]::IsNullOrWhiteSpace($env:PGSERVICE)) {
    throw "PGSERVICE is not configured. Configure an approved PostgreSQL service before running the backup."
}

# Check PostgreSQL backup utility.
if (-not (Get-Command pg_dump -ErrorAction SilentlyContinue)) {
    throw "pg_dump is not installed or is not available in PATH."
}

# Check PostgreSQL restore utility.
if (-not (Get-Command pg_restore -ErrorAction SilentlyContinue)) {
    throw "pg_restore is not installed or is not available in PATH."
}

# Create backup directory.
New-Item -ItemType Directory -Path $BackupDirectory -Force | Out-Null

Write-Host "=========================================="
Write-Host "ICT LMS Database Backup"
Write-Host "=========================================="
Write-Host "Starting PostgreSQL backup..."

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
    throw "Database backup failed. Exit code: $LASTEXITCODE"
}

# Check that the backup file exists and is not empty.
if (-not (Test-Path -LiteralPath $BackupFile) -or
    (Get-Item -LiteralPath $BackupFile).Length -eq 0) {

    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    throw "Backup file was not created correctly."
}

Write-Host "Backup file created successfully."
Write-Host "Validating PostgreSQL backup archive..."

# Verify that PostgreSQL can read the backup archive.
& pg_restore --list "$BackupFile" | Out-Null

if ($LASTEXITCODE -ne 0) {
    Remove-Item $BackupFile -Force -ErrorAction SilentlyContinue
    throw "PostgreSQL backup archive validation failed."
}

# Display backup information.
$BackupSize = (Get-Item -LiteralPath $BackupFile).Length

Write-Host "=========================================="
Write-Host "BACKUP SUCCESSFUL"
Write-Host "=========================================="
Write-Host "Backup file: $BackupFile"
Write-Host "Backup size: $BackupSize bytes"
Write-Host "Archive validation: PASSED"
Write-Host "=========================================="
