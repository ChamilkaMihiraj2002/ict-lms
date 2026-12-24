BeforeAll {
    $script:RepositoryRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
    $script:BackupScripts = Join-Path $script:RepositoryRoot "scripts\backup"
    $script:GuardrailTests = Join-Path $PSScriptRoot "backup-security.tests.ps1"
    . (Join-Path $script:BackupScripts "backup-security.ps1")
    $script:TestRoot = Join-Path ([System.IO.Path]::GetTempPath()) ("ict-lms-pester-" + [guid]::NewGuid().ToString("N"))
    New-Item -ItemType Directory -Path $script:TestRoot -Force | Out-Null
    $script:SevenZipShim = Join-Path $script:TestRoot "7z-mock.ps1"
    @'
$operation = $args[0]
$global:LASTEXITCODE = 0
if ($env:R4_TEST_7ZIP_FAIL_OPERATION -eq $operation) {
    $global:LASTEXITCODE = 1
    return
}
if ($operation -eq "a") {
    $archive = $args | Where-Object { $_ -like "*.dump.7z" } | Select-Object -First 1
    [System.IO.File]::WriteAllText($archive, "mock encrypted archive")
} elseif ($operation -eq "x") {
    $output = $args | Where-Object { $_ -like "-o*" } | Select-Object -First 1
    $directory = $output.Substring(2)
    New-Item -ItemType Directory -Path $directory -Force | Out-Null
    Copy-Item -LiteralPath $env:R4_TEST_DUMP_PATH -Destination (Join-Path $directory "restored.dump")
}
'@ | Set-Content -LiteralPath $script:SevenZipShim -Encoding UTF8

    $script:IdentityJson = ConvertTo-Json -InputObject @("ict_lms_recovery_test", "192.0.2.10", 5432) -Compress
$script:GlobalVariableNames = @(
    "R4MockIdentityJson",
    "R4MockSchemaRows",
    "R4MockConfirmation",
    "R4MockPgDumpFailure",
    "R4MockPgRestoreFailure",
    "LASTEXITCODE"
)
$script:OriginalGlobalVariables = @{}
foreach ($name in $script:GlobalVariableNames) {
    $variable = Get-Variable -Name $name -Scope Global -ErrorAction SilentlyContinue
    $script:OriginalGlobalVariables[$name] = if ($null -eq $variable) {
        [pscustomobject]@{ Exists = $false; Value = $null }
    } else {
        [pscustomobject]@{ Exists = $true; Value = $variable.Value }
    }
}
    $global:R4MockIdentityJson = $script:IdentityJson
    $global:R4MockSchemaRows = @()
    $global:R4MockConfirmation = "RESTORE ict_lms_recovery_test ON 192.0.2.10"
    $global:R4MockPgDumpFailure = $false
    $global:R4MockPgRestoreFailure = $false
    $script:EnvironmentNames = @(
        "R4_TEST_DUMP_PATH",
        "R4_TEST_7ZIP_FAIL_OPERATION",
        "PGSERVICE",
        "PGSERVICEFILE",
        "R4_RESTORE_ALLOWED_SERVICE",
        "R4_RESTORE_ALLOWED_HOST",
        "R4_RESTORE_ALLOWED_SERVER_ADDRESS",
        "R4_RESTORE_ALLOWED_SERVER_PORT",
        "R4_RESTORE_ALLOWED_DATABASE"
    )
    $script:OriginalEnvironment = @{}
    foreach ($name in $script:EnvironmentNames) {
        $script:OriginalEnvironment[$name] = [System.Environment]::GetEnvironmentVariable($name, "Process")
    }

    function pg_dump {
        $global:LASTEXITCODE = 0
        if ($global:R4MockPgDumpFailure) {
            $global:LASTEXITCODE = 1
            return
        }
        $fileArgument = $args | Where-Object { $_ -like "--file=*" } | Select-Object -First 1
        $path = $fileArgument.Substring("--file=".Length)
        [System.IO.File]::WriteAllText($path, "mock PostgreSQL dump")
    }

    function pg_restore {
        $global:LASTEXITCODE = if ($global:R4MockPgRestoreFailure) { 1 } else { 0 }
    }

    function psql {
        $global:LASTEXITCODE = 0
        $queryIndex = [Array]::IndexOf([object[]]$args, "-c")
        $query = if ($queryIndex -ge 0 -and $queryIndex + 1 -lt $args.Count) { [string]$args[$queryIndex + 1] } else { "" }
        if ($query -like "*json_build_array*") {
            return $global:R4MockIdentityJson
        }
        return $global:R4MockSchemaRows
    }

    function Read-Host {
        param([string]$Prompt)
        return $global:R4MockConfirmation
    }

    function New-R4BackupFixture {
        param([Parameter(Mandatory = $true)][string]$Directory)

        New-Item -ItemType Directory -Path $Directory -Force | Out-Null
        $dumpPath = Join-Path $Directory "ict_lms_recovery_test.dump"
        [System.IO.File]::WriteAllText($dumpPath, "mock PostgreSQL dump")
        $dump = Get-Item -LiteralPath $dumpPath
        $dumpHash = (Get-FileHash -LiteralPath $dumpPath -Algorithm SHA256).Hash
        $identity = [ordered]@{
            serviceName = "ict_lms_recovery_test"
            databaseName = "ict_lms_recovery_test"
            serverAddress = "192.0.2.10"
            serverPort = 5432
        }
        $backupMetadata = [ordered]@{
            timestamp = "2026-12-21T10:00:00.0000000Z"
            backupFile = $dump.Name
            fileSizeBytes = $dump.Length
            sha256 = $dumpHash
            format = "PostgreSQL custom format"
            archiveValidation = "PASSED"
            sourceIdentity = $identity
        }
        $backupMetadataPath = "$dumpPath.metadata.json"
        $backupMetadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $backupMetadataPath -Encoding UTF8
        return [pscustomobject]@{
            DumpPath = $dumpPath
            DumpSize = $dump.Length
            DumpHash = $dumpHash
            SourceIdentity = $identity
            BackupMetadataPath = $backupMetadataPath
        }
    }

    function New-R4EncryptedFixture {
        param([Parameter(Mandatory = $true)][string]$Directory)

        $source = New-R4BackupFixture -Directory $Directory
        $archivePath = "$($source.DumpPath).7z"
        [System.IO.File]::WriteAllText($archivePath, "mock encrypted archive")
        $archive = Get-Item -LiteralPath $archivePath
        $archiveHash = (Get-FileHash -LiteralPath $archivePath -Algorithm SHA256).Hash
        $metadata = [ordered]@{
            timestamp = "2026-12-21T10:05:00.0000000Z"
            encryptedFile = $archive.Name
            sourceFile = (Split-Path -Leaf $source.DumpPath)
            fileSizeBytes = $archive.Length
            sha256 = $archiveHash
            sourceFileSizeBytes = $source.DumpSize
            sourceSha256 = $source.DumpHash
            sourceBackupTimestamp = "2026-12-21T10:00:00.0000000Z"
            sourceIdentity = $source.SourceIdentity
            encryption = "AES-256"
            headersEncrypted = $true
            archiveValidation = "PASSED"
        }
        $metadataPath = "$archivePath.metadata.json"
        $metadata | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $metadataPath -Encoding UTF8
        return [pscustomobject]@{
            DumpPath = $source.DumpPath
            ArchivePath = $archivePath
            ArchiveMetadataPath = $metadataPath
            ArchiveHash = $archiveHash
            ArchiveSize = $archive.Length
            Source = $source
        }
    }
}

