# Shiin - executa mouse/teclado recebidos da sessão remota (só roda enquanto a sessão está aceita)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class ShiinInput {
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, int dx, int dy, int d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
}
"@
[ShiinInput]::SetProcessDPIAware() | Out-Null
$w = [ShiinInput]::GetSystemMetrics(0); $h = [ShiinInput]::GetSystemMetrics(1)
$down = @{ 0 = 0x02; 1 = 0x20; 2 = 0x08 }
$up   = @{ 0 = 0x04; 1 = 0x40; 2 = 0x10 }
$inv = [Globalization.CultureInfo]::InvariantCulture
while (($l = [Console]::In.ReadLine()) -ne $null) {
  $p = $l.Split(' ')
  try {
    switch ($p[0]) {
      'M' { [ShiinInput]::SetCursorPos([int]([double]::Parse($p[1], $inv) * $w), [int]([double]::Parse($p[2], $inv) * $h)) | Out-Null }
      'D' { [ShiinInput]::mouse_event($down[[int]$p[1]], 0, 0, 0, [UIntPtr]::Zero) }
      'U' { [ShiinInput]::mouse_event($up[[int]$p[1]], 0, 0, 0, [UIntPtr]::Zero) }
      'W' { [ShiinInput]::mouse_event(0x0800, 0, 0, [int]$p[1], [UIntPtr]::Zero) }
      'K' {
        $f = 0; if ($p[2] -eq 'u') { $f = $f -bor 2 }; if ($p[3] -eq 'e') { $f = $f -bor 1 }
        [ShiinInput]::keybd_event([byte][int]$p[1], 0, [uint32]$f, [UIntPtr]::Zero)
      }
    }
  } catch {}
}
