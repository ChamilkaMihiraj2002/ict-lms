
param(
    [string]$SevenZip = "C:\Program Files\7-Zip\7z.exe",
    [string]$BackupDirectory = (Join-Path $PSScriptRoot "output")
)
$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "backup-security.ps1")

# ==========================================
# ICT LMS - Backup Encryption
# ==========================================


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

    $SourceMetadataPath = "$($BackupFile.FullName).metadata.json"
    if (-not (Test-Path -LiteralPath $SourceMetadataPath -PathType Leaf)) {
        throw "Verified source metadata is missing for $($BackupFile.Name). Create a fresh database backup first."
    }
    $SourceHash = (Get-FileHash -LiteralPath $BackupFile.FullName -Algorithm SHA256).Hash
    try {
        $SourceMetadata = Get-Content -LiteralPath $SourceMetadataPath -Raw | ConvertFrom-Json
        $ValidatedSource = Assert-R4BackupMetadata `
            -Metadata $SourceMetadata `
            -FileSizeBytes $BackupFile.Length `
            -Sha256 $SourceHash
    } catch {
        throw "Verified source metadata is invalid for $($BackupFile.Name)."
    }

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

    & $SevenZip t $EncryptedFile
    if ($LASTEXITCODE -ne 0) {
        Remove-Item -LiteralPath $EncryptedFile -Force -ErrorAction SilentlyContinue
        throw "Encrypted archive integrity verification failed for $($BackupFile.Name)."
    }

    $EncryptedSize = (Get-Item -LiteralPath $EncryptedFile).Length
    $EncryptedHash = (Get-FileHash -LiteralPath $EncryptedFile -Algorithm SHA256).Hash
    $MetadataFile = "$EncryptedFile.metadata.json"
    $Metadata = [ordered]@{
        timestamp = (Get-Date).ToUniversalTime().ToString("o")
        encryptedFile = (Split-Path -Leaf $EncryptedFile)
        sourceFile = $BackupFile.Name
        fileSizeBytes = $EncryptedSize
        sha256 = $EncryptedHash
        sourceFileSizeBytes = $BackupFile.Length
        sourceSha256 = $SourceHash
        sourceBackupTimestamp = $ValidatedSource.SourceBackupTimestamp
        sourceIdentity = $ValidatedSource.SourceIdentity
        encryption = "AES-256"
        headersEncrypted = $true
        archiveValidation = "PASSED"
    }
    $Metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $MetadataFile -Encoding UTF8

    Write-Host "Encrypted archive created successfully:"
    Write-Host $EncryptedFile
    Write-Host "Encrypted archive SHA-256: $EncryptedHash"
}

Write-Host ""
Write-Host "Encryption process completed."
