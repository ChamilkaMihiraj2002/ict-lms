function Test-R4ProductionLikeValue {
    param([string]$Value)
    return $Value -match '(?i)(^|[._-])(prod(?:uction)?|live|primary)([._-]|$)'
}

function Assert-R4ServiceName {
    param([string]$ServiceName)
    if ([string]::IsNullOrWhiteSpace($ServiceName) -or
        $ServiceName -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$' -or
        $ServiceName -notmatch '(?i)(^|[._-])(test|staging)([._-]|$)' -or
        (Test-R4ProductionLikeValue $ServiceName)) {
        throw "The PostgreSQL service must have an explicit, safe test/staging service name."
    }
}

function Assert-R4DatabaseName {
    param([string]$DatabaseName)
    if ([string]::IsNullOrWhiteSpace($DatabaseName) -or
        $DatabaseName -notmatch '^[A-Za-z0-9_][A-Za-z0-9_-]{0,62}$' -or
        $DatabaseName -notmatch '(?i)(^|[_-])(test|staging)([_-]|$)' -or
        (Test-R4ProductionLikeValue $DatabaseName)) {
        throw "The restore database must be an explicitly named test/staging database."
    }
}

function Get-R4ServiceDefinition {
    param(
        [Parameter(Mandatory = $true)][string]$ServiceFile,
        [Parameter(Mandatory = $true)][string]$ServiceName
    )

    if (-not (Test-Path -LiteralPath $ServiceFile -PathType Leaf)) {
        throw "PGSERVICEFILE must identify an existing PostgreSQL service file."
    }

    $currentSection = $null
    $found = $false
    $settings = @{}
    foreach ($line in Get-Content -LiteralPath $ServiceFile) {
        $trimmed = $line.Trim()
        if ($trimmed.Length -eq 0 -or $trimmed.StartsWith('#') -or $trimmed.StartsWith(';')) {
            continue
        }

        if ($trimmed -match '^\[([^\]]+)\]$') {
            $currentSection = $Matches[1].Trim()
            if ($currentSection -ceq $ServiceName) {
                if ($found) { throw "The selected PostgreSQL service is defined more than once." }
                $found = $true
            }
            continue
        }

        if ($found -and $currentSection -ceq $ServiceName) {
            if ($trimmed -notmatch '^([^=]+)=(.*)$') {
                throw "The selected PostgreSQL service entry is malformed."
            }
            $key = $Matches[1].Trim().ToLowerInvariant()
            $value = $Matches[2].Trim()
            if ($settings.ContainsKey($key)) {
                throw "The selected PostgreSQL service contains duplicate settings."
            }
            $settings[$key] = $value
        }
    }

    if (-not $found) {
        throw "The named PostgreSQL service was not found in PGSERVICEFILE."
    }
    if ($settings.ContainsKey('hostaddr')) {
        throw "The selected service must use one explicitly allowlisted host, not hostaddr."
    }
    if (-not $settings.ContainsKey('host') -or
        -not $settings.ContainsKey('port') -or
        -not $settings.ContainsKey('sslmode')) {
        throw "The selected service must define host, port and sslmode."
    }
    $hostAddress = $null
    $isAddress = [System.Net.IPAddress]::TryParse($settings['host'], [ref]$hostAddress)
    $isHostname = $settings['host'] -match '^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9.-]*[A-Za-z0-9])?$'
    if ($settings['host'] -match ',' -or
        $settings['host'] -match '\s' -or
        (-not $isAddress -and -not $isHostname) -or
        (Test-R4ProductionLikeValue $settings['host'])) {
        throw "The selected PostgreSQL service has an unsafe or production-like host."
    }
    if ($settings['sslmode'] -ine 'verify-full') {
        throw "The restore service must use sslmode=verify-full."
    }
    $port = 0
    if (-not [int]::TryParse($settings['port'], [ref]$port) -or $port -lt 1 -or $port -gt 65535) {
        throw "The selected PostgreSQL service has an invalid port."
    }

    return [pscustomobject]@{
        Name = $ServiceName
        Host = $settings['host']
        Port = $port
        Settings = $settings
    }
}

