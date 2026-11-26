$ErrorActionPreference = 'Stop'
$destination = Join-Path $PSScriptRoot '../../desktop'
dotnet publish "$PSScriptRoot/QueueKiosk.csproj" -c Release -r win-x64 --self-contained true -o $destination
if ($LASTEXITCODE -ne 0) { throw 'Desktop build failed' }
