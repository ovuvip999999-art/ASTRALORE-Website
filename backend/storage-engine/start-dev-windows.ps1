# ASTRA Storage Node - Windows development launcher
# This starts a loopback-only development service. It does not expose the laptop to the internet.
$ErrorActionPreference = "Stop"

$repoRoot = (Resolve-Path (Join-Path $PSScriptRoot "..\..")).Path
$servicePath = Join-Path $PSScriptRoot "node-service.mjs"
if (-not (Test-Path -LiteralPath $servicePath -PathType Leaf)) {
    throw "ASTRA Storage Node entry point was not found: $servicePath"
}

$nodeVersionText = (& node -p "process.versions.node" 2>$null)
if ($LASTEXITCODE -ne 0 -or -not $nodeVersionText) {
    throw "Node.js 22 or newer is required. Install Node.js, reopen PowerShell, and retry."
}
$nodeMajor = [int](($nodeVersionText -split "\.")[0])
if ($nodeMajor -lt 22) {
    throw "Node.js 22 or newer is required. Detected Node.js $nodeVersionText."
}

$dataDir = if ($env:ASTRA_STORAGE_DATA_DIR) {
    $env:ASTRA_STORAGE_DATA_DIR
} else {
    Join-Path $env:LOCALAPPDATA "ASTRA\storage\dev-data"
}
$port = if ($env:ASTRA_STORAGE_NODE_PORT) { [int]$env:ASTRA_STORAGE_NODE_PORT } else { 8788 }
$capacity = if ($env:ASTRA_STORAGE_MAX_RESERVED_BYTES) {
    [long]$env:ASTRA_STORAGE_MAX_RESERVED_BYTES
} else {
    500000000
}
if ($port -lt 1 -or $port -gt 65535) { throw "ASTRA_STORAGE_NODE_PORT must be between 1 and 65535." }
if ($capacity -lt 500000000) { throw "ASTRA_STORAGE_MAX_RESERVED_BYTES must be at least 500000000." }

# Refuse to start if another process is already listening on the selected local port.
$probe = [System.Net.Sockets.TcpClient]::new()
try {
    $pending = $probe.BeginConnect("127.0.0.1", $port, $null, $null)
    if ($pending.AsyncWaitHandle.WaitOne(250) -and $probe.Connected) {
        throw "Port $port is already in use. Stop the existing process or choose another ASTRA_STORAGE_NODE_PORT."
    }
} finally {
    $probe.Dispose()
}

New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
$secretBytes = New-Object byte[] 32
$rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
try { $rng.GetBytes($secretBytes) } finally { $rng.Dispose() }
$secret = [Convert]::ToBase64String($secretBytes)
[Array]::Clear($secretBytes, 0, $secretBytes.Length)

$previous = @{
    ASTRA_STORAGE_DATA_DIR = $env:ASTRA_STORAGE_DATA_DIR
    ASTRA_STORAGE_NODE_SECRET = $env:ASTRA_STORAGE_NODE_SECRET
    ASTRA_STORAGE_NODE_HOST = $env:ASTRA_STORAGE_NODE_HOST
    ASTRA_STORAGE_NODE_PORT = $env:ASTRA_STORAGE_NODE_PORT
    ASTRA_STORAGE_MAX_RESERVED_BYTES = $env:ASTRA_STORAGE_MAX_RESERVED_BYTES
}
try {
    $env:ASTRA_STORAGE_DATA_DIR = $dataDir
    $env:ASTRA_STORAGE_NODE_SECRET = $secret
    $env:ASTRA_STORAGE_NODE_HOST = "127.0.0.1"
    $env:ASTRA_STORAGE_NODE_PORT = [string]$port
    $env:ASTRA_STORAGE_MAX_RESERVED_BYTES = [string]$capacity

    Write-Host ""
    Write-Host "ASTRA Storage Node - LOCAL DEVELOPMENT ONLY" -ForegroundColor Cyan
    Write-Host "Address:   http://127.0.0.1:$port"
    Write-Host "Data:      $dataDir"
    Write-Host "Capacity:  $capacity reserved bytes"
    Write-Host "Security:  loopback only; a temporary secret was generated for this run"
    Write-Host "Stop:      press Ctrl+C in this window"
    Write-Host ""
    Write-Host "This does not connect the remote ASTRA Worker and is not a production server."
    Write-Host ""

    & node $servicePath
    if ($LASTEXITCODE -ne 0) {
        throw "ASTRA Storage Node exited with code $LASTEXITCODE."
    }
} finally {
    foreach ($name in $previous.Keys) {
        Set-Item -Path ("Env:" + $name) -Value $previous[$name]
    }
    $secret = $null
    [GC]::Collect()
}