AfterAll {
    Remove-Item -LiteralPath $script:TestRoot -Recurse -Force -ErrorAction SilentlyContinue
    foreach ($name in $script:EnvironmentNames) {
        [System.Environment]::SetEnvironmentVariable($name, $script:OriginalEnvironment[$name], "Process")
    }
    foreach ($name in $script:GlobalVariableNames) {
        $original = $script:OriginalGlobalVariables[$name]
        if ($original.Exists) {
            Set-Variable -Name $name -Value $original.Value -Scope Global
        } else {
            Remove-Variable -Name $name -Scope Global -ErrorAction SilentlyContinue
        }
    }
}

Describe "R4 backup script coverage" {
    It "executes the existing 23 backup-security guardrails" {
        $result = & $script:GuardrailTests 2>&1 | Out-String
        $result | Should -Match "RESULT 23 passed, 0 failed"
    }

    It "creates a verified backup and source metadata with mocked PostgreSQL tools" {
        $directory = Join-Path $script:TestRoot "backup-success"
        $env:PGSERVICE = "ict_lms_recovery_test"
        $global:R4MockPgDumpFailure = $false
        $global:R4MockPgRestoreFailure = $false

        & (Join-Path $script:BackupScripts "backup.ps1") -BackupDirectory $directory | Out-Null

        $metadata = Get-Content -LiteralPath (Get-ChildItem -LiteralPath $directory -Filter "*.metadata.json" | Select-Object -First 1).FullName -Raw | ConvertFrom-Json
        $metadata.archiveValidation | Should -Be "PASSED"
        $metadata.sourceIdentity.databaseName | Should -Be "ict_lms_recovery_test"
        $metadata.sha256 | Should -Match "^[A-Fa-f0-9]{64}$"
    }

    It "fails the backup and removes a partial dump when pg_dump fails" {
        $directory = Join-Path $script:TestRoot "backup-failure"
        $env:PGSERVICE = "ict_lms_recovery_test"
        $global:R4MockPgDumpFailure = $true

        { & (Join-Path $script:BackupScripts "backup.ps1") -BackupDirectory $directory } | Should -Throw "Database backup failed*"
        @(Get-ChildItem -LiteralPath $directory -Filter "*.dump" -ErrorAction SilentlyContinue).Count | Should -Be 0
        $global:R4MockPgDumpFailure = $false
    }

    It "encrypts a verified dump and records linked AES-256 metadata" {
        $directory = Join-Path $script:TestRoot "encrypt-success"
        $source = New-R4BackupFixture -Directory $directory
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""

        & (Join-Path $script:BackupScripts "encrypt-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory | Out-Null

        $metadata = Get-Content -LiteralPath "$($source.DumpPath).7z.metadata.json" -Raw | ConvertFrom-Json
        $metadata.encryption | Should -Be "AES-256"
        $metadata.headersEncrypted | Should -BeTrue
        $metadata.sourceSha256 | Should -Be $source.DumpHash
    }

    It "rejects encryption when the source backup metadata is missing" {
        $directory = Join-Path $script:TestRoot "encrypt-missing-metadata"
        New-Item -ItemType Directory -Path $directory -Force | Out-Null
        [System.IO.File]::WriteAllText((Join-Path $directory "backup.dump"), "mock dump")

        { & (Join-Path $script:BackupScripts "encrypt-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory } | Should -Throw "Verified source metadata is missing*"
    }

    It "fails encryption and removes a partial archive when 7-Zip fails" {
        $directory = Join-Path $script:TestRoot "encrypt-failure"
        $source = New-R4BackupFixture -Directory $directory
        $env:R4_TEST_7ZIP_FAIL_OPERATION = "a"

        { & (Join-Path $script:BackupScripts "encrypt-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory } | Should -Throw "Encryption failed*"
        Test-Path -LiteralPath "$($source.DumpPath).7z" | Should -BeFalse
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""
    }

    It "verifies an encrypted archive and writes non-secret verification metadata" {
        $directory = Join-Path $script:TestRoot "verify-success"
        $fixture = New-R4EncryptedFixture -Directory $directory
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""

        & (Join-Path $script:BackupScripts "verify-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory | Out-Null

        $verification = Get-Content -LiteralPath "$($fixture.ArchivePath).verification.json" -Raw | ConvertFrom-Json
        $verification.archiveValidation | Should -Be "PASSED"
        $verification.sourceIdentity.databaseName | Should -Be "ict_lms_recovery_test"
        $verification | Get-Member -Name password | Should -BeNullOrEmpty
    }

    It "fails verification when the encrypted archive hash differs from metadata" {
        $directory = Join-Path $script:TestRoot "verify-bad-hash"
        $fixture = New-R4EncryptedFixture -Directory $directory
        [System.IO.File]::AppendAllText($fixture.ArchivePath, "tampered")

        { & (Join-Path $script:BackupScripts "verify-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory } | Should -Throw "Encryption metadata is invalid*"
    }

    It "fails verification when 7-Zip reports an invalid encrypted archive" {
        $directory = Join-Path $script:TestRoot "verify-failure"
        New-R4EncryptedFixture -Directory $directory | Out-Null
        $env:R4_TEST_7ZIP_FAIL_OPERATION = "t"

        { & (Join-Path $script:BackupScripts "verify-backup.ps1") -SevenZip $script:SevenZipShim -BackupDirectory $directory } | Should -Throw "Archive verification failed*"
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""
    }

    It "restores only to the mocked allowlisted staging identity and records recovery metadata" {
        $directory = Join-Path $script:TestRoot "restore-success"
        $fixture = New-R4EncryptedFixture -Directory $directory
        $serviceFile = Join-Path $directory "pg_service.conf"
        @"
[ict_lms_recovery_test]
host=staging-db.example.test
port=5432
sslmode=verify-full
"@ | Set-Content -LiteralPath $serviceFile -Encoding ASCII
        $schema = Get-R4ExpectedSchema `
            -SchemaFile (Join-Path $script:RepositoryRoot "prisma\schema.prisma") `
            -MigrationsDirectory (Join-Path $script:RepositoryRoot "prisma\migrations")
        $global:R4MockSchemaRows = @(
            @($schema.Tables | ForEach-Object { "TABLE|$_" })
            @($schema.Migrations | ForEach-Object { "MIGRATION|$_" })
        )
        $env:PGSERVICE = "ict_lms_recovery_test"
        $env:PGSERVICEFILE = $serviceFile
        $env:R4_RESTORE_ALLOWED_SERVICE = "ict_lms_recovery_test"
        $env:R4_RESTORE_ALLOWED_HOST = "staging-db.example.test"
        $env:R4_RESTORE_ALLOWED_SERVER_ADDRESS = "192.0.2.10"
        $env:R4_RESTORE_ALLOWED_SERVER_PORT = "5432"
        $env:R4_RESTORE_ALLOWED_DATABASE = "ict_lms_recovery_test"
        $env:R4_TEST_DUMP_PATH = $fixture.DumpPath
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""
        $global:R4MockConfirmation = "RESTORE ict_lms_recovery_test ON 192.0.2.10"
        $global:R4MockPgRestoreFailure = $false
        $existing = @(Get-ChildItem -LiteralPath $script:BackupScripts -Filter "recovery-*.json" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName)

        try {
            & (Join-Path $script:BackupScripts "restore-backup.ps1") `
                -EncryptedBackup $fixture.ArchivePath `
                -TargetDatabaseName "ict_lms_recovery_test" `
                -SevenZip $script:SevenZipShim | Out-Null

            $recovery = Get-ChildItem -LiteralPath $script:BackupScripts -Filter "recovery-*.json" |
                Where-Object { $_.FullName -notin $existing } |
                Select-Object -First 1
            $recovery | Should -Not -BeNullOrEmpty
            $metadata = Get-Content -LiteralPath $recovery.FullName -Raw | ConvertFrom-Json
            $metadata.restoreValidation | Should -Be "PASSED"
            $metadata.schemaValidation | Should -Be "PASSED"
            $metadata.targetIdentity.serverAddress | Should -Be "192.0.2.10"
        } finally {
            Get-ChildItem -LiteralPath $script:BackupScripts -Filter "recovery-*.json" -ErrorAction SilentlyContinue |
                Where-Object { $_.FullName -notin $existing } |
                Remove-Item -Force -ErrorAction SilentlyContinue
        }
    }

    It "cancels restoration when the identity-bound confirmation is incorrect" {
        $directory = Join-Path $script:TestRoot "restore-cancelled"
        $fixture = New-R4EncryptedFixture -Directory $directory
        $serviceFile = Join-Path $directory "pg_service.conf"
        @"
[ict_lms_recovery_test]
host=staging-db.example.test
port=5432
sslmode=verify-full
"@ | Set-Content -LiteralPath $serviceFile -Encoding ASCII
        $env:PGSERVICE = "ict_lms_recovery_test"
        $env:PGSERVICEFILE = $serviceFile
        $env:R4_RESTORE_ALLOWED_SERVICE = "ict_lms_recovery_test"
        $env:R4_RESTORE_ALLOWED_HOST = "staging-db.example.test"
        $env:R4_RESTORE_ALLOWED_SERVER_ADDRESS = "192.0.2.10"
        $env:R4_RESTORE_ALLOWED_SERVER_PORT = "5432"
        $env:R4_RESTORE_ALLOWED_DATABASE = "ict_lms_recovery_test"
        $env:R4_TEST_DUMP_PATH = $fixture.DumpPath
        $env:R4_TEST_7ZIP_FAIL_OPERATION = ""
        $global:R4MockConfirmation = "RESTORE ict_lms_recovery_test ON 198.51.100.10"

        { & (Join-Path $script:BackupScripts "restore-backup.ps1") -EncryptedBackup $fixture.ArchivePath -TargetDatabaseName "ict_lms_recovery_test" -SevenZip $script:SevenZipShim } | Should -Throw "Restore cancelled*"
    }
}