function Resolve-R4RestoreTarget {
    param(
        [Parameter(Mandatory = $true)][string]$ServiceName,
        [Parameter(Mandatory = $true)][string]$AllowedServiceName,
        [Parameter(Mandatory = $true)][string]$ServiceFile,
        [Parameter(Mandatory = $true)][string]$AllowedHost,
        [Parameter(Mandatory = $true)][string]$AllowedServerAddress,
        [Parameter(Mandatory = $true)][string]$AllowedServerPort,
        [Parameter(Mandatory = $true)][string]$TargetDatabaseName,
        [Parameter(Mandatory = $true)][string]$AllowedDatabaseName,
        [hashtable]$EnvironmentOverrides = @{}
    )

    Assert-R4ServiceName $ServiceName
    if ($ServiceName -cne $AllowedServiceName) {
        throw "PGSERVICE does not match the explicitly approved restore service."
    }

    Assert-R4DatabaseName $TargetDatabaseName
    if ($TargetDatabaseName -cne $AllowedDatabaseName) {
        throw "The target database does not match the explicitly approved restore database."
    }

    foreach ($entry in $EnvironmentOverrides.GetEnumerator()) {
        if (-not [string]::IsNullOrWhiteSpace([string]$entry.Value)) {
            throw "PostgreSQL environment override $($entry.Key) is not allowed for restore."
        }
    }

    $service = Get-R4ServiceDefinition -ServiceFile $ServiceFile -ServiceName $ServiceName
    if ([string]::IsNullOrWhiteSpace($AllowedHost) -or
        $service.Host -ine $AllowedHost -or
        (Test-R4ProductionLikeValue $AllowedHost)) {
        throw "The service host does not match the approved non-production host."
    }

    $expectedAddress = $null
    if ([string]::IsNullOrWhiteSpace($AllowedServerAddress) -or
        -not [System.Net.IPAddress]::TryParse($AllowedServerAddress, [ref]$expectedAddress)) {
        throw "An approved PostgreSQL server IP address is required."
    }
    $expectedPort = 0
    if (-not [int]::TryParse($AllowedServerPort, [ref]$expectedPort) -or
        $expectedPort -lt 1 -or $expectedPort -gt 65535) {
        throw "An approved PostgreSQL server port is required."
    }

    return [pscustomobject]@{
        ServiceName = $ServiceName
        ServiceFile = (Resolve-Path -LiteralPath $ServiceFile).Path
        ConfiguredHost = $service.Host
        ConnectionPort = $service.Port
        ExpectedServerAddress = $expectedAddress.ToString()
        ExpectedServerPort = $expectedPort
        DatabaseName = $TargetDatabaseName
    }
}

function Get-R4PostgresIdentity {
    param(
        [Parameter(Mandatory = $true)][string]$ServiceName,
        [string]$DatabaseName
    )
    if ($ServiceName -notmatch '^[A-Za-z0-9][A-Za-z0-9_.-]{0,62}$') {
        throw "Invalid PostgreSQL service name."
    }
    if ($DatabaseName) {
        Assert-R4DatabaseName $DatabaseName
        $connection = "service=$ServiceName dbname=$DatabaseName"
    } else {
        $connection = "service=$ServiceName"
    }

    $query = "SELECT json_build_array(current_database(), inet_server_addr()::text, inet_server_port())::text;"
    $output = & psql -X -A -t -v ON_ERROR_STOP=1 --dbname $connection -c $query 2>$null
    if ($LASTEXITCODE -ne 0) {
        throw "Could not verify the PostgreSQL server identity."
    }
    $rows = @($output | Where-Object { -not [string]::IsNullOrWhiteSpace($_) })
    if ($rows.Count -ne 1) {
        throw "PostgreSQL returned an invalid server identity."
    }
    try { $parts = ConvertFrom-Json -InputObject $rows[0] } catch {
        throw "PostgreSQL returned an invalid server identity."
    }
    if ($parts.Count -ne 3 -or [string]::IsNullOrWhiteSpace($parts[0]) -or
        [string]::IsNullOrWhiteSpace($parts[1])) {
        throw "PostgreSQL returned an incomplete server identity."
    }
    $serverAddress = $null
    $serverPort = 0
    if (-not [System.Net.IPAddress]::TryParse($parts[1], [ref]$serverAddress) -or
        -not [int]::TryParse($parts[2], [ref]$serverPort) -or $serverPort -lt 1) {
        throw "PostgreSQL returned an invalid server address or port."
    }
    return [pscustomobject]@{
        ServiceName = $ServiceName
        DatabaseName = $parts[0]
        ServerAddress = $serverAddress.ToString()
        ServerPort = $serverPort
    }
}

