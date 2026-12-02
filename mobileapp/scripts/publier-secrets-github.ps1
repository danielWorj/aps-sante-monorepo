# mobileapp/scripts/publier-secrets-github.ps1
#
# Envoie dans les secrets GitHub du dépôt ce qu'il faut au pipeline
# (complete-deploy.yml, job « APK Android ») pour construire et signer l'APK :
#   - clé de signature release : lue dans mobileapp/android/key.properties
#     et le fichier .jks qu'il désigne ;
#   - identifiants Firebase : lus dans mobileapp/android/app/google-services.json.
# Aucune valeur n'est affichée ni écrite sur disque. (Pas d'entrée standard
# vers gh : PowerShell y ajouterait un retour à la ligne, qui ferait partie
# du mot de passe.)
# -Verifier : contrôle seulement que tout est lisible, sans rien envoyer.
#
# Prérequis : GitHub CLI installé et connecté avec un compte administrateur
# du dépôt :
#   winget install --id GitHub.cli
#   gh auth login
# Lancement (depuis la racine du dépôt) :
#   powershell -ExecutionPolicy Bypass -File mobileapp\scripts\publier-secrets-github.ps1

param([switch]$Verifier)

$ErrorActionPreference = 'Stop'
$depot = 'danielWorj/aps-sante-monorepo'
$racine = Split-Path -Parent (Split-Path -Parent $PSScriptRoot)
$android = Join-Path $racine 'mobileapp\android'

if (-not $Verifier) {
    if (-not (Get-Command gh -ErrorAction SilentlyContinue)) {
        throw "GitHub CLI (gh) introuvable : winget install --id GitHub.cli, puis gh auth login."
    }
    gh auth status | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "gh n'est pas connecté : gh auth login." }
}

# ── Clé de signature ──
$fichierProps = Join-Path $android 'key.properties'
if (-not (Test-Path $fichierProps)) { throw "key.properties introuvable : $fichierProps" }
$props = @{}
foreach ($ligne in Get-Content $fichierProps) {
    if ($ligne -match '^\s*([^#=]+?)\s*=\s*(.*)$') { $props[$Matches[1]] = $Matches[2].Trim() }
}
foreach ($cle in 'storePassword', 'keyPassword', 'keyAlias', 'storeFile') {
    if (-not $props[$cle]) { throw "key.properties : '$cle' manquant." }
}
$jks = $props['storeFile']
if (-not [System.IO.Path]::IsPathRooted($jks)) { $jks = Join-Path $android $jks }
if (-not (Test-Path $jks)) { throw "Fichier de clé introuvable : $jks" }

# ── Firebase ──
$fichierFirebase = Join-Path $android 'app\google-services.json'
if (-not (Test-Path $fichierFirebase)) { throw "google-services.json introuvable : $fichierFirebase" }
$firebase = Get-Content $fichierFirebase -Raw | ConvertFrom-Json
$client = $firebase.client | Where-Object { $_.client_info.android_client_info.package_name -eq 'com.apssante.app' } | Select-Object -First 1
if (-not $client) { throw "google-services.json : aucun client Android 'com.apssante.app'." }

$secrets = [ordered]@{
    ANDROID_KEYSTORE_BASE64       = [Convert]::ToBase64String([IO.File]::ReadAllBytes($jks))
    ANDROID_KEYSTORE_PASSWORD     = $props['storePassword']
    ANDROID_KEY_ALIAS             = $props['keyAlias']
    ANDROID_KEY_PASSWORD          = $props['keyPassword']
    FIREBASE_API_KEY              = $client.api_key[0].current_key
    FIREBASE_APP_ID               = $client.client_info.mobilesdk_app_id
    FIREBASE_MESSAGING_SENDER_ID  = $firebase.project_info.project_number
    FIREBASE_PROJECT_ID           = $firebase.project_info.project_id
}

foreach ($nom in $secrets.Keys) {
    $valeur = [string]$secrets[$nom]
    if (-not $valeur) { throw "Valeur vide pour $nom." }
    if ($Verifier) { Write-Host "lisible  $nom ($($valeur.Length) caractères)"; continue }
    gh secret set $nom --repo $depot --body $valeur
    if ($LASTEXITCODE -ne 0) { throw "Échec de l'envoi de $nom." }
    Write-Host "OK  $nom"
}
if (-not $Verifier) { Write-Host "Secrets envoyés sur $depot. Vérification : gh secret list --repo $depot" }
