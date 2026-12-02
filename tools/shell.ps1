# Opens a ready-to-use session: PATH, repo folder, passwords (typed, never stored) and
# the connection strings $app and $admin used in the README.
$env:Path += ";D:\Mongo\server\bin;D:\Mongo\mongosh\bin"
Set-Location (Join-Path $PSScriptRoot "..")
$env:ADMIN_PASSWORD = Read-Host "ADMIN_PASSWORD (adminEstore)"
$env:APP_PASSWORD   = Read-Host "APP_PASSWORD (appEstore)"
$hosts = "localhost:27017,localhost:27018,localhost:27019"
$admin = "mongodb://adminEstore:$($env:ADMIN_PASSWORD)@$hosts/?replicaSet=rsEstore&authSource=admin"
$app   = "mongodb://appEstore:$($env:APP_PASSWORD)@$hosts/mi_e_store?replicaSet=rsEstore&authSource=mi_e_store"
Write-Host "`nReady. Variables: `$app and `$admin. Examples:"
Write-Host "  mongosh `$app --file scripts\consultas.js"
Write-Host "  mongosh `$app --file scripts\transaccion.js"
Write-Host "  mongosh `$app --file scripts\insercion-continua.js"
Write-Host "  mongosh `$admin --eval `"rs.status().members.map(m=>({name:m.name,state:m.stateStr}))`""
