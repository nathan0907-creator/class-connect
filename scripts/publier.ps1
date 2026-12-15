# Publie l'état actuel du dossier sur le site (GitHub Pages) et, si tu le demandes, les règles Firebase.
# Lancé par PUBLIER.bat (double-clic). Ne publie JAMAIS : arg/, minecraft/, design/, node_modules/, les clés du serveur.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location $root
$env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
$repo = 'https://github.com/nathan0907-creator/class-connect.git'

function Stop-Publish($msg) { Write-Host "`n❌ $msg" -ForegroundColor Red; Read-Host 'Appuie sur Entrée pour fermer'; exit 1 }

Write-Host "=== Publication de Class Connect ===`n" -ForegroundColor Cyan
foreach ($tool in 'git', 'node', 'npm') { if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Stop-Publish "$tool n'est pas installé." } }

# 1. Vérifications rapides : rien de cassé avant d'envoyer
Write-Host '1/4  Vérification du site (tests rapides)…'
npm.cmd run --silent test:static *> "$env:TEMP\cc-test-static.txt"; if ($LASTEXITCODE) { Stop-Publish "Les tests du site échouent (détails : $env:TEMP\cc-test-static.txt). Rien n'a été publié." }
npm.cmd run --silent test:client *> "$env:TEMP\cc-test-client.txt"; if ($LASTEXITCODE) { Stop-Publish "Les tests de l'appli échouent (détails : $env:TEMP\cc-test-client.txt). Rien n'a été publié." }
node scripts/csp.mjs | Out-Null

# 2. Copie du dépôt en ligne, mise à jour avec les fichiers du dossier
Write-Host '2/4  Préparation de l''envoi…'
$work = Join-Path $env:TEMP 'cc-publier'
if (Test-Path $work) { Remove-Item $work -Recurse -Force }
git clone -q $repo $work; if ($LASTEXITCODE) { Stop-Publish 'Impossible de télécharger le dépôt GitHub (connexion ? compte GitHub connecté ?).' }
foreach ($dir in 'public', 'scripts', 'tests') {
  robocopy (Join-Path $root $dir) (Join-Path $work $dir) /MIR /NFL /NDL /NJH /NJS /NP | Out-Null
}
# server/ : jamais les clés ni node_modules
robocopy (Join-Path $root 'server') (Join-Path $work 'server') /E /NFL /NDL /NJH /NJS /NP /XD node_modules /XF service-account.json *.key *.json.key | Out-Null
foreach ($f in 'firestore.rules', 'database.rules.json', 'firestore.indexes.json', 'firebase.json', 'package.json', 'package-lock.json', 'README.md') {
  Copy-Item (Join-Path $root $f) (Join-Path $work $f) -Force
}
Set-Location $work
git add -A public scripts tests server firestore.rules database.rules.json firestore.indexes.json firebase.json package.json package-lock.json README.md
$changes = git diff --cached --name-only
if (-not $changes) { Set-Location $root; Write-Host "`n✅ Rien de nouveau : le site en ligne est déjà à jour." -ForegroundColor Green; Read-Host 'Appuie sur Entrée pour fermer'; exit 0 }
if ($changes | Where-Object { $_ -match '^(arg|minecraft|design)/|service-account|\.key$' }) { Stop-Publish 'Un fichier privé allait partir : envoi annulé.' }
Write-Host ("     {0} fichier(s) modifié(s)." -f @($changes).Count)

# 3. Règles Firebase (seulement si elles ont changé et si tu le veux)
$rules = $changes | Where-Object { $_ -in 'firestore.rules', 'database.rules.json', 'firestore.indexes.json' }
if ($rules) {
  Write-Host "`n3/4  Les règles de sécurité ont changé : $($rules -join ', ')" -ForegroundColor Yellow
  $ok = Read-Host '     Les déployer maintenant, AVANT le site ? (o/n)'
  if ($ok -match '^[oOyY]') {
    Set-Location $root
    if ($rules -contains 'firestore.indexes.json') { firebase.cmd deploy --only 'firestore:indexes' --project class-connectv3 --non-interactive; if ($LASTEXITCODE) { Stop-Publish 'Échec des index.' } }
    if ($rules -contains 'database.rules.json') { firebase.cmd deploy --only database --project class-connectv3 --non-interactive; if ($LASTEXITCODE) { Stop-Publish 'Échec des règles temps réel.' } }
    if ($rules -contains 'firestore.rules') { firebase.cmd deploy --only 'firestore:rules' --project class-connectv3 --non-interactive; if ($LASTEXITCODE) { Stop-Publish 'Échec des règles Firestore.' } }
    Set-Location $work
  } else { Write-Host '     Règles non déployées (le site part quand même).' }
} else { Write-Host '3/4  Règles de sécurité inchangées.' }

# 4. Envoi : GitHub met le site à jour tout seul en 1 à 2 minutes
Write-Host '4/4  Envoi sur GitHub…'
$msg = Read-Host '     Petit message pour cette version (Entrée = « Mise à jour »)'
if (-not $msg) { $msg = 'Mise à jour' }
git -c user.name='nathan0907-creator' -c user.email='plantefevenathan@gmail.com' commit -q -m $msg
git push -q origin main; if ($LASTEXITCODE) { Stop-Publish "L'envoi a échoué (compte GitHub connecté ?)." }
Set-Location $root
Write-Host "`n✅ Publié ! Le site sera à jour dans 1 à 2 minutes :" -ForegroundColor Green
Write-Host '   https://nathan0907-creator.github.io/class-connect/'
Read-Host 'Appuie sur Entrée pour fermer'