function Assert-R4VerifiedTarget {
    param(
        [Parameter(Mandatory = $true)]$Expected,
        [Parameter(Mandatory = $true)]$Actual
    )
    if ($Actual.ServiceName -cne $Expected.ServiceName -or
        $Actual.DatabaseName -cne $Expected.DatabaseName -or
        $Actual.ServerAddress -ne $Expected.ExpectedServerAddress -or
        $Actual.ServerPort -ne $Expected.ExpectedServerPort) {
        throw "The connected PostgreSQL server identity does not match the approved restore target."
    }
}

function Assert-R4RestoreConfirmation {
    param(
        [Parameter(Mandatory = $true)][string]$Confirmation,
        [Parameter(Mandatory = $true)]$Identity
    )
    $required = "RESTORE $($Identity.DatabaseName) ON $($Identity.ServerAddress)"
    if ($Confirmation -cne $required) {
        throw "Restore cancelled because the target confirmation did not match."
    }
}

function Assert-R4SamePostgresIdentity {
    param(
        [Parameter(Mandatory = $true)]$Expected,
        [Parameter(Mandatory = $true)]$Actual
    )
    if ($Actual.ServiceName -cne $Expected.ServiceName -or
        $Actual.DatabaseName -cne $Expected.DatabaseName -or
        $Actual.ServerAddress -ne $Expected.ServerAddress -or
        $Actual.ServerPort -ne $Expected.ServerPort) {
        throw "The PostgreSQL source identity changed during the backup operation."
    }
}

function Get-R4ExpectedSchema {
    param(
        [Parameter(Mandatory = $true)][string]$SchemaFile,
        [Parameter(Mandatory = $true)][string]$MigrationsDirectory
    )
    if (-not (Test-Path -LiteralPath $SchemaFile -PathType Leaf) -or
        -not (Test-Path -LiteralPath $MigrationsDirectory -PathType Container)) {
        throw "The repository Prisma schema or migrations directory is unavailable."
    }
    $models = @(Select-String -Path $SchemaFile -Pattern '^\s*model\s+([A-Za-z][A-Za-z0-9_]*)\s*\{' |
        ForEach-Object { $_.Matches[0].Groups[1].Value } | Sort-Object -Unique)
    $migrations = @(Get-ChildItem -LiteralPath $MigrationsDirectory -Directory |
        Where-Object { $_.Name -match '^\d{14}_[A-Za-z0-9_]+$' } |
        ForEach-Object { $_.Name } | Sort-Object)
    if ($models.Count -eq 0 -or $migrations.Count -eq 0) {
        throw "Expected application tables or migrations could not be determined."
    }
    return [pscustomobject]@{
        Tables = $models
        Migrations = $migrations
    }
}

function Get-R4SchemaVerificationQuery {
    return @'
SELECT 'TABLE|' || table_name
FROM information_schema.tables
WHERE table_schema = 'public' AND table_type = 'BASE TABLE'
UNION ALL
SELECT 'MIGRATION|' || migration_name
FROM public."_prisma_migrations"
WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL
UNION ALL
SELECT 'FAILED|' || migration_name
FROM public."_prisma_migrations"
WHERE finished_at IS NULL AND rolled_back_at IS NULL;
'@
}

function Test-R4RestoredSchema {
    param(
        [Parameter(Mandatory = $true)][string[]]$VerificationRows,
        [Parameter(Mandatory = $true)][string[]]$ExpectedTables,
        [Parameter(Mandatory = $true)][string[]]$ExpectedMigrations
    )
    $tables = @()
    $migrations = @()
    $failedMigrations = @()
    foreach ($row in $VerificationRows) {
        if ($row -match '^TABLE\|(.+)$') { $tables += $Matches[1] }
        elseif ($row -match '^MIGRATION\|(.+)$') { $migrations += $Matches[1] }
        elseif ($row -match '^FAILED\|(.+)$') { $failedMigrations += $Matches[1] }
        else { throw "PostgreSQL returned an unrecognized schema verification row." }
    }
    $missingTables = @($ExpectedTables | Where-Object { $_ -notin $tables })
    $missingMigrations = @($ExpectedMigrations | Where-Object { $_ -notin $migrations })
    return [pscustomobject]@{
        Valid = ($missingTables.Count -eq 0 -and $missingMigrations.Count -eq 0 -and $failedMigrations.Count -eq 0)
        MissingTables = $missingTables
        MissingMigrations = $missingMigrations
        FailedMigrations = $failedMigrations
        PublicTableCount = $tables.Count
    }
}

