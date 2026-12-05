// Catálogo de otimizações do Shiin.
// Cada item: id, cat, title, desc, apply (PowerShell), undo (PowerShell, opcional), safe (entra no "Otimizar tudo").

const SYSPROF = 'HKLM:\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion\\Multimedia\\SystemProfile';
const GAMES = SYSPROF + '\\Tasks\\Games';

const setReg = (path, name, value, type = 'DWord') =>
  `if(!(Test-Path '${path}')){New-Item -Path '${path}' -Force | Out-Null}; Set-ItemProperty -Path '${path}' -Name '${name}' -Value ${typeof value === 'string' ? `'${value}'` : value} -Type ${type} -Force; Write-Output 'OK ${name} = ${value}'`;
const delReg = (path, name) =>
  `Remove-ItemProperty -Path '${path}' -Name '${name}' -ErrorAction SilentlyContinue; Write-Output 'Removido ${name}'`;

const SPI_MOUSE = `
Add-Type -Namespace Shiin -Name Spi -MemberDefinition '[DllImport("user32.dll")] public static extern bool SystemParametersInfo(uint a, uint b, int[] c, uint d);' -ErrorAction SilentlyContinue
`;

const catalog = [
  // ───────── LIMPEZA ─────────
  {
    id: 'ram', cat: 'limpeza', safe: true,
    title: 'Liberar memória RAM',
    desc: 'Esvazia a memória ociosa de todos os programas abertos.',
    apply: `
Add-Type -Namespace Shiin -Name Mem -MemberDefinition '[DllImport("psapi.dll")] public static extern bool EmptyWorkingSet(System.IntPtr h);' -ErrorAction SilentlyContinue
$antes = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory
$n=0; Get-Process | ForEach-Object { try { if([Shiin.Mem]::EmptyWorkingSet($_.Handle)){$n++} } catch {} }
Start-Sleep -Milliseconds 800
$depois = (Get-CimInstance Win32_OperatingSystem).FreePhysicalMemory
Write-Output ("Processos otimizados: $n | RAM liberada: {0:N0} MB" -f (($depois-$antes)/1024))`
  },
  {
    id: 'temp', cat: 'limpeza', safe: true,
    title: 'Limpar arquivos temporários',
    desc: 'Apaga a pasta TEMP do usuário e do Windows.',
    apply: `
$total=0
foreach($p in @($env:TEMP, "$env:WINDIR\\Temp")){
  Get-ChildItem $p -Recurse -Force -ErrorAction SilentlyContinue | ForEach-Object {
    try { if(-not $_.PSIsContainer){$total+=$_.Length}; Remove-Item $_.FullName -Force -Recurse -ErrorAction Stop } catch {}
  }
}
Write-Output ("Liberado: {0:N1} MB" -f ($total/1MB))`
  },
  {
    id: 'cache', cat: 'limpeza', safe: true,
    title: 'Limpar cache (navegadores, miniaturas, Windows Update)',
    desc: 'Cache do Chrome/Edge/Opera, miniaturas e downloads velhos do Windows Update.',
    apply: `
$total=0
$dirs=@(
 "$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\Cache",
 "$env:LOCALAPPDATA\\Google\\Chrome\\User Data\\*\\Code Cache",
 "$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\Cache",
 "$env:LOCALAPPDATA\\Microsoft\\Edge\\User Data\\*\\Code Cache",
 "$env:APPDATA\\Opera Software\\Opera GX Stable\\Cache",
 "$env:LOCALAPPDATA\\Microsoft\\Windows\\Explorer\\thumbcache_*.db",
 "$env:LOCALAPPDATA\\D3DSCache",
 "$env:LOCALAPPDATA\\NVIDIA\\DXCache"
)
foreach($d in $dirs){ Get-Item $d -Force -ErrorAction SilentlyContinue | ForEach-Object {
  Get-ChildItem $_.FullName -Recurse -Force -File -ErrorAction SilentlyContinue | ForEach-Object { try{$s=$_.Length; Remove-Item $_.FullName -Force -ErrorAction Stop; $total+=$s}catch{} }
  if(-not $_.PSIsContainer){ try{$s=$_.Length; Remove-Item $_.FullName -Force -ErrorAction Stop; $total+=$s}catch{} }
}}
Stop-Service wuauserv -Force -ErrorAction SilentlyContinue
Get-ChildItem "$env:WINDIR\\SoftwareDistribution\\Download" -Recurse -Force -File -ErrorAction SilentlyContinue | ForEach-Object { try{$s=$_.Length; Remove-Item $_.FullName -Force -ErrorAction Stop; $total+=$s}catch{} }
Start-Service wuauserv -ErrorAction SilentlyContinue
Write-Output ("Cache liberado: {0:N1} MB" -f ($total/1MB))`
  },
  {
    id: 'lixeira', cat: 'limpeza', safe: false,
    title: 'Esvaziar Lixeira',
    desc: 'Apaga de vez tudo que está na Lixeira.',
    apply: `Clear-RecycleBin -Force -ErrorAction SilentlyContinue; Write-Output 'Lixeira vazia'`
  },
  {
    id: 'flushdns', cat: 'limpeza', safe: true,
    title: 'Limpar cache de DNS',
    desc: 'Resolve sites que não abrem ou abrem lento.',
    apply: `ipconfig /flushdns`
  },
  {
    id: 'dism', cat: 'limpeza', safe: false,
    title: 'Limpeza profunda do Windows (componentes)',
    desc: 'Remove versões antigas de atualizações. Pode levar vários minutos.',
    apply: `Dism.exe /Online /Cleanup-Image /StartComponentCleanup`
  },

  // ───────── DISCOS ─────────
  {
    id: 'saude', cat: 'discos', safe: true, noBackup: true,
    title: 'Ver saúde dos discos (SSD / HD / NVMe)',
    desc: 'Mostra tipo, saúde, temperatura e desgaste de cada disco.',
    apply: `
Get-PhysicalDisk | ForEach-Object {
  $r = $_ | Get-StorageReliabilityCounter -ErrorAction SilentlyContinue
  $tipo = if($_.MediaType -eq 'SSD'){ if($_.BusType -eq 'NVMe'){'SSD NVMe'} else {'SSD'} } elseif($_.MediaType -eq 'HDD'){'HD'} else {"$($_.MediaType) / $($_.BusType)"}
  Write-Output ("[{0}] {1} | {2:N0} GB | Saúde: {3} | Temp: {4} | Desgaste: {5} | Horas ligado: {6}" -f $tipo, $_.FriendlyName, ($_.Size/1GB), $_.HealthStatus, $(if($r.Temperature){"$($r.Temperature) °C"}else{'n/d'}), $(if($r.Wear -ne $null){"$($r.Wear)%"}else{'n/d'}), $(if($r.PowerOnHours){$r.PowerOnHours}else{'n/d'}))
}`
  },
  {
    id: 'scan', cat: 'discos', safe: true,
    title: 'Verificar erros nos discos',
    desc: 'Verificação online (sem reiniciar) em todas as partições.',
    apply: `
Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | ForEach-Object {
  $res = Repair-Volume -DriveLetter $_.DriveLetter -Scan -ErrorAction SilentlyContinue
  Write-Output ("Disco {0}: {1}" -f $_.DriveLetter, $(if($res){$res}else{'verificado'}))
}`
  },
  {
    id: 'trim', cat: 'discos', safe: true,
    title: 'Otimizar discos (TRIM no SSD / Desfragmentar HD)',
    desc: 'O Windows escolhe sozinho: TRIM para SSD, desfragmentação para HD.',
    apply: `
Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -eq 'Fixed' } | ForEach-Object {
  Write-Output "Otimizando $($_.DriveLetter):..."
  Optimize-Volume -DriveLetter $_.DriveLetter -ErrorAction SilentlyContinue
  Write-Output "Disco $($_.DriveLetter): pronto"
}`
  },
  {
    id: 'sfc', cat: 'discos', safe: false,
    title: 'Reparar arquivos do Windows (SFC + DISM)',
    desc: 'Corrige arquivos do sistema corrompidos. Demora de 10 a 30 min.',
    apply: `Dism.exe /Online /Cleanup-Image /RestoreHealth; sfc /scannow`
  },

  // ───────── DESEMPENHO (regedit / services / msconfig / gpedit) ─────────
  {
    id: 'energia', cat: 'desempenho', safe: true,
    title: 'Plano de energia: Desempenho Máximo',
    desc: 'Ativa o plano "Ultimate Performance" escondido do Windows.',
    apply: `
$g='e9a42b02-d5df-448d-aa00-03f14749eb61'
$out = powercfg -duplicatescheme $g 2>&1
$id = ([regex]'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}').Matches($out) | Select-Object -Last 1
if($id){ powercfg -setactive $id.Value; Write-Output "Plano Desempenho Máximo ativo" } else { powercfg -setactive 8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c; Write-Output 'Plano Alto Desempenho ativo' }`,
    undo: `powercfg -setactive 381b4222-f694-41f0-9685-ff5bb260df2e; Write-Output 'Plano Equilibrado restaurado'`
  },
  {
    id: 'gamemode', cat: 'desempenho', safe: true,
    title: 'Modo de Jogo ligado + Game DVR desligado',
    desc: 'Tira a gravação em segundo plano do Xbox, que pesa nos jogos.',
    apply: [setReg('HKCU:\\Software\\Microsoft\\GameBar', 'AutoGameModeEnabled', 1), setReg('HKCU:\\System\\GameConfigStore', 'GameDVR_Enabled', 0), setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', 'AppCaptureEnabled', 0), setReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR', 'AllowGameDVR', 0)].join('\n'),
    undo: [setReg('HKCU:\\System\\GameConfigStore', 'GameDVR_Enabled', 1), setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\GameDVR', 'AppCaptureEnabled', 1), delReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\GameDVR', 'AllowGameDVR')].join('\n')
  },
  {
    id: 'prioridade', cat: 'desempenho', safe: true,
    title: 'Prioridade máxima para jogos (regedit)',
    desc: 'Dá mais CPU e GPU para jogos e menos para tarefas de fundo.',
    apply: [setReg(SYSPROF, 'SystemResponsiveness', 10), setReg(GAMES, 'GPU Priority', 8), setReg(GAMES, 'Priority', 6), setReg(GAMES, 'Scheduling Category', 'High', 'String'), setReg(GAMES, 'SFIO Priority', 'High', 'String')].join('\n'),
    undo: [setReg(SYSPROF, 'SystemResponsiveness', 20), setReg(GAMES, 'Priority', 2), setReg(GAMES, 'Scheduling Category', 'Medium', 'String'), setReg(GAMES, 'SFIO Priority', 'Normal', 'String')].join('\n')
  },
  {
    id: 'gpusched', cat: 'desempenho', safe: false,
    title: 'Agendamento de GPU acelerado por hardware',
    desc: 'Reduz latência em placas NVIDIA/AMD recentes. Precisa reiniciar.',
    apply: setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', 'HwSchMode', 2),
    undo: setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Control\\GraphicsDrivers', 'HwSchMode', 1)
  },
  {
    id: 'visual', cat: 'desempenho', safe: false,
    title: 'Efeitos visuais leves',
    desc: 'Tira animações e sombras do Windows. Vale após sair e entrar de novo.',
    apply: [setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', 'VisualFXSetting', 2), setReg('HKCU:\\Control Panel\\Desktop', 'MenuShowDelay', '0', 'String')].join('\n'),
    undo: [setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\VisualEffects', 'VisualFXSetting', 0), setReg('HKCU:\\Control Panel\\Desktop', 'MenuShowDelay', '400', 'String')].join('\n')
  },
  {
    id: 'bgapps', cat: 'desempenho', safe: true,
    title: 'Bloquear apps em segundo plano (msconfig)',
    desc: 'Apps da Microsoft Store param de rodar escondidos.',
    apply: setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications', 'GlobalUserDisabled', 1),
    undo: setReg('HKCU:\\Software\\Microsoft\\Windows\\CurrentVersion\\BackgroundAccessApplications', 'GlobalUserDisabled', 0)
  },
  {
    id: 'servicos', cat: 'desempenho', safe: true,
    title: 'Desativar serviços inúteis (services.msc)',
    desc: 'Telemetria, Mapas, Fax, Demo de loja, Xbox (se não usa).',
    apply: `
foreach($s in 'DiagTrack','dmwappushservice','MapsBroker','Fax','RetailDemo','WerSvc'){
  $sv = Get-Service $s -ErrorAction SilentlyContinue
  if($sv){ Stop-Service $s -Force -ErrorAction SilentlyContinue; Set-Service $s -StartupType Disabled -ErrorAction SilentlyContinue; Write-Output "Desativado: $s" }
}`,
    undo: `
$def=@{DiagTrack='Automatic';dmwappushservice='Manual';MapsBroker='Automatic';Fax='Manual';RetailDemo='Manual';WerSvc='Manual'}
foreach($k in $def.Keys){ Set-Service $k -StartupType $def[$k] -ErrorAction SilentlyContinue; Write-Output "Restaurado: $k" }`
  },
  {
    id: 'telemetria', cat: 'desempenho', safe: true,
    title: 'Reduzir telemetria (gpedit)',
    desc: 'Política de grupo para o Windows mandar menos dados.',
    apply: [setReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', 'AllowTelemetry', 0), setReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', 'DisableWindowsConsumerFeatures', 1)].join('\n'),
    undo: [delReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\DataCollection', 'AllowTelemetry'), delReg('HKLM:\\SOFTWARE\\Policies\\Microsoft\\Windows\\CloudContent', 'DisableWindowsConsumerFeatures')].join('\n')
  },
  {
    id: 'startup', cat: 'desempenho', safe: false,
    title: 'Ver programas que iniciam com o Windows',
    desc: 'Lista o que abre sozinho ao ligar o PC.',
    apply: `Get-CimInstance Win32_StartupCommand | ForEach-Object { Write-Output ("{0}  →  {1}" -f $_.Name, $_.Command) }; Write-Output ''; Write-Output 'Para desligar algum: Gerenciador de Tarefas > Aplicativos de inicialização.'`
  },

  // ───────── INPUT LAG ─────────
  {
    id: 'mouse', cat: 'input', safe: true,
    title: 'Mouse sem aceleração (mira 1:1)',
    desc: 'Desliga o "Aumentar precisão do ponteiro".',
    apply: [setReg('HKCU:\\Control Panel\\Mouse', 'MouseSpeed', '0', 'String'), setReg('HKCU:\\Control Panel\\Mouse', 'MouseThreshold1', '0', 'String'), setReg('HKCU:\\Control Panel\\Mouse', 'MouseThreshold2', '0', 'String'), SPI_MOUSE + `[Shiin.Spi]::SystemParametersInfo(4,0,@(0,0,0),3) | Out-Null; Write-Output 'Aplicado na hora'`].join('\n'),
    undo: [setReg('HKCU:\\Control Panel\\Mouse', 'MouseSpeed', '1', 'String'), setReg('HKCU:\\Control Panel\\Mouse', 'MouseThreshold1', '6', 'String'), setReg('HKCU:\\Control Panel\\Mouse', 'MouseThreshold2', '10', 'String'), SPI_MOUSE + `[Shiin.Spi]::SystemParametersInfo(4,0,@(6,10,1),3) | Out-Null`].join('\n')
  },
  {
    id: 'mousebuffer', cat: 'input', safe: true,
    title: 'Resposta mais rápida do mouse e teclado (buffer)',
    desc: 'Diminui a fila de entrada dos drivers de mouse e teclado. Precisa reiniciar.',
    apply: [setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Services\\mouclass\\Parameters', 'MouseDataQueueSize', 32), setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Services\\kbdclass\\Parameters', 'KeyboardDataQueueSize', 32)].join('\n'),
    undo: [setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Services\\mouclass\\Parameters', 'MouseDataQueueSize', 100), setReg('HKLM:\\SYSTEM\\CurrentControlSet\\Services\\kbdclass\\Parameters', 'KeyboardDataQueueSize', 100)].join('\n')
  },
  {
    id: 'teclado', cat: 'input', safe: true,
    title: 'Teclado com repetição mais rápida',
    desc: 'Menor atraso para repetir tecla segurada.',
    apply: [setReg('HKCU:\\Control Panel\\Keyboard', 'KeyboardDelay', '0', 'String'), setReg('HKCU:\\Control Panel\\Keyboard', 'KeyboardSpeed', '31', 'String'), setReg('HKCU:\\Control Panel\\Accessibility\\StickyKeys', 'Flags', '506', 'String')].join('\n'),
    undo: [setReg('HKCU:\\Control Panel\\Keyboard', 'KeyboardDelay', '1', 'String'), setReg('HKCU:\\Control Panel\\Accessibility\\StickyKeys', 'Flags', '510', 'String')].join('\n')
  },
  {
    id: 'timer', cat: 'input', safe: false,
    title: 'Timer do sistema mais estável (bcdedit)',
    desc: 'Desliga o "dynamic tick", reduz micro-travadas. Precisa reiniciar.',
    apply: `bcdedit /set disabledynamictick yes`,
    undo: `bcdedit /deletevalue disabledynamictick`
  },

  // ───────── REDE / PING ─────────
  {
    id: 'nagle', cat: 'rede', safe: true,
    title: 'Desligar algoritmo de Nagle (menos ping em jogos)',
    desc: 'Pacotes saem na hora, sem esperar acumular.',
    apply: `
Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' | ForEach-Object {
  Set-ItemProperty $_.PSPath -Name TcpAckFrequency -Value 1 -Type DWord -Force
  Set-ItemProperty $_.PSPath -Name TCPNoDelay -Value 1 -Type DWord -Force
}
Write-Output 'Nagle desligado em todas as placas de rede'`,
    undo: `
Get-ChildItem 'HKLM:\\SYSTEM\\CurrentControlSet\\Services\\Tcpip\\Parameters\\Interfaces' | ForEach-Object {
  Remove-ItemProperty $_.PSPath -Name TcpAckFrequency -ErrorAction SilentlyContinue
  Remove-ItemProperty $_.PSPath -Name TCPNoDelay -ErrorAction SilentlyContinue
}
Write-Output 'Nagle restaurado'`
  },
  {
    id: 'throttle', cat: 'rede', safe: true,
    title: 'Tirar limite de rede do Windows',
    desc: 'Desliga o "Network Throttling" que segura a rede durante mídia.',
    apply: setReg(SYSPROF, 'NetworkThrottlingIndex', -1),
    undo: setReg(SYSPROF, 'NetworkThrottlingIndex', 10)
  },
  {
    id: 'tcp', cat: 'rede', safe: true,
    title: 'Ajustes de TCP para jogos',
    desc: 'Autotuning normal, sem heurísticas e RSS ligado.',
    apply: `netsh int tcp set global autotuninglevel=normal; netsh int tcp set heuristics disabled; netsh int tcp set global rss=enabled; netsh int tcp set global ecncapability=disabled; Write-Output 'TCP ajustado'`,
    undo: `netsh int tcp set heuristics enabled; netsh int tcp set global ecncapability=default; Write-Output 'TCP restaurado'`
  },
  {
    id: 'pingtest', cat: 'rede', safe: false,
    title: 'Testar ping',
    desc: 'Mede ping e oscilação (jitter) até Google e Cloudflare.',
    apply: `
foreach($h in '8.8.8.8','1.1.1.1'){
  $r = Test-Connection $h -Count 10 -ErrorAction SilentlyContinue
  if($r){ $t = $r | ForEach-Object { if($_.ResponseTime -ne $null){$_.ResponseTime}else{$_.Latency} }
    $m = ($t | Measure-Object -Average -Minimum -Maximum)
    Write-Output ("{0}: média {1:N0} ms | min {2} | max {3} | jitter {4} ms | perda {5}%" -f $h,$m.Average,$m.Minimum,$m.Maximum,($m.Maximum-$m.Minimum),(10-$r.Count)*10)
  } else { Write-Output "$h sem resposta" }
}`
  },
  {
    id: 'dnstest', cat: 'rede', safe: false,
    title: 'Testar DNS mais rápido',
    desc: 'Compara Cloudflare, Google, Quad9, OpenDNS e o seu DNS atual.',
    apply: `
New-Item -ItemType Directory -Force "$env:APPDATA\\Shiin" | Out-Null
$list=[ordered]@{'Cloudflare'='1.1.1.1';'Google'='8.8.8.8';'Quad9'='9.9.9.9';'OpenDNS'='208.67.222.222'}
$sites='google.com','youtube.com','tiktok.com','steampowered.com','riotgames.com'
$res=@()
foreach($k in $list.Keys){
  $t=0; foreach($s in $sites){ $sw=[Diagnostics.Stopwatch]::StartNew(); try{Resolve-DnsName $s -Server $list[$k] -DnsOnly -NoHostsFile -QuickTimeout -ErrorAction Stop|Out-Null}catch{$t+=500}; $t+=$sw.ElapsedMilliseconds }
  $res += [pscustomobject]@{Nome=$k;IP=$list[$k];Media=[math]::Round($t/$sites.Count)}
}
$res | Sort-Object Media | ForEach-Object { Write-Output ("{0,-11} {1,-16} {2} ms" -f $_.Nome,$_.IP,$_.Media) }
$best = ($res | Sort-Object Media | Select-Object -First 1)
Write-Output ''; Write-Output "MAIS RÁPIDO: $($best.Nome) ($($best.IP))"
Set-Content -Path "$env:APPDATA\\Shiin\\bestdns.txt" -Value $best.IP -Force`
  },
  {
    id: 'dnsapply', cat: 'rede', safe: false,
    title: 'Aplicar o DNS mais rápido',
    desc: 'Usa o vencedor do teste (rode o teste antes).',
    apply: `
$f="$env:APPDATA\\Shiin\\bestdns.txt"; if(!(Test-Path $f)){ Write-Output 'Rode primeiro o "Testar DNS mais rápido".'; return }
$ip=(Get-Content $f).Trim()
$pares=@{'1.1.1.1'='1.0.0.1';'8.8.8.8'='8.8.4.4';'9.9.9.9'='149.112.112.112';'208.67.222.222'='208.67.220.220'}
Get-NetAdapter | Where-Object Status -eq 'Up' | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ServerAddresses @($ip,$pares[$ip]); Write-Output "DNS $ip aplicado em $($_.Name)" }
ipconfig /flushdns | Out-Null`,
    undo: `Get-NetAdapter | ForEach-Object { Set-DnsClientServerAddress -InterfaceIndex $_.ifIndex -ResetServerAddresses -ErrorAction SilentlyContinue }; Write-Output 'DNS automático (do provedor) restaurado'`
  },
  {
    id: 'netreset', cat: 'rede', safe: false,
    title: 'Reparar rede (Winsock / IP)',
    desc: 'Para internet com problema. Precisa reiniciar.',
    apply: `netsh winsock reset; netsh int ip reset; ipconfig /release; ipconfig /renew; ipconfig /flushdns`
  },
  // Diagnóstico somente de leitura: não altera serviços, políticas ou registro.
  {
    id: 'diagnostico_recursos', cat: 'diagnostico', safe: false, noBackup: true,
    title: 'Analisar memória e processos',
    desc: 'Mostra memória disponível e os processos que mais usam memória. Não fecha programas.',
    apply: `
$ErrorActionPreference='Stop'
try {
 $os=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
 Write-Output ("Memória total: {0:N1} GB | Livre: {1:N1} GB" -f ($os.TotalVisibleMemorySize/1MB),($os.FreePhysicalMemory/1MB))
 Write-Output 'Processos com maior uso de memória:'
 Get-Process -ErrorAction Stop | Sort-Object WorkingSet64 -Descending | Select-Object -First 10 | ForEach-Object { Write-Output ("{0} (PID {1}): {2:N0} MB" -f $_.ProcessName,$_.Id,($_.WorkingSet64/1MB)) }
} catch { Write-Output ("Falha ao consultar recursos: {0}" -f $_.Exception.Message); exit 1 }`
  },
  {
    id: 'diagnostico_windows', cat: 'diagnostico', safe: false, noBackup: true,
    title: 'Verificar Windows e reinicialização',
    desc: 'Mostra versão do Windows, estado do serviço de atualização e sinais comuns de reinício pendente.',
    apply: `
$ErrorActionPreference='Stop'
try {
 $os=Get-CimInstance Win32_OperatingSystem -ErrorAction Stop
 Write-Output ("Windows: {0} | Versão: {1} | Build: {2}" -f $os.Caption,$os.Version,$os.BuildNumber)
 $service=Get-Service wuauserv -ErrorAction SilentlyContinue
 if($service){ Write-Output ("Serviço Windows Update: {0} (parado não significa desativado)" -f $service.Status) } else { Write-Output 'Serviço Windows Update não disponível.' }
 $paths=@('HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\WindowsUpdate\\Auto Update\\RebootRequired','HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Component Based Servicing\\RebootPending')
 $pending=@($paths | Where-Object { Test-Path $_ }).Count -gt 0
 Write-Output ("Sinais comuns de reinicialização pendente: {0}. Outros motivos podem não aparecer aqui." -f $(if($pending){'sim'}else{'não identificados'}))
 Write-Output 'Esta consulta não verifica se existem atualizações disponíveis.'
} catch { Write-Output ("Falha ao consultar Windows: {0}" -f $_.Exception.Message); exit 1 }`
  },
  {
    id: 'gpu_info', cat: 'gpu', safe: false, noBackup: true,
    title: 'Ver placa de vídeo e driver',
    desc: 'Mostra as placas detectadas, versão e data do driver e códigos de erro informados pelo Windows.',
    apply: `
$ErrorActionPreference='Stop'
try {
 $items=@(Get-CimInstance Win32_VideoController -ErrorAction Stop)
 if($items.Count -eq 0){ Write-Output 'Nenhuma placa de vídeo identificada pelo Windows.' }
 foreach($g in $items){ Write-Output ("Placa: {0} | Driver: {1} | Data: {2} | Código de dispositivo: {3}" -f $g.Name,$g.DriverVersion,$g.DriverDate,$g.ConfigManagerErrorCode) }
 Write-Output 'O código 0 significa que o Windows não reportou erro; isso não testa a placa nem confirma que o driver está atualizado.'
} catch { Write-Output ("Não foi possível consultar as placas: {0}" -f $_.Exception.Message); exit 1 }`
  },
  // Segurança: usa o antivírus já instalado no Windows, sem enviar arquivos a terceiros.
  {
    id: 'defender_status', cat: 'seguranca', safe: false, noBackup: true,
    title: 'Verificar proteção do Microsoft Defender',
    desc: 'Mostra estado da proteção, versão das assinaturas e data da última verificação.',
    apply: `
$ErrorActionPreference='Stop'
if(-not (Get-Command Get-MpComputerStatus -ErrorAction SilentlyContinue)){ Write-Output 'Microsoft Defender indisponível neste PC.'; exit 1 }
try {
 $s=Get-MpComputerStatus -ErrorAction Stop
 Write-Output ("Antivírus habilitado: {0} | Proteção em tempo real: {1} | Modo: {2}" -f $s.AntivirusEnabled,$s.RealTimeProtectionEnabled,$s.AMRunningMode)
 Write-Output ("Assinaturas: {0} | Atualizadas: {1}" -f $s.AntivirusSignatureVersion,$s.AntivirusSignatureLastUpdated)
 Write-Output ("Última verificação rápida: {0} | Completa: {1}" -f $s.QuickScanEndTime,$s.FullScanEndTime)
} catch { Write-Output ("Não foi possível consultar o Defender: {0}" -f $_.Exception.Message); exit 1 }`
  },
  {
    id: 'defender_threats', cat: 'seguranca', safe: false, noBackup: true,
    title: 'Ver ameaças registradas pelo Defender',
    desc: 'Exibe detecções registradas e caminhos disponíveis; histórico pode incluir ameaças antigas.',
    apply: `
$ErrorActionPreference='Stop'
if(-not (Get-Command Get-MpThreatDetection -ErrorAction SilentlyContinue)){ Write-Output 'Histórico do Defender indisponível neste PC.'; exit 1 }
try {
 $items=@(Get-MpThreatDetection -ErrorAction Stop)
 $known=@{}; if(Get-Command Get-MpThreat -ErrorAction SilentlyContinue){ foreach($threat in @(Get-MpThreat -ErrorAction SilentlyContinue)){ $known[[string]$threat.ThreatID]=$threat.ThreatName } }
 if($items.Count -eq 0){ Write-Output 'Nenhuma detecção no histórico disponível. Isso não garante ausência de ameaças.' }
 foreach($item in $items){ Write-Output ("Ameaça: {0} | ID: {1} | Detectada: {2} | Ação concluída: {3} | Estado: {4}" -f $known[[string]$item.ThreatID],$item.ThreatID,$item.InitialDetectionTime,$item.ActionSuccess,$item.ThreatStatusID); foreach($resource in $item.Resources){ Write-Output ("  Local informado: {0}" -f $resource) } }
} catch { Write-Output ("Não foi possível consultar o histórico: {0}" -f $_.Exception.Message); exit 1 }`
  },
  {
    id: 'defender_quick', cat: 'seguranca', safe: false, noBackup: true, confirm: true,
    title: 'Iniciar verificação rápida do Defender',
    desc: 'Solicita uma verificação rápida. O Defender pode colocar ameaças em quarentena conforme suas configurações.',
    apply: `
$ErrorActionPreference='Stop'
if(-not (Get-Command Start-MpScan -ErrorAction SilentlyContinue)){ Write-Output 'Verificação do Defender indisponível neste PC.'; exit 1 }
try { Start-MpScan -ScanType QuickScan -ErrorAction Stop; Write-Output 'Solicitação de verificação rápida concluída. Confira o estado e o histórico no Defender.' }
catch { Write-Output ("Não foi possível iniciar a verificação: {0}" -f $_.Exception.Message); exit 1 }`
  }

];

// Lote conservador: somente diagnóstico de disco, sem alterações automáticas.
module.exports = catalog.map(t => ({ ...t, safe: t.id === 'saude' }));
