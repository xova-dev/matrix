param([string]$Node, [string]$Cli, [string]$Workspace)
$ErrorActionPreference = 'Stop'
trap {
  [IO.File]::WriteAllText((Join-Path $Workspace 'interrupt-error.txt'), $_.ToString() + "`n" + $_.ScriptStackTrace)
  exit 1
}
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
public static class TestConsole {
  delegate bool Handler(uint signal);
  static readonly Handler KeepDriver = signal => signal == 0;
  [DllImport("kernel32.dll")] static extern bool FreeConsole();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool AllocConsole();
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool SetConsoleCtrlHandler(Handler handler, bool add);
  [DllImport("kernel32.dll", SetLastError=true)] static extern bool GenerateConsoleCtrlEvent(uint signal, uint group);
  [DllImport("kernel32.dll", SetLastError=true)] static extern uint GetConsoleProcessList([Out] uint[] members, uint count);
  static void Check(bool ok) { if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error()); }
  public static void Isolate() {
    FreeConsole();
    Check(AllocConsole());
    Check(SetConsoleCtrlHandler(null, false));
    Check(SetConsoleCtrlHandler(KeepDriver, true));
  }
  public static void Interrupt() { Check(GenerateConsoleCtrlEvent(0, 0)); }
  public static bool HasOwner(int driverPid) {
    var members = new uint[64];
    uint count = GetConsoleProcessList(members, (uint)members.Length);
    Check(count > 0 && count <= members.Length);
    for (int index = 0; index < count; index++) {
      if (members[index] == driverPid) continue;
      try {
        using (var member = System.Diagnostics.Process.GetProcessById((int)members[index]))
          if (member.ProcessName.Equals("powershell", StringComparison.OrdinalIgnoreCase)) return true;
      } catch (ArgumentException) {}
    }
    return false;
  }
}
'@
[TestConsole]::Isolate()
$env:Path = "$(Split-Path -Parent $Node);$env:Path"
$start = New-Object System.Diagnostics.ProcessStartInfo
$start.FileName = $Node
$start.Arguments = "`"$Cli`" dev app"
$start.WorkingDirectory = $Workspace
$start.UseShellExecute = $false
$start.RedirectStandardOutput = $true
$start.RedirectStandardError = $true
$fixtureTemp = [IO.Directory]::CreateDirectory((Join-Path $Workspace 'temp')).FullName
$start.EnvironmentVariables['TEMP'] = $fixtureTemp
$start.EnvironmentVariables['TMP'] = $fixtureTemp
$logMarker = '[matrix-test:service-output]'
$start.EnvironmentVariables['MATRIX_TEST_LOG_MARKER'] = $logMarker
foreach ($round in 0..2) {
  $start.EnvironmentVariables['MATRIX_TEST_ROUND'] = [string]$round
  $members = @()
  $cliProcess = [Diagnostics.Process]::Start($start)
  $stdout = $cliProcess.StandardOutput.ReadToEndAsync()
  $stderr = $cliProcess.StandardError.ReadToEndAsync()
  try {
    $deadline = [DateTime]::UtcNow.AddSeconds(40)
    if ($round -eq 0) {
      while (-not [TestConsole]::HasOwner($PID)) {
        if ($cliProcess.HasExited -or [DateTime]::UtcNow -ge $deadline) { throw 'No startup supervisor joined the console' }
        Start-Sleep -Milliseconds 10
      }
    }
    $services = if ($round -gt 0) { 'first', 'second' }
    foreach ($name in $services) {
      $marker = Join-Path $Workspace "$name\$name-$round.pid"
      while (-not (Test-Path -LiteralPath $marker)) {
        if ($cliProcess.HasExited -or [DateTime]::UtcNow -ge $deadline) {
          if ($cliProcess.HasExited -and [Threading.Tasks.Task]::WaitAll(@($stdout, $stderr), 2000)) { throw "Round ${round}: $($stdout.Result) $($stderr.Result)" }
          throw "Round ${round}: service $name did not start"
        }
        Start-Sleep -Milliseconds 20
      }
      $member = Get-Process -Id ([int](Get-Content -LiteralPath $marker -Raw))
      $null = $member.Handle
      $members += $member
    }
    [TestConsole]::Interrupt()
    if (-not $cliProcess.WaitForExit(15000)) { throw "Round ${round}: CLI did not stop" }
    if (-not [Threading.Tasks.Task]::WaitAll(@($stdout, $stderr), 5000)) { throw 'Output handles remained open' }
    $output = $stdout.Result
    $summary = $output.IndexOf('Execution cancelled (SIGINT)', [StringComparison]::Ordinal)
    if ($cliProcess.ExitCode -ne 130 -or $summary -lt 0) {
      throw "Round ${round}: CLI exit $($cliProcess.ExitCode): $output $($stderr.Result)"
    }
    $lastLog = $output.LastIndexOf($logMarker, [StringComparison]::Ordinal)
    if ($round -gt 0 -and $lastLog -lt 0) { throw "Round ${round}: missing service output before cancellation" }
    if ($lastLog -gt $summary) { throw "Round ${round}: service output after cancellation summary" }
    if ($members.Where({ -not $_.HasExited })) { throw "Round ${round}: a service survived cancellation" }
  } finally {
    if (-not $cliProcess.HasExited) { $cliProcess.Kill() }
    $cliProcess.Dispose()
    foreach ($member in $members) {
      if (-not $member.HasExited) { $member.Kill() }
      $member.Dispose()
    }
  }
}
