# Expoe SO a API de pedidos (/api/v1) numa porta propria, para os parceiros. Abra pelo instalar-api.bat.
# O resto do sistema (porta 3090) continua so na rede interna: aqui tudo que nao for /api/v1 responde 404.
# Pode rodar de novo (trocar a porta ou os IPs liberados) ou remover. Servico separado do HTTPS (LietoApi).
param([int]$Porta, [string]$Liberar, [switch]$Remover, [switch]$SemPausa)
$ErrorActionPreference = 'Stop'
try {
  $adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $adm) { throw 'Abra pelo instalar-api.bat e aceite a permissao de administrador.' }
  $caddy = Join-Path $PSScriptRoot 'caddy.exe'
  if (-not (Test-Path $caddy)) { throw "Falta o caddy.exe em $PSScriptRoot. Rode o instalar.bat de novo." }

  $existe = Get-Service LietoApi -ErrorAction SilentlyContinue
  if ($existe -and -not $Remover -and -not $Porta) {
    Write-Host 'A API ja esta exposta.'
    Write-Host '  1 - Reconfigurar (porta / IPs liberados)'
    Write-Host '  2 - Remover (fechar a API para fora)'
    do { $o = Read-Host 'Numero' } until ($o -in '1', '2')
    if ($o -eq '2') { $Remover = $true }
  }
  if ($existe) { Stop-Service LietoApi -Force; & sc.exe delete LietoApi | Out-Null; Start-Sleep 2 }
  Get-NetFirewallRule -DisplayName 'Lieto API' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction Stop
  if ($Remover) {
    Write-Host ''; Write-Host 'API fechada: servico e regra do firewall removidos.' -ForegroundColor Green
    Write-Host '  Tire tambem o redirecionamento da porta no roteador.'
    throw [System.OperationCanceledException]::new('fim')
  }

  if (-not (Get-NetTCPConnection -State Listen -LocalPort 3090 -ErrorAction SilentlyContinue)) { Write-Warning 'O sistema (porta 3090) nao esta rodando agora. A API so responde com ele no ar.' }

  if (-not $Porta) {
    $p = Read-Host 'Porta da API [8090]'
    $Porta = if ($p) { [int]$p } else { 8090 }
  }
  if ($Porta -lt 1024 -or $Porta -gt 65535 -or $Porta -eq 3090) { throw "Porta $Porta nao serve: use de 1024 a 65535, menos a 3090." }
  if (Get-NetTCPConnection -State Listen -LocalPort $Porta -ErrorAction SilentlyContinue) { throw "A porta $Porta ja esta em uso. Rode de novo e escolha outra." }

  if (-not $PSBoundParameters.ContainsKey('Liberar')) {
    Write-Host 'IPs publicos dos parceiros que podem chamar a API, separados por virgula.'
    Write-Host '(Enter vazio = qualquer IP. Restringir e bem mais seguro.)'
    $Liberar = Read-Host 'IPs'
  }
  $remotos = @($Liberar -split '[,; ]+' | Where-Object { $_ })
  foreach ($r in $remotos) { if ($r -notmatch '^\d{1,3}(\.\d{1,3}){3}(/\d{1,2})?$') { throw "IP invalido: $r" } }
  if (-not $remotos.Count) { $remotos = @('Any') }

  $pasta = Join-Path $PSScriptRoot 'api'; $conf = Join-Path $pasta 'Caddyfile'
  New-Item -ItemType Directory -Force $pasta | Out-Null
  $d = (Join-Path $pasta 'dados') -replace '\\', '/'
  # so /api/v1 passa; corpo ate 1 MB; o Caddy manda o IP real de quem chamou (bloqueio de chave errada por IP)
  $texto = @"
{
	admin off
	auto_https off
	storage file_system "$d"
}
:$Porta {
	request_body {
		max_size 1MB
	}
	handle /api/v1/* {
		reverse_proxy 127.0.0.1:3090
	}
	handle {
		respond 404
	}
}
"@
  [IO.File]::WriteAllText($conf, ($texto -replace "`r", ''), (New-Object Text.UTF8Encoding $false))
  $ErrorActionPreference = 'Continue'
  $saida = & $caddy validate --config $conf --adapter caddyfile 2>&1 | Out-String
  $ruim = $LASTEXITCODE; $ErrorActionPreference = 'Stop'
  if ($ruim) { throw "Configuracao invalida: $saida" }

  New-Service -Name LietoApi -DisplayName 'Lieto API de pedidos (Caddy)' -StartupType Automatic -BinaryPathName "`"$caddy`" run --config `"$conf`" --adapter caddyfile" | Out-Null
  New-NetFirewallRule -DisplayName 'Lieto API' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $Porta -RemoteAddress $remotos -ErrorAction Stop | Out-Null
  Start-Service LietoApi

  # confere: /api/v1 sem chave tem que dar 401; o resto, 404
  function Get-Codigo([string]$u) { try { (Invoke-WebRequest $u -UseBasicParsing -TimeoutSec 10).StatusCode } catch { if ($_.Exception.Response) { [int]$_.Exception.Response.StatusCode } else { 0 } } }
  $api = 0; $raiz = 0
  for ($i = 0; $i -lt 15; $i++) { $api = Get-Codigo "http://127.0.0.1:$Porta/api/v1/faturados"; if ($api -eq 401) { break }; Start-Sleep 1 }
  $raiz = Get-Codigo "http://127.0.0.1:$Porta/"

  $lan = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' } | ForEach-Object { $_.IPAddress })
  Write-Host ''
  if ($api -eq 401 -and $raiz -eq 404) { Write-Host 'API exposta.' -ForegroundColor Green }
  else { Write-Host "Atencao: teste local deu API=$api (esperado 401) e raiz=$raiz (esperado 404). Veja se o sistema (3090) esta no ar." -ForegroundColor Yellow }
  Write-Host "  Porta: $Porta   Liberado para: $($remotos -join ', ')"
  Write-Host ''
  Write-Host 'Falta no ROTEADOR: redirecionar a porta externa' $Porta 'para' "$($lan -join ' ou '):$Porta"
  Write-Host '  So essa porta. NUNCA a 3090.'
  Write-Host ''
  Write-Host "Endereco para o parceiro: http://SEU_IP_PUBLICO:$Porta/api/v1"
  Write-Host '  (o IP publico aparece em qualquer site "qual meu IP")'
  Write-Host 'Teste de fora (4G do celular): .../api/v1/faturados = 401 (ok); a raiz = 404.'
  Write-Host 'Atencao: e HTTP, a chave viaja sem criptografia. Para producao, use HTTPS com dominio.' -ForegroundColor Yellow
} catch [System.OperationCanceledException] { }
catch { Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red }
if (-not $SemPausa) { Read-Host 'Enter para fechar' }
