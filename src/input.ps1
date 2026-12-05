# Shiin - executa mouse/teclado recebidos da sessão remota (só roda enquanto a sessão está aceita)
Add-Type @"
using System; using System.Runtime.InteropServices;
public static class ShiinInput {
  [StructLayout(LayoutKind.Sequential)] struct KEYBDINPUT { public ushort wVk; public ushort wScan; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Sequential)] struct MOUSEINPUT { public int dx; public int dy; public uint mouseData; public uint dwFlags; public uint time; public IntPtr dwExtraInfo; }
  [StructLayout(LayoutKind.Explicit)] struct UNION { [FieldOffset(0)] public MOUSEINPUT mi; [FieldOffset(0)] public KEYBDINPUT ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public UNION u; }
  [DllImport("user32.dll", SetLastError = true)] static extern uint SendInput(uint n, INPUT[] i, int size);
  [DllImport("user32.dll")] static extern uint MapVirtualKey(uint code, uint type);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern int GetSystemMetrics(int i);
  [StructLayout(LayoutKind.Sequential)] public struct POINT { public int X; public int Y; }
  [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT p);
  public static void MoveBy(int dx, int dy) { POINT p; GetCursorPos(out p); SetCursorPos(p.X + dx, p.Y + dy); }
  static int SZ = Marshal.SizeOf(typeof(INPUT));
  static void Send(params INPUT[] a) { SendInput((uint)a.Length, a, SZ); }
  public static void Mouse(uint flags, int data) { var i = new INPUT(); i.type = 0; i.u.mi.dwFlags = flags; i.u.mi.mouseData = (uint)data; Send(i); }
  public static void Key(ushort vk, bool up, bool ext) {
    var i = new INPUT(); i.type = 1; i.u.ki.wVk = vk; i.u.ki.wScan = (ushort)MapVirtualKey(vk, 0);
    i.u.ki.dwFlags = (up ? 2u : 0u) | (ext ? 1u : 0u); Send(i);
  }
  public static void Text(string s) {
    foreach (char c in s) {
      var d = new INPUT(); d.type = 1; d.u.ki.wScan = c; d.u.ki.dwFlags = 4;
      var u = new INPUT(); u.type = 1; u.u.ki.wScan = c; u.u.ki.dwFlags = 4 | 2;
      Send(d, u);
    }
  }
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
      'R' { [ShiinInput]::MoveBy([int][double]::Parse($p[1], $inv), [int][double]::Parse($p[2], $inv)) }
      'D' { [ShiinInput]::Mouse([uint32]$down[[int]$p[1]], 0) }
      'U' { [ShiinInput]::Mouse([uint32]$up[[int]$p[1]], 0) }
      'W' { [ShiinInput]::Mouse([uint32]0x0800, [int]$p[1]) }
      'K' { [ShiinInput]::Key([uint16][int]$p[1], ($p[2] -eq 'u'), ($p[3] -eq 'e')) }
      'T' { [ShiinInput]::Text([Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p[1]))) }
    }
  } catch {}
}
