param(
    [string]$Proyecto = 'C:\Proyectos\rayocero-courts-git',
    [switch]$Publicar
)

$ErrorActionPreference = 'Stop'

function Invoke-Paso {
    param([string]$Comando, [string[]]$Argumentos, [string]$ErrorPaso)
    & $Comando @Argumentos
    if ($LASTEXITCODE -ne 0) { throw $ErrorPaso }
}

function Confirmar-Build {
    param([string]$CarpetaAssets)
    $archivos = @(Get-ChildItem -LiteralPath $CarpetaAssets -Filter '*.js' -File)
    if ($archivos.Count -eq 0) { throw "El build no produjo archivos JS en $CarpetaAssets." }
    if (-not ($archivos | Select-String -SimpleMatch 'https://pdfzowyuvbyvgwvjqbhu.supabase.co' -List)) {
        throw 'El build no apunta a Supabase de Rayocero Courts. Revisa las variables VITE_SUPABASE_*.'
    }
    $deteccion = $archivos | Select-String -SimpleMatch @('Datos locales','rayocero.session.v1','Cambiar rol de esta pestaña') -List
    if ($deteccion) { throw 'El build contiene el modo demo o el selector de roles.' }
}

if (-not (Test-Path (Join-Path $Proyecto 'src\pages\pilot\PilotApp.tsx'))) {
    throw 'Extrae primero el ZIP de Valencia en la raíz del proyecto.'
}

Push-Location -LiteralPath $Proyecto
try {
    Invoke-Paso 'npm.cmd' @('ci') 'Falló npm ci.'
    Invoke-Paso 'npm.cmd' @('test') 'Fallaron las pruebas.'
    Invoke-Paso 'npm.cmd' @('run', 'build') 'Falló la compilación local.'
    Confirmar-Build '.\dist\assets'

    if (-not $Publicar) {
        Write-Host 'Build verificado. Ejecuta de nuevo con -Publicar para desplegar en Vercel.'
        return
    }

    if (-not (Test-Path -LiteralPath '.\.vercel\project.json')) {
        Invoke-Paso 'npx.cmd' @('--yes','vercel','link') 'No se pudo vincular el proyecto a Vercel.'
    }
    $config = Get-Content -LiteralPath '.\.vercel\project.json' -Raw | ConvertFrom-Json
    Write-Host "Destino de Vercel: $($config.projectName) ($($config.projectId))"
    Invoke-Paso 'npx.cmd' @('--yes','vercel','pull','--yes','--environment=production') 'No se pudo cargar la configuración de producción.'
    Invoke-Paso 'npx.cmd' @('--yes','vercel','build','--prod') 'Falló la compilación de Vercel.'
    Confirmar-Build '.\.vercel\output\static\assets'
    Invoke-Paso 'npx.cmd' @('--yes','vercel','deploy','--prebuilt','--prod') 'Vercel no completó el despliegue.'
}
finally {
    Pop-Location
}
