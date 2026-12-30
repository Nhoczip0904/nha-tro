# Tự bật web khi đăng nhập Windows và tự sao lưu mỗi ngày lúc 12:00. Không cần quyền quản trị.
#   tu-dong.ps1        cài (chạy lại bao nhiêu lần cũng được) và bật web luôn
#   tu-dong.ps1 -Dung  tắt web đang chạy; lần đăng nhập Windows sau web lại tự bật
#   tu-dong.ps1 -Tat   gỡ cả hai việc tự động và tắt web; dữ liệu và bản sao lưu giữ nguyên
param([switch]$Dung, [switch]$Tat)
$ErrorActionPreference = 'Stop'
$web = 'NhaTro-Web'
$backup = 'NhaTro-SaoLuu'

function Get-Task($name) { Get-ScheduledTask -TaskName $name -TaskPath '\' -ErrorAction SilentlyContinue }

if ($Dung -or $Tat) {
    if (Get-Task $web) { Stop-ScheduledTask -TaskName $web }
    # Dừng tác vụ không dừng các tiến trình con. Chỉ đụng tới web của thư mục này.
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*$PSScriptRoot\start.ps1* -Ngam*" } |
        ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }
    Get-Process NhaTro -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$PSScriptRoot\*" } | Stop-Process -Force
    if ($Tat) {
        foreach ($name in $web, $backup) { if (Get-Task $name) { Unregister-ScheduledTask -TaskName $name -Confirm:$false } }
        Write-Host 'Đã gỡ tự bật web và tự sao lưu, đã tắt web.'
    } else { Write-Host 'Đã tắt web.' }
    exit 0
}

$me = [Security.Principal.WindowsIdentity]::GetCurrent().Name
# conhost --headless: không hiện cửa sổ nào
function New-Action($script) {
    New-ScheduledTaskAction -Execute 'conhost.exe' -WorkingDirectory $PSScriptRoot `
        -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSScriptRoot\$($script[0])`" $($script[1])"
}
$principal = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
$common = @{ AllowStartIfOnBatteries = $true; DontStopIfGoingOnBatteries = $true; MultipleInstances = 'IgnoreNew' }

# Priority 4 = mức thường. Mặc định là 7 (thấp), Docker do tác vụ mở cũng bị thấp theo: máy bận là web rất chậm.
Register-ScheduledTask -TaskName $web -Force -Principal $principal -Action (New-Action 'start.ps1', '-Ngam') `
    -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $me) `
    -Settings (New-ScheduledTaskSettingsSet @common -Priority 4 -ExecutionTimeLimit ([TimeSpan]::Zero)) | Out-Null
# StartWhenAvailable: lỡ 12:00 vì tắt máy thì chạy bù khi mở máy
Register-ScheduledTask -TaskName $backup -Force -Principal $principal -Action (New-Action 'backup.ps1', '-TuDong') `
    -Trigger (New-ScheduledTaskTrigger -Daily -At '12:00') `
    -Settings (New-ScheduledTaskSettingsSet @common -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)) | Out-Null

Write-Host 'Đã cài: web tự bật khi đăng nhập Windows, tự sao lưu mỗi ngày lúc 12:00 vào backups\tu-dong.'
Write-Host 'Nếu đã mở cho điện thoại thì web tự bật cũng mở cho wifi, không mã hóa. Đóng lại: mo-cho-dien-thoai.ps1 -Tat'
if (Get-NetTCPConnection -LocalPort 5287 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host 'Web đang chạy sẵn nên chưa bật thêm. Muốn chuyển sang chạy ngầm ngay: tắt web đó rồi chạy lại script này.'
} else {
    Start-ScheduledTask -TaskName $web
    Write-Host 'Web đang bật ngầm, chờ một hai phút rồi mở http://localhost:5287. Nhật ký ở thư mục logs.'
}
