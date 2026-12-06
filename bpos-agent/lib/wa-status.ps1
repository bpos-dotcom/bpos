# B-POS Agent · Historias programadas: maneja la ventana de WhatsApp para Windows.
# La usa lib/wa-status.js (se copia a la carpeta temporal porque PowerShell no lee dentro del .asar).
#   info                  → "ok <x> <y> <ancho> <alto> <dpi>" o "none" si no hay ventana
#   launch                → abre WhatsApp para Windows (tienda de Microsoft)
#   open                  → la restaura y la pone al frente
#   click -X -Y           → clic en (X,Y) relativo a la ventana (pixeles reales)
#   shot -Out             → captura de la ventana en PNG
#   key -Arg esc|enter|paste
#   clip -Arg <archivo>   → copia al portapapeles el texto del archivo (UTF-8); "clipget -Out" guarda el actual
#   file -Arg <archivo>   → escribe la ruta (leída del archivo) en la ventana "Abrir" de Windows y Enter
#   closedialog           → cierra la ventana "Abrir" si quedó abierta
#   min                   → minimiza
param([string]$Action, [int]$X = 0, [int]$Y = 0, [string]$Arg = "", [string]$Out = "")
$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.Drawing, System.Windows.Forms, UIAutomationClient, UIAutomationTypes
Add-Type @"
using System; using System.Runtime.InteropServices;
public struct BPOSRECT { public int L, T, R, B; }
public class BposWin {
  [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetForegroundWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr h, out BPOSRECT r);
  [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
  [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr v);
  [DllImport("user32.dll")] public static extern uint GetDpiForWindow(IntPtr h);
  [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
  [DllImport("user32.dll")] public static extern void mouse_event(uint f, uint x, uint y, uint d, UIntPtr e);
  [DllImport("user32.dll")] public static extern void keybd_event(byte vk, byte sc, uint f, UIntPtr e);
  public delegate bool EnumCb(IntPtr h, IntPtr l);
  [DllImport("user32.dll")] public static extern bool EnumWindows(EnumCb cb, IntPtr l);
  [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr h, System.Text.StringBuilder s, int n);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr h, out uint p);
  [DllImport("user32.dll")] public static extern bool IsWindowVisible(IntPtr h);
  [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);
  /** Ventana principal de WhatsApp (WinUI) aunque esté escondida en la bandeja */
  public static IntPtr FindMain(uint[] pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      var c = new System.Text.StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() != "WinUIDesktopWin32WindowClass") return true;
      uint p; GetWindowThreadProcessId(h, out p);
      if (Array.IndexOf(pids, p) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
  /** Ventana de diálogo (#32770) visible de alguno de esos procesos */
  public static IntPtr FindDialog(uint[] pids) {
    IntPtr found = IntPtr.Zero;
    EnumWindows((h, l) => {
      var c = new System.Text.StringBuilder(64); GetClassName(h, c, 64);
      if (c.ToString() != "#32770" || !IsWindowVisible(h)) return true;
      uint p; GetWindowThreadProcessId(h, out p);
      if (Array.IndexOf(pids, p) >= 0) { found = h; return false; }
      return true;
    }, IntPtr.Zero);
    return found;
  }
}
"@
try { if (-not [BposWin]::SetProcessDpiAwarenessContext([IntPtr](-4))) { [BposWin]::SetProcessDPIAware() | Out-Null } } catch { [BposWin]::SetProcessDPIAware() | Out-Null }

function Find-Window {
  $procs = @(Get-Process -Name "WhatsApp.Root", "WhatsApp" -ErrorAction SilentlyContinue)
  $p = $procs | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
  if ($p) { return $p.MainWindowHandle }
  # Cerrada a la bandeja: la ventana sigue ahí, escondida
  if ($procs.Count) { return [BposWin]::FindMain(@($procs | ForEach-Object { [uint32]$_.Id })) }
  return [IntPtr]::Zero
}
function Get-Rect($h) { $r = New-Object BPOSRECT; [BposWin]::GetWindowRect($h, [ref]$r) | Out-Null; return $r }
function Press([byte]$vk) { [BposWin]::keybd_event($vk, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [BposWin]::keybd_event($vk, 0, 2, [UIntPtr]::Zero) }
function Paste { [BposWin]::keybd_event(0x11, 0, 0, [UIntPtr]::Zero); Press 0x56; [BposWin]::keybd_event(0x11, 0, 2, [UIntPtr]::Zero) }

if ($Action -eq "launch") {
  $pkg = Get-AppxPackage -Name "*WhatsAppDesktop*" | Select-Object -First 1
  if (-not $pkg) { "ERROR: WhatsApp para Windows no está instalado en esta PC"; exit 1 }
  Start-Process "explorer.exe" "shell:AppsFolder\$($pkg.PackageFamilyName)!App"
  "launched"; exit 0
}
if ($Action -eq "clip") { Set-Clipboard -Value ([System.IO.File]::ReadAllText($Arg, [System.Text.Encoding]::UTF8)); "ok"; exit 0 }
if ($Action -eq "clipget") { $c = Get-Clipboard -Raw -ErrorAction SilentlyContinue; [System.IO.File]::WriteAllText($Out, [string]$c, [System.Text.Encoding]::UTF8); "ok"; exit 0 }

$h = Find-Window
if ($Action -eq "info") {
  if ($h -eq [IntPtr]::Zero) { "none"; exit 0 }
  $r = Get-Rect $h; $dpi = 96; try { $dpi = [BposWin]::GetDpiForWindow($h) } catch {}
  $hidden = [int]([BposWin]::IsIconic($h) -or -not [BposWin]::IsWindowVisible($h))
  "ok $($r.L) $($r.T) $($r.R - $r.L) $($r.B - $r.T) $dpi $hidden"; exit 0
}
if ($h -eq [IntPtr]::Zero) { "ERROR: WhatsApp no está abierto"; exit 1 }

switch ($Action) {
  "open" {
    if ([BposWin]::IsIconic($h) -or -not [BposWin]::IsWindowVisible($h)) { [BposWin]::ShowWindow($h, 9) | Out-Null } else { [BposWin]::ShowWindow($h, 5) | Out-Null }
    # Truco para que Windows deje pasar la ventana al frente: un Alt suelto antes
    Press 0x12
    [BposWin]::SetForegroundWindow($h) | Out-Null
    "ok"
  }
  "click" {
    [BposWin]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 150
    $r = Get-Rect $h; [BposWin]::SetCursorPos($r.L + $X, $r.T + $Y) | Out-Null; Start-Sleep -Milliseconds 120
    [BposWin]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 60; [BposWin]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)
    "ok"
  }
  "shot" {
    $r = Get-Rect $h; $w = $r.R - $r.L; $hh = $r.B - $r.T
    if ($w -le 0 -or $hh -le 0) { "ERROR: la ventana de WhatsApp está minimizada"; exit 1 }
    $bmp = New-Object System.Drawing.Bitmap $w, $hh
    $g = [System.Drawing.Graphics]::FromImage($bmp)
    try { $g.CopyFromScreen($r.L, $r.T, 0, 0, $bmp.Size) } catch { "ERROR: no se pudo ver la pantalla (¿Windows está bloqueado?)"; exit 1 }
    $bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()
    "ok"
  }
  "key" {
    [BposWin]::SetForegroundWindow($h) | Out-Null; Start-Sleep -Milliseconds 120
    switch ($Arg) { "esc" { Press 0x1B } "enter" { Press 0x0D } "paste" { Paste } }
    "ok"
  }
  "file" {
    $path = [System.IO.File]::ReadAllText($Arg, [System.Text.Encoding]::UTF8)
    # Solo la ventana "Abrir" de WhatsApp (no un aviso de otro programa). Se busca con Win32:
    # UI Automation desde la raíz a veces no la lista.
    $pids = @(Get-Process -Name "WhatsApp.Root", "WhatsApp" -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
    $dlg = $null
    for ($i = 0; $i -lt 30 -and -not $dlg; $i++) {
      $hw = [BposWin]::FindDialog($pids)
      if ($hw -ne [IntPtr]::Zero) { $dlg = [System.Windows.Automation.AutomationElement]::FromHandle($hw) }
      if (-not $dlg) { Start-Sleep -Milliseconds 300 }
    }
    if (-not $dlg) { "ERROR: no apareció la ventana para elegir la foto"; exit 1 }
    $box = $dlg.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::AutomationIdProperty, "1148")))
    if (-not $box) { "ERROR: la ventana para elegir la foto no tiene el cuadro de nombre"; exit 1 }
    $inner = $box.FindFirst([System.Windows.Automation.TreeScope]::Descendants, (New-Object System.Windows.Automation.PropertyCondition([System.Windows.Automation.AutomationElement]::ControlTypeProperty, [System.Windows.Automation.ControlType]::Edit)))
    if ($inner) { $box = $inner }
    $vp = $null
    try { $vp = $box.GetCurrentPattern([System.Windows.Automation.ValuePattern]::Pattern) } catch {}
    try { $box.SetFocus() } catch {}
    if ($vp) { $vp.SetValue($path) } else { Set-Clipboard -Value $path; Paste }
    Start-Sleep -Milliseconds 300
    Press 0x0D
    "ok"
  }
  "closedialog" {
    $pids = @(Get-Process -Name "WhatsApp.Root", "WhatsApp" -ErrorAction SilentlyContinue | ForEach-Object { [uint32]$_.Id })
    $hw = [BposWin]::FindDialog($pids)
    if ($hw -ne [IntPtr]::Zero) { [BposWin]::PostMessage($hw, 0x10, [IntPtr]::Zero, [IntPtr]::Zero) | Out-Null; "closed" } else { "none" }
  }
  "min" { [BposWin]::ShowWindow($h, 6) | Out-Null; "ok" }
  default { "ERROR: acción desconocida $Action"; exit 1 }
}
