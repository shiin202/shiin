param($InputData)
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$WarningPreference = 'SilentlyContinue'

function Part([string]$Name, [scriptblock]$Query) {
    try { $parts[$Name] = @{ ok = $true; value = & $Query } }
    catch { $parts[$Name] = @{ ok = $false; error = $_.Exception.Message } }
}

function Timestamp($Value) {
    if ($Value -is [datetime] -and $Value.Year -gt 2000) { return $Value.ToUniversalTime().ToString('o') }
    return $null
}

function ScanEvents {
    $filter = @{ LogName = 'Microsoft-Windows-Windows Defender/Operational'; Id = @(1000,1001,1002,1005); StartTime = (Get-Date).AddDays(-90) }
    try {
        Get-WinEvent -FilterHashtable $filter -MaxEvents 120 | ForEach-Object {
            $xml = [xml]$_.ToXml()
            $scan = $xml.Event.EventData.Data | Where-Object name -eq 'Scan ID' | Select-Object -First 1
            $kind = $xml.Event.EventData.Data | Where-Object name -eq 'Scan Parameters' | Select-Object -First 1
            [pscustomobject]@{ event = $_.Id; date = Timestamp $_.TimeCreated; record = $_.RecordId; scan = $scan.'#text'; parameters = $kind.'#text' }
        }
    } catch {
        if ($_.FullyQualifiedErrorId -notlike 'NoMatchingEventsFound*') { throw }
    }
}

function Signature([string]$File) {
    if (-not [IO.File]::Exists($File)) { return @{ signature = 'Unavailable' } }
    $sig = Get-AuthenticodeSignature -LiteralPath $File
    $meta = [Diagnostics.FileVersionInfo]::GetVersionInfo($File)
    @{ signature = [string]$sig.Status; signer = $sig.SignerCertificate.Subject; vendor = $meta.CompanyName; hidden = [bool]((Get-Item -LiteralPath $File -Force).Attributes -band [IO.FileAttributes]::Hidden) }
}

function LocalPath([string]$Candidate) {
    if ($Candidate -notmatch '^[A-Za-z]:\\' -or $Candidate.Substring(2).Contains(':')) { throw 'Selecione um caminho local.' }
    $full = [IO.Path]::GetFullPath($Candidate)
    if ($full -cne $Candidate) { throw 'O caminho mudou.' }
    $current = $full
    while ($current) {
        $item = Get-Item -LiteralPath $current -Force
        if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw 'O caminho passa por um atalho, junção ou ponto de montagem.' }
        $current = Split-Path -LiteralPath $current
    }
    $full
}