function Get-R4IdentityField {
    param([Parameter(Mandatory = $true)]$Identity, [Parameter(Mandatory = $true)][string]$Name)
    if ($Identity -is [System.Collections.IDictionary]) {
        foreach ($key in $Identity.Keys) {
            if ([string]$key -ieq $Name) { return $Identity[$key] }
        }
        return $null
    }
    $property = $Identity.PSObject.Properties[$Name]
    if ($null -eq $property) { return $null }
    return $property.Value
}

function ConvertTo-R4PublicIdentity {
    param([Parameter(Mandatory = $true)]$Identity)
    foreach ($property in @('ServiceName', 'DatabaseName', 'ServerAddress', 'ServerPort')) {
        if ([string]::IsNullOrWhiteSpace([string](Get-R4IdentityField $Identity $property))) {
            throw "A verified, non-secret PostgreSQL identity is required for metadata."
        }
    }
    $serverAddress = $null
    $serverPort = 0
    if (-not [System.Net.IPAddress]::TryParse(
            [string](Get-R4IdentityField $Identity 'ServerAddress'),
            [ref]$serverAddress) -or
        -not [int]::TryParse([string](Get-R4IdentityField $Identity 'ServerPort'), [ref]$serverPort) -or
        $serverPort -lt 1 -or $serverPort -gt 65535) {
        throw "The PostgreSQL identity has an invalid server address or port."
    }
    $result = [ordered]@{
        serviceName = [string](Get-R4IdentityField $Identity 'ServiceName')
        databaseName = [string](Get-R4IdentityField $Identity 'DatabaseName')
        serverAddress = $serverAddress.ToString()
        serverPort = $serverPort
    }
    $configuredHost = [string](Get-R4IdentityField $Identity 'ConfiguredHost')
    if (-not [string]::IsNullOrWhiteSpace($configuredHost)) {
        if ($configuredHost -match '[\s,;|]' -or (Test-R4ProductionLikeValue $configuredHost)) {
            throw "The configured PostgreSQL host is unsafe for metadata."
        }
        $result.configuredHost = $configuredHost
    }
    return $result
}

function Assert-R4BackupMetadata {
    param(
        [Parameter(Mandatory = $true)]$Metadata,
        [Parameter(Mandatory = $true)][long]$FileSizeBytes,
        [Parameter(Mandatory = $true)][string]$Sha256
    )
    $backupTime = [DateTimeOffset]::MinValue
    if (-not [DateTimeOffset]::TryParse([string]$Metadata.timestamp, [ref]$backupTime) -or
        $Metadata.fileSizeBytes -ne $FileSizeBytes -or
        $Metadata.sha256 -cne $Sha256 -or
        $Metadata.archiveValidation -ne "PASSED") {
        throw "Backup file does not match its integrity metadata."
    }
    return [pscustomobject]@{
        SourceIdentity = ConvertTo-R4PublicIdentity $Metadata.sourceIdentity
        SourceBackupTimestamp = $backupTime.ToUniversalTime().ToString("o")
    }
}

function Assert-R4EncryptedMetadata {
    param(
        [Parameter(Mandatory = $true)]$Metadata,
        [Parameter(Mandatory = $true)][long]$FileSizeBytes,
        [Parameter(Mandatory = $true)][string]$Sha256
    )
    $backupTime = [DateTimeOffset]::MinValue
    if (-not [DateTimeOffset]::TryParse([string]$Metadata.sourceBackupTimestamp, [ref]$backupTime) -or
        $FileSizeBytes -le 0 -or
        $Metadata.encryption -ne "AES-256" -or
        $Metadata.headersEncrypted -ne $true -or
        $Metadata.archiveValidation -ne "PASSED" -or
        $Metadata.fileSizeBytes -ne $FileSizeBytes -or
        $Metadata.sha256 -cne $Sha256 -or
        $Metadata.sourceSha256 -notmatch '^[A-Fa-f0-9]{64}$' -or
        $Metadata.sourceFileSizeBytes -le 0) {
        throw "Encrypted archive does not match its integrity metadata."
    }
    $identity = ConvertTo-R4PublicIdentity $Metadata.sourceIdentity
    return [pscustomobject]@{
        SourceIdentity = $identity
        SourceBackupTimestamp = $backupTime.ToUniversalTime().ToString("o")
        SourceSha256 = [string]$Metadata.sourceSha256
        SourceFileSizeBytes = [long]$Metadata.sourceFileSizeBytes
    }
}
