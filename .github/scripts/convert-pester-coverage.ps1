param(
    [Parameter(Mandatory = $true)]
    [string]$InputPath,
    [Parameter(Mandatory = $true)]
    [string]$OutputPath,
    [string]$RepositoryRoot
)

$ErrorActionPreference = "Stop"
if ([string]::IsNullOrWhiteSpace($RepositoryRoot)) {
    if ([string]::IsNullOrWhiteSpace($PSScriptRoot)) {
        $RepositoryRoot = (Get-Location).Path
    } else {
        $RepositoryRoot = Join-Path $PSScriptRoot "..\.."
    }
}
$RepositoryRoot = (Resolve-Path -LiteralPath $RepositoryRoot).Path
$InputPath = (Resolve-Path -LiteralPath $InputPath).Path
[xml]$pesterCoverage = Get-Content -LiteralPath $InputPath -Raw

if ($pesterCoverage.DocumentElement.LocalName -ne "report") {
    throw "Pester coverage report has an unexpected root element."
}

$expectedFiles = @(
    "backup-security.ps1",
    "backup.ps1",
    "encrypt-backup.ps1",
    "restore-backup.ps1",
    "verify-backup.ps1"
)
$files = @{}

foreach ($package in $pesterCoverage.SelectNodes("/report/package")) {
    foreach ($sourceFile in $package.SelectNodes("./sourcefile")) {
        $name = $sourceFile.GetAttribute("name")
        if ($name -notin $expectedFiles -or $files.ContainsKey($name)) {
            throw "Pester coverage contains an unexpected or duplicate PowerShell source file: $name"
        }

        $relativePath = "scripts/backup/$name"
        $sourcePath = Join-Path $RepositoryRoot ("scripts\backup\" + $name)
        if (-not (Test-Path -LiteralPath $sourcePath -PathType Leaf)) {
            throw "Pester coverage source file does not exist in the repository: $relativePath"
        }

        $lines = @()
        $seenLineNumbers = @{}
        foreach ($line in $sourceFile.SelectNodes("./line")) {
            $lineNumber = 0
            $coveredHits = 0
            $missedHits = 0
            $coveredBranches = 0
            $missedBranches = 0
            if (-not [int]::TryParse($line.GetAttribute("nr"), [ref]$lineNumber) -or $lineNumber -lt 1 -or
                -not [int]::TryParse($line.GetAttribute("ci"), [ref]$coveredHits) -or $coveredHits -lt 0 -or
                -not [int]::TryParse($line.GetAttribute("mi"), [ref]$missedHits) -or $missedHits -lt 0 -or
                -not [int]::TryParse($line.GetAttribute("cb"), [ref]$coveredBranches) -or $coveredBranches -lt 0 -or
                -not [int]::TryParse($line.GetAttribute("mb"), [ref]$missedBranches) -or $missedBranches -lt 0) {
                throw "Pester coverage contains an invalid line record for $relativePath."
            }
            if ($seenLineNumbers.ContainsKey($lineNumber)) {
                throw "Pester coverage contains a duplicate line record for $relativePath line $lineNumber."
            }
            $seenLineNumbers[$lineNumber] = $true
            $lines += [pscustomobject]@{
                Number = $lineNumber
                Covered = ($coveredHits -gt 0)
                CoveredBranches = $coveredBranches
                Branches = $coveredBranches + $missedBranches
            }
        }

        $files[$name] = [pscustomobject]@{
            Path = $relativePath
            Lines = $lines
        }
    }
}

$missingFiles = @($expectedFiles | Where-Object { -not $files.ContainsKey($_) })
if ($missingFiles.Count -gt 0) {
    throw "Pester coverage is missing required source files: $($missingFiles -join ', ')"
}

$document = New-Object System.Xml.XmlDocument
$document.XmlResolver = $null
$declaration = $document.CreateXmlDeclaration("1.0", "UTF-8", $null)
$null = $document.AppendChild($declaration)
$root = $document.CreateElement("coverage")
$null = $root.SetAttribute("version", "1")
$null = $document.AppendChild($root)

foreach ($name in $expectedFiles) {
    $coverageFile = $document.CreateElement("file")
    $null = $coverageFile.SetAttribute("path", $files[$name].Path)
    foreach ($line in $files[$name].Lines) {
        $lineNode = $document.CreateElement("lineToCover")
        $null = $lineNode.SetAttribute("lineNumber", [string]$line.Number)
        $null = $lineNode.SetAttribute("covered", [string]$line.Covered.ToString().ToLowerInvariant())
        if ($line.Branches -gt 0) {
            $null = $lineNode.SetAttribute("branchesToCover", [string]$line.Branches)
            $null = $lineNode.SetAttribute("coveredBranches", [string]$line.CoveredBranches)
        }
        $null = $coverageFile.AppendChild($lineNode)
    }
    $null = $root.AppendChild($coverageFile)
}

$outputDirectory = Split-Path -Parent $OutputPath
if ($outputDirectory -and -not (Test-Path -LiteralPath $outputDirectory -PathType Container)) {
    New-Item -ItemType Directory -Path $outputDirectory -Force | Out-Null
}
$document.Save($OutputPath)