function RegistryLaunchers {
    foreach ($hive in @('HKCU','HKLM')) {
        foreach ($suffix in @('SOFTWARE\Microsoft\Windows\CurrentVersion\Run','SOFTWARE\Microsoft\Windows\CurrentVersion\RunOnce','SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Run','SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\RunOnce')) {
            $key = "Registry::${hive}\$suffix".Replace('HKCU\','HKEY_CURRENT_USER\').Replace('HKLM\','HKEY_LOCAL_MACHINE\')
            if (Test-Path -LiteralPath $key) {
                $item = Get-Item -LiteralPath $key
                foreach ($name in $item.GetValueNames()) {
                    $value = $item.GetValue($name, '', [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
                    [pscustomobject]@{ category = 'Registro'; name = $name; source = $key; target = ExecutablePart $value; action = if ($hive -eq 'HKCU' -and [string]$item.GetValueKind($name) -in @('String','ExpandString')) { 'run' } }
                }
            }
        }
    }
}

function ExecutablePart($Command) {
    $text = [string]$Command
    if ($text -match '^\s*"([^"\r\n]{1,360})"') { return $matches[1] }
    if ($text -match '^\s*(.{1,350}?\.(?:exe|dll|ps1|cmd|bat|vbs|js|scr|sys|lnk))(?=\s|,|$)') { return $matches[1] }
    if ($text -match '^\s*([^\s]{1,160})') { return $matches[1] }
    return ''
}

function TaskEntry($Task) {
    [pscustomobject]@{ category = 'Tarefa agendada'; name = $Task.TaskName; source = $Task.TaskPath; state = [string]$Task.State;
        target = @($Task.Actions | ForEach-Object Execute) -join ', '; action = if ($Task.TaskPath -notlike '\Microsoft\*' -and $Task.State -ne 'Disabled') { 'task' } }
}

function PublicFirewallRules {
    @(Get-NetFirewallRule -PolicyStore ActiveStore -Enabled True -Direction Inbound -Action Allow | Where-Object { $_.Profile -eq 'Any' -or [string]$_.Profile -match 'Public' } | Select-Object -First 100 DisplayName,Profile,PolicyStoreSourceType)
}

$parts = @{}
switch ($InputData.action) {
  'overview' {
    Part system {
        $os = Get-CimInstance Win32_OperatingSystem
        $principal = [Security.Principal.WindowsPrincipal]::new([Security.Principal.WindowsIdentity]::GetCurrent())
        @{ edition = $os.Caption; version = $os.Version; build = $os.BuildNumber; arch = $os.OSArchitecture;
           elevated = $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator) }
    }
    Part antivirus { @(Get-CimInstance -Namespace root/SecurityCenter2 -ClassName AntiVirusProduct | Select-Object displayName,productState) }
    Part defender {
        $d = Get-MpComputerStatus
        @{ running = $d.AMServiceEnabled; enabled = $d.AntivirusEnabled; mode = $d.AMRunningMode; realtime = $d.RealTimeProtectionEnabled;
           tamper = $d.IsTamperProtected; behavior = $d.BehaviorMonitorEnabled; outdated = $d.DefenderSignaturesOutOfDate;
           signature = $d.AntivirusSignatureVersion; signatureAt = Timestamp $d.AntivirusSignatureLastUpdated;
           quickAt = Timestamp $d.QuickScanEndTime; fullAt = Timestamp $d.FullScanEndTime }
    }
    Part audit {
        $p = Get-MpPreference
        $policyLocations = @('HKLM:\SOFTWARE\Policies\Microsoft\Windows Defender','HKLM:\SOFTWARE\Microsoft\PolicyManager\current\device\Defender')
        $policy = @($policyLocations | ForEach-Object { if (Test-Path -LiteralPath $_) { Get-Item -LiteralPath $_; Get-ChildItem -LiteralPath $_ -Recurse -ErrorAction SilentlyContinue } } | ForEach-Object { foreach ($name in $_.GetValueNames()) { $_.Name + '\' + $name } } | Select-Object -First 100)
        @{ cloud = $p.MAPSReporting; pua = $p.PUAProtection; controlled = $p.EnableControlledFolderAccess; sampleConsent = $p.SubmitSamplesConsent;
           paths = @($p.ExclusionPath | Where-Object { $_ }); extensions = @($p.ExclusionExtension | Where-Object { $_ }); processes = @($p.ExclusionProcess | Where-Object { $_ }); policies = $policy }
    }
    Part firewall { @(Get-NetFirewallProfile -PolicyStore ActiveStore | Select-Object Name,Enabled,DefaultInboundAction,DefaultOutboundAction) }
    Part hardening {
        $uac = Get-ItemProperty -LiteralPath 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Policies\System'
        $digest = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\SecurityProviders\WDigest' -ErrorAction SilentlyContinue
        $rdp = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server'
        $rdpTcp = Get-ItemProperty -LiteralPath 'HKLM:\SYSTEM\CurrentControlSet\Control\Terminal Server\WinStations\RDP-Tcp' -ErrorAction SilentlyContinue
        $patch = Get-HotFix -ErrorAction SilentlyContinue | Where-Object InstalledOn | Sort-Object InstalledOn -Descending | Select-Object -First 1
        @{ uac = if ($null -ne $uac.EnableLUA) { $uac.EnableLUA -eq 1 }; digest = $digest.UseLogonCredential -eq 1;
            desktopRemote = $rdp.fDenyTSConnections -eq 0; remoteNla = if ($null -ne $rdpTcp.UserAuthentication) { $rdpTcp.UserAuthentication -eq 1 };
            hotfix = $patch.HotFixID; hotfixDate = Timestamp $patch.InstalledOn }
    }
    Part threats {
        $names = @{}
        Get-MpThreat | ForEach-Object { $names[[string]$_.ThreatID] = $_ }
        @(Get-MpThreatDetection | Sort-Object InitialDetectionTime -Descending | Select-Object -First 200 | ForEach-Object {
           $entry = $names[[string]$_.ThreatID]
           [pscustomobject]@{ name=$entry.ThreatName; active=$entry.IsActive; severity=$entry.SeverityID; threatId=[string]$_.ThreatID;
               acted=$_.ActionSuccess; date=Timestamp $_.InitialDetectionTime; resources=@($_.Resources | Select-Object -First 20) }
        })
    }
    Part history { @(ScanEvents) }
    Part usb {
        $disks = @(Get-CimInstance Win32_DiskDrive | Where-Object { $_.InterfaceType -eq 'USB' -or $_.PNPDeviceID -like 'USBSTOR*' })
        $letters = @($disks | ForEach-Object { Get-CimAssociatedInstance -InputObject $_ -Association Win32_DiskDriveToDiskPartition } |
            ForEach-Object { Get-CimAssociatedInstance -InputObject $_ -Association Win32_LogicalDiskToPartition } | ForEach-Object DeviceID)
        @(Get-CimInstance Win32_LogicalDisk | Where-Object { $_.DriveType -eq 2 -or $_.DeviceID -in $letters } | Select-Object DeviceID,VolumeName)
    }
  }
  'processes' {
    Part processes {
        $perf = @{}
        Get-CimInstance Win32_PerfFormattedData_PerfProc_Process -ErrorAction SilentlyContinue | ForEach-Object { $perf[[int]$_.IDProcess] = $_ }
        @(Get-CimInstance Win32_Process | Select-Object -First 550 | ForEach-Object {
            $sample = $perf[[int]$_.ProcessId]
            [pscustomobject]@{ id = $_.ProcessId; parent = $_.ParentProcessId; name = $_.Name; path = $_.ExecutablePath;
               cpu = if ($sample) { [Math]::Round([double]$sample.PercentProcessorTime / [Environment]::ProcessorCount,1) };
               ram = [long]$_.WorkingSetSize; created = Timestamp $_.CreationDate }
        })
    }
  }
  'network' {
    Part tcp { @(Get-NetTCPConnection | Select-Object -First 750 LocalAddress,LocalPort,RemoteAddress,RemotePort,State,OwningProcess) }
    Part udp { @(Get-NetUDPEndpoint | Select-Object -First 500 LocalAddress,LocalPort,OwningProcess) }
    Part dns { @(Get-DnsClientServerAddress | Where-Object ServerAddresses | Select-Object InterfaceAlias,ServerAddresses) }
    Part proxy {
        $p = Get-ItemProperty -LiteralPath 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
        $winhttp = (& "$env:SystemRoot\System32\netsh.exe" winhttp show proxy) -join "`n"
        @{ manual = [bool]$p.ProxyEnable; server = ($p.ProxyServer -replace '\S+@','[redigido]@'); auto = if ($p.AutoConfigURL) { ([uri]$p.AutoConfigURL).Host }; winhttp = ($winhttp -replace '\S+@','[redigido]@') }
    }
    Part firewallRules { PublicFirewallRules }
    Part shares { @(Get-SmbShare | Select-Object -First 60 Name,Special) }
    Part remote { @(Get-Service -Name TermService,WinRM,QuickAssist,sshd,RemoteRegistry -ErrorAction SilentlyContinue | Select-Object Name,Status,StartType) }
  }
  'firewallRules' { Part firewallRules { PublicFirewallRules } }
  'persistence' {
    Part autorun { @(RegistryLaunchers) }
    Part startup {
        @(@('Startup','CommonStartup') | ForEach-Object { [Environment]::GetFolderPath($_) } | Where-Object { $_ -and (Test-Path -LiteralPath $_) } | ForEach-Object {
            Get-ChildItem -LiteralPath $_ -File -Force | ForEach-Object { [pscustomobject]@{ category='Pasta Inicializar'; name=$_.Name; source=$_.DirectoryName; target=$_.FullName } }
        })
    }
    Part scheduled { @(Get-ScheduledTask | Select-Object -First 400 | ForEach-Object { TaskEntry $_ }) }
    Part services { @(Get-CimInstance Win32_Service | Select-Object -First 480 | ForEach-Object { [pscustomobject]@{ category='Serviço'; name=$_.Name; source=$_.DisplayName; target=ExecutablePart $_.PathName; state=$_.StartMode } }) }
    Part drivers { @(Get-CimInstance Win32_SystemDriver | Select-Object -First 500 | ForEach-Object { [pscustomobject]@{ category='Driver'; name=$_.Name; source=$_.DisplayName; target=ExecutablePart $_.PathName; state=$_.State } }) }
    Part wmi { @(Get-CimInstance -Namespace root/subscription -ClassName __FilterToConsumerBinding | Select-Object -First 80 | ForEach-Object { [pscustomobject]@{ category='Assinatura WMI'; name='Vínculo permanente'; source=[string]$_.Filter; target=[string]$_.Consumer } }) }
    Part winlogon {
        $key = 'HKLM:\SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon'
        $values = Get-ItemProperty -LiteralPath $key
        @('Shell','Userinit') | ForEach-Object { [pscustomobject]@{ category='Winlogon'; name=$_; source=$key; target=ExecutablePart $values.$_ } }
    }
    Part hosts {
        $file = "$env:SystemRoot\System32\drivers\etc\hosts"
        @(Get-Content -LiteralPath $file -TotalCount 300 | ForEach-Object { ($_ -split '#',2)[0].Trim() } | Where-Object { $_ -match '^\S+\s+\S+' })
    }
    Part roots { @(Get-ChildItem -Path Cert:\CurrentUser\Root,Cert:\LocalMachine\Root | Select-Object -First 300 | ForEach-Object { [pscustomobject]@{ subject=$_.Subject; issuer=$_.Issuer; fingerprint=$_.Thumbprint; expires=Timestamp $_.NotAfter; source=$_.PSParentPath.Split('::')[-1] } }) }
  }
  'signatures' {
    Part signatures {
        @($InputData.paths | Select-Object -First 32 | ForEach-Object { $entry = $_; try { @{ path=$entry; meta=Signature (LocalPath $entry) } } catch { @{ path=$entry; meta=@{ signature='Unavailable' } } } })
    }
  }
  'update' { Update-MpSignature; $parts['operation'] = @{ ok=$true; value='Definições consultadas pelo Microsoft Defender.' } }
  'scan' {
    if ($InputData.kind -eq 'quick') { Start-MpScan -ScanType QuickScan }
    elseif ($InputData.kind -eq 'full') { Start-MpScan -ScanType FullScan }
    elseif ($InputData.kind -eq 'custom') { Start-MpScan -ScanType CustomScan -ScanPath (LocalPath $InputData.path) }
    else { throw 'Tipo de verificação inválido.' }
    $parts['operation'] = @{ ok=$true; value='Comando aceito. Consulte o histórico de eventos para confirmar o término.' }
  }
  'history' { Part history { @(ScanEvents) } }
  'offline' { Start-MpWDOScan; $parts['operation'] = @{ ok=$true; value='Verificação offline solicitada ao Windows.' } }
  'stopProcess' {
    $target = Get-CimInstance Win32_Process -Filter ('ProcessId = ' + [int]$InputData.id)
    if (!$target -or (Timestamp $target.CreationDate) -cne $InputData.created -or $target.ExecutablePath -ine $InputData.path -or $target.SessionId -eq 0) { throw 'O processo mudou ou é um serviço do sistema.' }
    $process = [Diagnostics.Process]::GetProcessById([int]$InputData.id)
    if ((Timestamp $process.StartTime) -ne $InputData.created) {
        if ([Math]::Abs(($process.StartTime.ToUniversalTime() - [datetime]$InputData.created).TotalMilliseconds) -gt 10) { throw 'O processo mudou.' }
    }
    $process.Kill()
    $parts['operation'] = @{ ok=$true; value='Encerramento solicitado.' }
  }
  'firewallBlock' {
    $local = @(Get-NetIPAddress | ForEach-Object IPAddress)
    $gateways = @(Get-NetRoute -DestinationPrefix '0.0.0.0/0','::/0' -ErrorAction SilentlyContinue | ForEach-Object NextHop)
    if ($InputData.address -in ($local + $gateways)) { throw 'O endereço pertence a este PC ou ao gateway.' }
    New-NetFirewallRule -Name $InputData.id -DisplayName ('Shiin · Bloqueio de ' + $InputData.address) -Group 'Shiin Security' -Direction Outbound -Action Block -RemoteAddress $InputData.address -Profile Any | Out-Null
    $parts['operation'] = @{ ok=$true; value='Regra de saída criada.' }
  }
  'firewallUndo' {
    Get-NetFirewallRule -Name $InputData.id -PolicyStore PersistentStore | Where-Object Group -eq 'Shiin Security' | Remove-NetFirewallRule
    $parts['operation'] = @{ ok=$true; value='Regra do Shiin removida.' }
  }
  'fixBatch' {
    $out = @()
    try { Checkpoint-Computer -Description 'Shiin - Central de Seguranca' -RestorePointType MODIFY_SETTINGS; $out += @{id='restorePoint';ok=$true} }
    catch { $out += @{id='restorePoint';ok=$false;detail=$_.Exception.Message} }
    foreach ($id in @($InputData.ids | Select-Object -First 3)) {
        try {
            switch ($id) {
              'firewall' { Set-NetFirewallProfile -Profile Domain,Private,Public -Enabled True }
              'realtime' { Set-MpPreference -DisableRealtimeMonitoring $false }
              'pua' { Set-MpPreference -PUAProtection Enabled }
              default { throw 'Correção não reconhecida.' }
            }
            $out += @{id=$id;ok=$true}
        } catch { $out += @{id=$id;ok=$false;detail=$_.Exception.Message} }
    }
    $parts['operation'] = @{ ok=$true; value=$out }
  }
  'taskDisable' {
    if ($InputData.source -like '\Microsoft\*') { throw 'Tarefa do sistema protegida.' }
    $target = Get-ScheduledTask | Where-Object { $_.TaskName -ceq $InputData.name -and $_.TaskPath -ceq $InputData.source } | Select-Object -First 1
    if (!$target -or $target.State -eq 'Disabled') { throw 'A tarefa mudou.' }
    $target | Disable-ScheduledTask | Out-Null
    $parts['operation'] = @{ ok=$true; value='Tarefa desativada.' }
  }
  'taskUndo' {
    if ($InputData.source -like '\Microsoft\*') { throw 'Tarefa do sistema protegida.' }
    $target = Get-ScheduledTask | Where-Object { $_.TaskName -ceq $InputData.name -and $_.TaskPath -ceq $InputData.source } | Select-Object -First 1
    if (!$target -or $target.State -ne 'Disabled') { throw 'A tarefa mudou.' }
    $target | Enable-ScheduledTask | Out-Null
    $parts['operation'] = @{ ok=$true; value='Tarefa habilitada.' }
  }
  'runBackup' {
    if ($InputData.source -notmatch '^Registry::HKEY_CURRENT_USER\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Run(Once)?$') { throw 'Entrada fora das chaves pessoais permitidas.' }
    $key = Get-Item -LiteralPath $InputData.source
    $kind = [string]$key.GetValueKind([string]$InputData.name)
    if ($kind -notin @('String','ExpandString')) { throw 'Tipo de entrada não suportado.' }
    $parts['operation'] = @{ ok=$true; value=@{ kind=$kind; data=$key.GetValue([string]$InputData.name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames) } }
  }
  'runDisable' {
    if ($InputData.source -notmatch '^Registry::HKEY_CURRENT_USER\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Run(Once)?$') { throw 'Entrada fora das chaves pessoais permitidas.' }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($InputData.source.Substring('Registry::HKEY_CURRENT_USER\'.Length),$true)
    if (!$key) { throw 'Chave de inicialização indisponível.' }
    try {
        $value = $key.GetValue([string]$InputData.name,$null,[Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
        if ($null -eq $value -or $value -cne $InputData.data -or [string]$key.GetValueKind([string]$InputData.name) -ne $InputData.kind) { throw 'A entrada mudou após o backup.' }
        $key.DeleteValue([string]$InputData.name,$true)
    } finally { $key.Dispose() }
    $parts['operation'] = @{ ok=$true; value='Entrada de inicialização desativada.' }
  }
  'runUndo' {
    if ($InputData.source -notmatch '^Registry::HKEY_CURRENT_USER\\SOFTWARE\\(WOW6432Node\\)?Microsoft\\Windows\\CurrentVersion\\Run(Once)?$') { throw 'Entrada fora das chaves pessoais permitidas.' }
    $key = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey($InputData.source.Substring('Registry::HKEY_CURRENT_USER\'.Length),$true)
    if (!$key) { throw 'Chave de inicialização indisponível.' }
    try {
        if ($key.GetValueNames() -contains $InputData.name) { throw 'Já existe uma entrada com este nome.' }
        $key.SetValue([string]$InputData.name,[string]$InputData.data,[Microsoft.Win32.RegistryValueKind]$InputData.kind)
    } finally { $key.Dispose() }
    $parts['operation'] = @{ ok=$true; value='Entrada de inicialização restaurada.' }
  }
  default { throw 'Ação de segurança desconhecida.' }
}
ConvertTo-Json -InputObject $parts -Depth 9 -Compress
