
$ErrorActionPreference = "Stop"

# ==========================================
# ICT LMS - Backup Encryption
# ==========================================

$SevenZip = "C:\Program Files\7-Zip\7z.exe"
$BackupDirectory = Join-Path $PSScriptRoot "output"

# Check 7-Zip installation.
if (-not (Test-Path -LiteralPath $SevenZip)) {
    throw "7-Zip executable not found."
}

# Check backup directory.
if (-not (Test-Path -LiteralPath $BackupDirectory)) {
    throw "Backup directory does not exist."
}

# Find PostgreSQL backup files.
$BackupFiles = @(Get-ChildItem -LiteralPath $BackupDirectory -Filter "*.dump" -File)

if ($BackupFiles.Count -eq 0) {
    throw "No PostgreSQL backup files found."
}

Write-Host "=========================================="
Write-Host "ICT LMS Backup Encryption"
Write-Host "=========================================="

foreach ($BackupFile in $BackupFiles) {

    $EncryptedFile = "$($BackupFile.FullName).7z"

    # Avoid overwriting existing encrypted backups.
    if (Test-Path -LiteralPath $EncryptedFile) {
        Write-Host "Skipping existing encrypted archive: $($BackupFile.Name)"
        continue
    }

    Write-Host ""
    Write-Host "Encrypting: $($BackupFile.Name)"
    Write-Host "Enter a strong encryption password when 7-Zip prompts."

    # Create AES-256 encrypted 7z archive.
    # -mhe=on encrypts archive headers.
    # -p without a value requests interactive password input.
    & $SevenZip a -t7z -m0=lzma2 -mhe=on -p $EncryptedFile $BackupFile.FullName

    if ($LASTEXITCODE -ne 0) {
        Remove-Item -LiteralPath $EncryptedFile -Force -ErrorAction SilentlyContinue
        throw "Encryption failed for $($BackupFile.Name)."
    }

    # Verify that the encrypted archive exists and is not empty.
    if (-not (Test-Path -LiteralPath $EncryptedFile) -or
        (Get-Item -LiteralPath $EncryptedFile).Length -eq 0) {

        Remove-Item -LiteralPath $EncryptedFile -Force -ErrorAction SilentlyContinue
        throw "Encrypted archive was not created correctly."
    }

    Write-Host "Encrypted archive created successfully:"
    Write-Host $EncryptedFile
}

Write-Host ""
Write-Host "Encryption process completed."
