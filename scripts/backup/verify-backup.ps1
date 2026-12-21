
param(
    [string]$SevenZip = "C:\Program Files\7-Zip\7z.exe",
    [string]$BackupDirectory = (Join-Path $PSScriptRoot "output")
)
$ErrorActionPreference = "Stop"

# ==========================================
# ICT LMS - Encrypted Backup Verification
# ==========================================


# Check 7-Zip installation.
if (-not (Test-Path -LiteralPath $SevenZip)) {
    throw "7-Zip executable not found."
}

# Check backup directory.
if (-not (Test-Path -LiteralPath $BackupDirectory)) {
    throw "Backup directory does not exist."
}

# Find encrypted PostgreSQL backups.
$EncryptedFiles = @(
    Get-ChildItem -LiteralPath $BackupDirectory -Filter "*.dump.7z" -File
)

if ($EncryptedFiles.Count -eq 0) {
    throw "No encrypted backup files found."
}

Write-Host "=========================================="
Write-Host "ICT LMS Encrypted Backup Verification"
Write-Host "=========================================="

$VerifiedCount = 0

foreach ($File in $EncryptedFiles) {

    Write-Host ""
    Write-Host "Checking archive: $($File.Name)"
    Write-Host "Enter the encryption password when 7-Zip prompts."

    # Test the encrypted archive.
    & $SevenZip t $File.FullName

    if ($LASTEXITCODE -ne 0) {
        throw "Archive verification failed: $($File.Name)"
    }

    # Confirm the encrypted archive is not empty.
    if ($File.Length -eq 0) {
        throw "Encrypted archive is empty: $($File.Name)"
    }

    Write-Host "Verification PASSED: $($File.Name)"
    $VerificationFile = "$($File.FullName).verification.json"
    $Verification = [ordered]@{
        timestamp = (Get-Date).ToUniversalTime().ToString("o")
        encryptedFile = $File.FullName
        fileSizeBytes = $File.Length
        sha256 = (Get-FileHash -LiteralPath $File.FullName -Algorithm SHA256).Hash
        archiveValidation = "PASSED"
    }
    $Verification | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $VerificationFile -Encoding UTF8

    $VerifiedCount++
}

Write-Host ""
Write-Host "=========================================="
Write-Host "BACKUP VERIFICATION COMPLETED"
Write-Host "=========================================="
Write-Host "Total verified archives: $VerifiedCount"
Write-Host "Result: PASSED"
Write-Host "=========================================="
