$ErrorActionPreference = "Stop"
. (Join-Path $PSScriptRoot "..\..\scripts\backup\backup-security.ps1")

$script:Passed = 0
$script:Failed = 0
$TestDirectory = Join-Path ([System.IO.Path]::GetTempPath()) ("ict-lms-backup-tests-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $TestDirectory -Force | Out-Null

function Assert-R4Test {
    param([string]$Name, [scriptblock]$Action)
    try {
        & $Action
        $script:Passed++
        Write-Output "PASS $Name"
    } catch {
        $script:Failed++
        Write-Error "FAIL $Name - $($_.Exception.Message)" -ErrorAction Continue
    }
}

function Assert-R4Throws {
    param([scriptblock]$Action)
    $threw = $false
    try { & $Action } catch { $threw = $true }
    if (-not $threw) { throw "Expected an exception." }
}

function New-ServiceFile {
    param([string]$Name, [string]$HostName = "staging-db.example.test", [string]$SslMode = "verify-full", [string]$Extra = "")
    $path = Join-Path $TestDirectory "$Name-$([guid]::NewGuid().ToString('N')).conf"
    @"
[$Name]
host=$HostName
port=5432
sslmode=$SslMode
$Extra
"@ | Set-Content -LiteralPath $path
    return $path
}

$validName = "ict_lms_recovery_test"
$validHost = "staging-db.example.test"
$validDb = "ict_lms_recovery_test"
$validServiceFile = New-ServiceFile -Name $validName
$validArguments = @{
    ServiceName = $validName
    AllowedServiceName = $validName
    ServiceFile = $validServiceFile
    AllowedHost = $validHost
    AllowedServerAddress = "192.0.2.10"
    AllowedServerPort = "5432"
    TargetDatabaseName = $validDb
    AllowedDatabaseName = $validDb
    EnvironmentOverrides = @{}
}

Assert-R4Test "accepts a specifically allowlisted staging target" {
    $target = Resolve-R4RestoreTarget @validArguments
    if ($target.ExpectedServerAddress -ne "192.0.2.10") { throw "Expected address was not normalized." }
}

Assert-R4Test "rejects production-like service names" {
    Assert-R4Throws { Assert-R4ServiceName "ict_lms_prod_test" }
}

Assert-R4Test "rejects service names without test or staging identity" {
    Assert-R4Throws { Assert-R4ServiceName "ict_lms_default" }
}

Assert-R4Test "rejects an unapproved service alias" {
    $arguments = $validArguments.Clone()
    $arguments.AllowedServiceName = "another_test_service"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects service file hosts that look production-like" {
    $file = New-ServiceFile -Name $validName -HostName "db-production.example.test"
    $arguments = $validArguments.Clone()
    $arguments.ServiceFile = $file
    $arguments.AllowedHost = "db-production.example.test"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects a service host that differs from the approved host" {
    $arguments = $validArguments.Clone()
    $arguments.AllowedHost = "other-staging.example.test"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "requires an IP address for the verified server identity" {
    $arguments = $validArguments.Clone()
    $arguments.AllowedServerAddress = "unverified.example.test"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "requires an approved actual PostgreSQL port" {
    $arguments = $validArguments.Clone()
    $arguments.AllowedServerPort = "not-a-port"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects target database names with connection-string syntax" {
    $arguments = $validArguments.Clone()
    $arguments.TargetDatabaseName = "ict_lms_test dbname=production"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects database names that do not match the approved target" {
    $arguments = $validArguments.Clone()
    $arguments.AllowedDatabaseName = "other_staging_database"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects PostgreSQL environment endpoint and TLS overrides" {
    foreach ($key in @("PGHOST", "PGHOSTADDR", "PGPORT", "PGDATABASE", "PGSSLMODE", "PGSSLROOTCERT")) {
        $arguments = $validArguments.Clone()
        $arguments.EnvironmentOverrides = @{ $key = "override" }
        Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
    }
}

Assert-R4Test "requires verify-full in the service definition" {
    $file = New-ServiceFile -Name $validName -SslMode "require"
    $arguments = $validArguments.Clone()
    $arguments.ServiceFile = $file
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects multi-host service definitions" {
    $file = New-ServiceFile -Name $validName -HostName "staging-a.example.test,staging-b.example.test"
    $arguments = $validArguments.Clone()
    $arguments.ServiceFile = $file
    $arguments.AllowedHost = "staging-a.example.test,staging-b.example.test"
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects hostaddr service definitions" {
    $file = New-ServiceFile -Name $validName -Extra "hostaddr=192.0.2.10"
    $arguments = $validArguments.Clone()
    $arguments.ServiceFile = $file
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "rejects duplicate service sections" {
    $file = Join-Path $TestDirectory "duplicate-service.conf"
    @"
[$validName]
host=$validHost
port=5432
sslmode=verify-full
[$validName]
host=$validHost
port=5432
sslmode=verify-full
"@ | Set-Content -LiteralPath $file
    $arguments = $validArguments.Clone()
    $arguments.ServiceFile = $file
    Assert-R4Throws { Resolve-R4RestoreTarget @arguments }
}

Assert-R4Test "requires actual live server address, service and database to match" {
    $target = Resolve-R4RestoreTarget @validArguments
    $actual = [pscustomobject]@{
        ServiceName = $validName
        DatabaseName = $validDb
        ServerAddress = "192.0.2.10"
        ServerPort = 5432
    }
    Assert-R4VerifiedTarget -Expected $target -Actual $actual
    $actual.ServerAddress = "198.51.100.20"
    Assert-R4Throws { Assert-R4VerifiedTarget -Expected $target -Actual $actual }
    $actual.ServerAddress = "192.0.2.10"
    $actual.ServerPort = 5433
    Assert-R4Throws { Assert-R4VerifiedTarget -Expected $target -Actual $actual }
    $actual.ServerPort = 5432
    $actual.DatabaseName = "production"
    Assert-R4Throws { Assert-R4VerifiedTarget -Expected $target -Actual $actual }
}

Assert-R4Test "parses the actual PostgreSQL identity returned by psql" {
    function psql {
        $global:LASTEXITCODE = 0
        return '["ict_lms_recovery_test","192.0.2.10",5432]'
    }
    $identity = Get-R4PostgresIdentity -ServiceName $validName -DatabaseName $validDb
    if ($identity.DatabaseName -ne $validDb -or
        $identity.ServerAddress -ne "192.0.2.10" -or
        $identity.ServerPort -ne 5432) {
        throw "The psql server identity result was not parsed correctly."
    }
    Remove-Item Function:\psql
}

Assert-R4Test "rejects a database identity change during backup" {
    $identity = [pscustomobject]@{
        ServiceName = $validName
        DatabaseName = $validDb
        ServerAddress = "192.0.2.10"
        ServerPort = 5432
    }
    Assert-R4SamePostgresIdentity -Expected $identity -Actual $identity
    $changed = $identity | Select-Object *
    $changed.ServerAddress = "198.51.100.20"
    Assert-R4Throws {
        Assert-R4SamePostgresIdentity -Expected $identity -Actual $changed
    }
}

Assert-R4Test "requires confirmation bound to the verified database and server" {
    $identity = [pscustomobject]@{
        DatabaseName = $validDb
        ServerAddress = "192.0.2.10"
    }
    Assert-R4RestoreConfirmation -Confirmation "RESTORE $validDb ON 192.0.2.10" -Identity $identity
    Assert-R4Throws {
        Assert-R4RestoreConfirmation -Confirmation "RESTORE $validDb" -Identity $identity
    }
    Assert-R4Throws {
        Assert-R4RestoreConfirmation -Confirmation "RESTORE $validDb ON 198.51.100.10" -Identity $identity
    }
}

Assert-R4Test "rejects incomplete or failed application schema verification" {
    $valid = Test-R4RestoredSchema `
        -VerificationRows @("TABLE|User", "TABLE|Course", "MIGRATION|baseline") `
        -ExpectedTables @("User", "Course") `
        -ExpectedMigrations @("baseline")
    if (-not $valid.Valid) { throw "Expected complete schema to validate." }

    $invalid = Test-R4RestoredSchema `
        -VerificationRows @("TABLE|User", "FAILED|next") `
        -ExpectedTables @("User", "Course") `
        -ExpectedMigrations @("baseline", "next")
    if ($invalid.Valid -or $invalid.MissingTables.Count -ne 1 -or $invalid.FailedMigrations.Count -ne 1) {
        throw "Incomplete schema or migration state was accepted."
    }
}

Assert-R4Test "derives expected tables and migration names from the repository" {
    $root = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
    $schema = Get-R4ExpectedSchema `
        -SchemaFile (Join-Path $root "prisma\schema.prisma") `
        -MigrationsDirectory (Join-Path $root "prisma\migrations")
    if ($schema.Tables -notcontains "User" -or $schema.Tables -notcontains "Course") {
        throw "Expected application tables were not discovered."
    }
    if ($schema.Migrations -notcontains "20260910000000_baseline") {
        throw "Expected baseline migration was not discovered."
    }
}

Assert-R4Test "metadata identities contain only verified non-secret fields" {
    $identity = [pscustomobject]@{
        ServiceName = $validName
        DatabaseName = $validDb
        ServerAddress = "192.0.2.10"
        ServerPort = 5432
        Password = "must-not-be-recorded"
    }
    $publicIdentity = ConvertTo-R4PublicIdentity $identity
    if ($publicIdentity.Contains("password") -or $publicIdentity.Count -ne 4) {
        throw "Sensitive or unexpected fields were copied into metadata."
    }
    Assert-R4Throws {
        Assert-R4BackupMetadata `
            -Metadata ([pscustomobject]@{
                timestamp = "2026-12-21T10:00:00Z"
                fileSizeBytes = 128
                sha256 = ("c" * 64)
                archiveValidation = "PASSED"
                sourceIdentity = $identity
            }) `
            -FileSizeBytes 128 `
            -Sha256 ("a" * 64)
    }
}

Assert-R4Test "backup and encrypted metadata remain linked by source hash and identity" {
    $sha = ("a" * 64)
    $archiveSha = ("b" * 64)
    $sourceIdentity = [pscustomobject]@{
        ServiceName = $validName
        DatabaseName = $validDb
        ServerAddress = "192.0.2.10"
        ServerPort = 5432
    }
    $backupMetadata = [pscustomobject]@{
        timestamp = "2026-12-21T10:00:00.0000000Z"
        fileSizeBytes = 128
        sha256 = $sha
        archiveValidation = "PASSED"
        sourceIdentity = $sourceIdentity
    }
    $validatedSource = Assert-R4BackupMetadata -Metadata $backupMetadata -FileSizeBytes 128 -Sha256 $sha
    $encryptedMetadata = [pscustomobject]@{
        encryption = "AES-256"
        headersEncrypted = $true
        archiveValidation = "PASSED"
        fileSizeBytes = 256
        sha256 = $archiveSha
        sourceSha256 = $backupMetadata.sha256
        sourceBackupTimestamp = $backupMetadata.timestamp
        sourceFileSizeBytes = $backupMetadata.fileSizeBytes
        sourceIdentity = $validatedSource.SourceIdentity
    }
    $validated = Assert-R4EncryptedMetadata -Metadata $encryptedMetadata -FileSizeBytes 256 -Sha256 $archiveSha
    if ($validated.SourceSha256 -cne $sha -or
        $validated.SourceIdentity.databaseName -cne $validDb -or
        $validated.SourceBackupTimestamp -ne $validatedSource.SourceBackupTimestamp) {
        throw "Encrypted metadata lost source integrity or identity."
    }
    Assert-R4Throws {
        Assert-R4EncryptedMetadata -Metadata $encryptedMetadata -FileSizeBytes 257 -Sha256 $archiveSha
    }
    Assert-R4Throws {
        Assert-R4EncryptedMetadata -Metadata $encryptedMetadata -FileSizeBytes 256 -Sha256 ("c" * 64)
    }
}

try {
    if ($script:Failed -gt 0) { throw "$($script:Failed) backup security tests failed." }
    Write-Output "RESULT $($script:Passed) passed, $($script:Failed) failed"
} finally {
    Remove-Item -LiteralPath $TestDirectory -Recurse -Force -ErrorAction SilentlyContinue
}
