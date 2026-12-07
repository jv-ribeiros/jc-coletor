# HTTPS do sistema. Abra pelo instalar-https.bat. Pode rodar de novo (ex.: o IP mudou).
# COM DOMINIO (recomendado): cliente.coletor.portaljc.com.br com certificado publico (Let's Encrypt). Nada para instalar nos coletores.
#   Pede o nome do cliente e, na 1a vez, a chave do Cloudflare. Cria sozinho o registro no DNS apontando para o IP interno.
# SEM DOMINIO: autoridade propria; o certificado tem que ser instalado em cada coletor.
param([string]$Ip, [string]$Cliente, [string]$Dominio = 'coletor.portaljc.com.br', [string]$Zona = 'portaljc.com.br', [switch]$SemDominio, [switch]$SemPausa)
$ErrorActionPreference = 'Stop'
try {
  $adm = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if (-not $adm) { throw 'Abra pelo instalar-https.bat e aceite a permissao de administrador.' }
  $caddy = Join-Path $PSScriptRoot 'caddy.exe'
  if (-not (Test-Path $caddy)) { throw "Falta o caddy.exe em $PSScriptRoot. Rode o instalar.bat de novo." }

  $dados = Join-Path $PSScriptRoot 'dados'; $pub = Join-Path $PSScriptRoot 'publico'
  New-Item -ItemType Directory -Force $dados, $pub | Out-Null
  # chaves (autoridade e Cloudflare) ficam em "dados": so SYSTEM e administradores (por SID, vale em qualquer idioma)
  & icacls $dados /inheritance:r /grant '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-544:(OI)(CI)F' | Out-Null
  if ($LASTEXITCODE) { throw 'Nao foi possivel proteger a pasta dados.' }
  $cfArq = Join-Path $dados 'cloudflare.json'
  $cf = if (Test-Path $cfArq) { Get-Content $cfArq -Raw | ConvertFrom-Json } else { $null }

  # com ou sem dominio: quem ja instalou com dominio nao precisa responder de novo
  $comDominio = $false
  if (-not $SemDominio) {
    if ($cf -or $Cliente) { $comDominio = $true }
    else {
      Write-Host 'Como os coletores vao acessar?'
      Write-Host "  1 - Com dominio: nome.$Dominio (recomendado, nada para instalar nos coletores)"
      Write-Host '  2 - Sem dominio: pelo IP, instalando o certificado em cada coletor'
      do { $m = Read-Host 'Numero' } until ($m -in '1', '2')
      $comDominio = $m -eq '1'
    }
  }

  $ips = @(Get-NetIPAddress -AddressFamily IPv4 | Where-Object { $_.IPAddress -notmatch '^(127|169\.254)\.' })
  if (-not $Ip) {
    if (-not $ips.Count) { throw 'Este computador esta sem rede.' }
    if ($ips.Count -eq 1) { $Ip = $ips[0].IPAddress }
    else {
      Write-Host 'Qual o endereco da rede dos coletores?'
      for ($i = 0; $i -lt $ips.Count; $i++) { Write-Host "  $($i + 1) - $($ips[$i].IPAddress)   ($($ips[$i].InterfaceAlias))" }
      do { $n = Read-Host 'Numero' } until ($n -match '^\d{1,2}$' -and [int]$n -ge 1 -and [int]$n -le $ips.Count)
      $Ip = $ips[[int]$n - 1].IPAddress
    }
  }
  $meu = $ips | Where-Object { $_.IPAddress -eq $Ip }
  if (-not $meu) { throw "O IP $Ip nao e deste computador." }
  if ($meu.PrefixOrigin -eq 'Dhcp') { Write-Warning 'IP automatico (DHCP). Fixe no Windows ou reserve no roteador: se mudar, rode este instalador de novo.' }

  if ($comDominio) {
    # o caddy.exe do pacote nao tem o modulo do Cloudflare: baixa o oficial com ele, uma vez so
    $temCf = { param($exe) (& $exe list-modules 2>$null | Out-String) -match 'dns\.providers\.cloudflare' }
    if (-not (& $temCf $caddy)) {
      Write-Host 'Baixando o Caddy com o modulo do Cloudflare (uma vez so; pode levar alguns minutos)...'
      $novo = Join-Path $PSScriptRoot 'caddy-novo.exe'; $baixou = $false
      $fontes = @('https://github.com/jv-ribeiros/jc-coletor/releases/download/caddy-cloudflare/caddy.exe',
        'https://caddyserver.com/api/download?os=windows&arch=amd64&p=github.com/caddy-dns/cloudflare')
      foreach ($u in $fontes) {
        for ($t = 0; $t -lt 3 -and -not $baixou; $t++) {
          Remove-Item $novo -Force -ErrorAction SilentlyContinue
          $ErrorActionPreference = 'Continue'; & curl.exe -fsSL --connect-timeout 30 --max-time 1800 -o $novo $u 2>$null; $ErrorActionPreference = 'Stop'
          if ($LASTEXITCODE -eq 0 -and (Test-Path $novo) -and (& $temCf $novo)) { $baixou = $true }
        }
        if ($baixou) { break }
      }
      if (-not $baixou) { Remove-Item $novo -Force -ErrorAction SilentlyContinue; throw 'Nao foi possivel baixar o Caddy com o modulo do Cloudflare. Confira a internet deste servidor e rode de novo.' }
      # o mesmo caddy.exe roda o HTTPS e a API de pedidos: para os dois para trocar
      $svcApi = Get-Service LietoApi -ErrorAction SilentlyContinue; $apiLigada = $svcApi -and $svcApi.Status -eq 'Running'
      if ($apiLigada) { Stop-Service LietoApi -Force }
      if (Get-Service LietoHttps -ErrorAction SilentlyContinue) { Stop-Service LietoHttps -Force }
      Start-Sleep 2
      Move-Item $caddy (Join-Path $PSScriptRoot 'caddy-sem-cloudflare.exe') -Force
      Move-Item $novo $caddy -Force
      if ($apiLigada) { Start-Service LietoApi }
      Write-Host 'Caddy com Cloudflare instalado.'
    }
    if (-not $Cliente -and $cf) { $Cliente = $cf.cliente }
    if (-not $Cliente) { do { $Cliente = (Read-Host "Nome do cliente no endereco (so letras, numeros e -; ex.: minas)").Trim().ToLower() } until ($Cliente -match '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$') }
    if ($Cliente -notmatch '^[a-z0-9]([a-z0-9-]{0,30}[a-z0-9])?$') { throw "Nome invalido: $Cliente" }
    $token = if ($cf) { $cf.token } else { (Read-Host 'Chave (token) do Cloudflare').Trim() }
    if (-not $token) { throw 'Sem a chave do Cloudflare.' }
    $host_ = "$Cliente.$Dominio"

    # registro no DNS: nome -> IP interno, sem a nuvem laranja (o Cloudflare nao alcanca IP interno)
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    $h = @{ Authorization = "Bearer $token" }; $api = 'https://api.cloudflare.com/client/v4'
    try { $z = Invoke-RestMethod -Headers $h -Uri "$api/zones?name=$Zona" } catch { throw "O Cloudflare recusou a chave ($($_.Exception.Message)). Confira o token: modelo 'Edit zone DNS', zona $Zona." }
    if (-not $z.result.Count) { throw "A chave nao enxerga a zona $Zona. No token, em Zone Resources, escolha $Zona." }
    $zid = $z.result[0].id
    $reg = @{ type = 'A'; name = $host_; content = $Ip; ttl = 1; proxied = $false } | ConvertTo-Json
    $ja = (Invoke-RestMethod -Headers $h -Uri "$api/zones/$zid/dns_records?type=A&name=$host_").result
    try {
      if ($ja.Count) { Invoke-RestMethod -Headers $h -Method Put -ContentType 'application/json' -Uri "$api/zones/$zid/dns_records/$($ja[0].id)" -Body $reg | Out-Null }
      else { Invoke-RestMethod -Headers $h -Method Post -ContentType 'application/json' -Uri "$api/zones/$zid/dns_records" -Body $reg | Out-Null }
    } catch { throw "Nao foi possivel gravar $host_ no DNS ($($_.Exception.Message)). O token precisa de permissao DNS Edit." }
    Write-Host "DNS: $host_ -> $Ip"
    [IO.File]::WriteAllText($cfArq, (@{ cliente = $Cliente; token = $token } | ConvertTo-Json), (New-Object Text.UTF8Encoding $false))
  }

  if (Get-Service LietoHttps -ErrorAction SilentlyContinue) { Stop-Service LietoHttps -Force; & sc.exe delete LietoHttps | Out-Null; Start-Sleep 2 }
  # 443/80 podem estar com outro programa: usa a proxima livre
  function Get-PortaLivre([int[]]$portas) { foreach ($x in $portas) { if (-not (Get-NetTCPConnection -State Listen -LocalPort $x -ErrorAction SilentlyContinue)) { return $x } }; throw "Portas $($portas -join ', ') em uso." }
  $ps = Get-PortaLivre 443, 8443, 9443; $ph = Get-PortaLivre 80, 8080, 9080
  $sp = if ($ps -ne 443) { ":$ps" } else { '' }; $hp = if ($ph -ne 80) { ":$ph" } else { '' }
  $d = $dados -replace '\\', '/'; $p = $pub -replace '\\', '/'
  $raiz = Join-Path $dados 'pki\authorities\local\root.crt'

  if ($comDominio) {
    # Caddyfile com a chave: fica dentro de "dados" (protegida). Coletores que ja tinham o certificado proprio continuam
    # funcionando pelo IP ate passarem para o endereco novo.
    $conf = Join-Path $dados 'Caddyfile'
    $antigo = Test-Path $raiz
    $texto = @"
{
	admin off
	skip_install_trust
	auto_https disable_redirects
	storage file_system "$d"
	$(if ($antigo) { "default_sni $Ip" })
	log {
		output file "$d/caddy.log" {
			roll_size 5MiB
			roll_keep 3
		}
	}
}
https://$host_$sp {
	tls {
		dns cloudflare $token
		resolvers 1.1.1.1 8.8.8.8
	}
	reverse_proxy 127.0.0.1:3090
}
$(if ($antigo) { "https://$Ip$sp {`n`ttls internal`n`treverse_proxy 127.0.0.1:3090`n}" })
http://$Ip$hp, http://$host_$hp {
	redir https://$host_$sp{uri}
}
"@
    $us = "https://$host_$sp"
  } else {
    $conf = Join-Path $PSScriptRoot 'Caddyfile'
    $texto = @"
{
	admin off
	skip_install_trust
	auto_https disable_redirects
	storage file_system "$d"
	default_sni $Ip
}
https://$Ip$sp {
	tls internal
	reverse_proxy 127.0.0.1:3090
}
http://$Ip$hp {
	handle /lieto.crt {
		root * "$p"
		header Content-Type application/x-x509-ca-cert
		file_server
	}
	handle {
		redir https://$Ip$sp{uri}
	}
}
"@
    $us = "https://$Ip$sp"
  }
  $velho = Join-Path $PSScriptRoot 'Caddyfile'
  if ($comDominio -and (Test-Path $velho)) { Remove-Item $velho -Force } # o do modo sem dominio nao vale mais
  [IO.File]::WriteAllText($conf, ($texto -replace "`r", ''), (New-Object Text.UTF8Encoding $false))
  # o Caddy escreve avisos no canal de erro: nao e falha, quem decide e o codigo de saida
  $ErrorActionPreference = 'Continue'
  $saida = & $caddy validate --config $conf --adapter caddyfile 2>&1 | Out-String
  $ruim = $LASTEXITCODE; $ErrorActionPreference = 'Stop'
  if ($ruim) { throw "Configuracao invalida: $($saida -replace [regex]::Escape("$token"), '***')" }

  New-Service -Name LietoHttps -DisplayName 'Lieto HTTPS (Caddy)' -StartupType Automatic -BinaryPathName "`"$caddy`" run --config `"$conf`" --adapter caddyfile" | Out-Null
  Get-NetFirewallRule -DisplayName 'Lieto HTTPS' -ErrorAction SilentlyContinue | Remove-NetFirewallRule -ErrorAction Stop
  New-NetFirewallRule -DisplayName 'Lieto HTTPS' -Direction Inbound -Action Allow -Protocol TCP -LocalPort $ph, $ps -RemoteAddress LocalSubnet -ErrorAction Stop | Out-Null
  Start-Service LietoHttps

  if ($comDominio) {
    # o certificado sai em ate 1-2 minutos (o Let's Encrypt confere o DNS)
    Write-Host 'Pedindo o certificado ao Let''s Encrypt (ate 2 minutos)...'
    $ok = $false
    for ($i = 0; $i -lt 40 -and -not $ok; $i++) {
      Start-Sleep 3
      # pergunta a este proprio servidor pelo nome novo, sem depender do DNS da rede (curl do Windows confere o certificado)
      $ErrorActionPreference = 'Continue'
      $ultimo = & curl.exe -s -o NUL -w '%{http_code}' --max-time 5 --resolve "${host_}:${ps}:127.0.0.1" "$us/api/info" 2>&1 | Out-String
      $ErrorActionPreference = 'Stop'
      if ($LASTEXITCODE -eq 0 -and $ultimo.Trim() -eq '200') { $ok = $true } else { $ultimo = "curl $LASTEXITCODE $($ultimo.Trim())" }
    }
    if (-not $ok) { throw "O certificado ainda nao saiu ($ultimo). Veja $d/caddy.log. Se for so demora, abra $us/coletor daqui a pouco." }
    # o roteador pode recusar nome publico apontando para IP interno ("DNS rebinding"): os coletores nao achariam o servidor
    try { $r = @(Resolve-DnsName $host_ -Type A -ErrorAction Stop | Where-Object { $_.IPAddress }) } catch { $r = @() }
    if (-not ($r | Where-Object { $_.IPAddress -eq $Ip })) { Write-Warning "A rede desta empresa nao resolveu $host_ para $Ip. Teste no coletor; se nao abrir, libere o nome na protecao contra DNS rebinding do roteador." }
    Write-Host ''; Write-Host 'HTTPS pronto.' -ForegroundColor Green
    Write-Host "  Nos coletores, abra: $us/coletor  (e toque em Instalar)"
    Write-Host '  Nada de certificado para instalar.'
  } else {
    for ($i = 0; $i -lt 30 -and -not (Test-Path $raiz); $i++) { Start-Sleep 1 }
    if (-not (Test-Path $raiz)) { throw 'O certificado nao foi criado. Veja o servico LietoHttps.' }
    Copy-Item $raiz (Join-Path $pub 'lieto.crt') -Force
    Write-Host ''; Write-Host 'HTTPS pronto.' -ForegroundColor Green
    Write-Host "  Certificado para os coletores: http://$Ip$hp/lieto.crt"
    Write-Host "  Sistema: $us/coletor"
  }
} catch { Write-Host "ERRO: $($_.Exception.Message)" -ForegroundColor Red }
if (-not $SemPausa) { Read-Host 'Enter para fechar' }
