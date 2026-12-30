# Mở web ra Internet qua Cloudflare Tunnel (loại miễn phí, không cần tài khoản). Không cần quyền quản trị.
#   tunnel.ps1       mở và in ra link; mỗi lần mở là một link mới
#   tunnel.ps1 -Tat  đóng link
# Ai có link cũng thấy trang đăng nhập: chỉ còn mật khẩu bảo vệ thông tin khách thuê. Tắt hay khởi động lại máy là link đóng.
param([switch]$Tat)
$ErrorActionPreference = 'Stop'
$name = 'NhaTro-Tunnel'
$metrics = '127.0.0.1:20287'
$hostFile = "$PSScriptRoot\src\NhaTro\tunnel.json"

function Close-Tunnel {
    # Tắt cloudflared trước tiên: bước sau có lỗi thì link cũng đã đóng. Chỉ đụng tới cloudflared do script này mở.
    Get-CimInstance Win32_Process -Filter "Name='cloudflared.exe'" | Where-Object { $_.CommandLine -like "*--metrics $metrics*" } |
        ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
    if (Test-Path $hostFile) { Remove-Item $hostFile -Force }
    if (Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue) {
        Stop-ScheduledTask -TaskName $name
        Unregister-ScheduledTask -TaskName $name -Confirm:$false
    }
}

if ($Tat) { Close-Tunnel; Write-Host 'Đã đóng link.'; exit 0 }

$exe = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $exe) { $exe = "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe" }
if (-not (Test-Path $exe)) { throw 'Chưa có cloudflared. Cài bằng lệnh: winget install --id Cloudflare.cloudflared' }
try { $status = Invoke-RestMethod http://localhost:5287/api/auth/status -TimeoutSec 10 } catch { throw 'Web chưa chạy. Hãy bật web trước (tu-dong.ps1 hoặc start.ps1).' }
if ($status.needsSetup) { throw 'Chưa có tài khoản chủ trọ. Hãy mở http://localhost:5287 tạo tài khoản trước.' }

Close-Tunnel
# Tác vụ không có lịch: chỉ để cloudflared chạy ngầm sau khi đóng cửa sổ này
$action = New-ScheduledTaskAction -Execute 'conhost.exe' `
    -Argument "--headless `"$exe`" tunnel --no-autoupdate --metrics $metrics --url http://localhost:5287"
$principal = New-ScheduledTaskPrincipal -UserId ([Security.Principal.WindowsIdentity]::GetCurrent().Name) -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -Priority 4 -ExecutionTimeLimit ([TimeSpan]::Zero)
Register-ScheduledTask -TaskName $name -Force -Principal $principal -Action $action -Settings $settings | Out-Null
Start-ScheduledTask -TaskName $name

$public = $null
$until = (Get-Date).AddMinutes(1)
while (-not $public -and (Get-Date) -lt $until) {
    Start-Sleep 1
    try {
        if ((Invoke-RestMethod "http://$metrics/ready" -TimeoutSec 3).readyConnections -gt 0) {
            $public = (Invoke-RestMethod "http://$metrics/quicktunnel" -TimeoutSec 3).hostname
        }
    } catch { }
}
if ($public -notlike '*.trycloudflare.com') { Close-Tunnel; throw 'Không mở được tunnel. Hãy kiểm tra mạng rồi chạy lại.' }
[IO.File]::WriteAllText($hostFile, (@{ PublicHost = $public } | ConvertTo-Json))
Write-Host "Link: https://$public"
Write-Host 'Đóng link: tunnel.ps1 -Tat'
