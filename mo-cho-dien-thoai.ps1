# Cho điện thoại cùng wifi vào web: thêm đúng một luật tường lửa (TCP 5287, mạng Private, chỉ máy cùng mạng).
# Chạy bằng quyền quản trị. Thêm -Tat để gỡ luật.
param([switch]$Tat)
$ErrorActionPreference = 'Stop'
$name = 'NhaTro-DienThoai'

$me = [Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()
if (-not $me.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) {
    Write-Host 'Cần quyền quản trị: chuột phải vào PowerShell, chọn "Run as administrator", rồi chạy lại lệnh này.'
    exit 1
}

Write-Host 'Đang làm, có thể mất khoảng nửa phút...'
# Gỡ luật cũ (chỉ luật mang tên này), để chạy lại bao nhiêu lần cũng chỉ có một luật
$old = Get-NetFirewallRule -Name $name -ErrorAction SilentlyContinue
if ($old) { $old | Remove-NetFirewallRule }

if ($Tat) {
    if ($old) { Write-Host 'Đã gỡ luật tường lửa.' }
    else { Write-Host 'Không có luật nào để gỡ.' }
    Write-Host 'Tắt web (Ctrl+C, hoặc tu-dong.ps1 -Dung nếu web tự bật) rồi chạy lại start.ps1 (hoặc tu-dong.ps1) một lần: từ đó web chỉ mở trên máy này.'
    Write-Host 'Nếu trong "Allow an app through Windows Firewall" có mục NhaTro thì bỏ dấu chọn luôn; script này không đụng tới mục đó.'
    exit 0
}

New-NetFirewallRule -Name $name -DisplayName 'Nhà trọ: mở trên điện thoại (cổng 5287)' -Direction Inbound -Action Allow `
    -Protocol TCP -LocalPort 5287 -Profile Private -RemoteAddress LocalSubnet | Out-Null
Write-Host 'Đã mở cổng 5287 cho máy cùng mạng (chỉ mạng Private).'
if (-not (Get-NetConnectionProfile | Where-Object { $_.NetworkCategory -eq 'Private' })) {
    Write-Warning 'Mạng đang dùng không phải loại Private nên điện thoại chưa vào được. Nếu đây là wifi nhà bạn: Settings > Network & internet > chọn wifi > Private network.'
}
Write-Host 'Tắt web (Ctrl+C, hoặc tu-dong.ps1 -Dung nếu web tự bật) rồi chạy lại start.ps1 (hoặc tu-dong.ps1) một lần để điện thoại vào được.'
Write-Host 'Người khác trên cùng wifi có thể đọc được mật khẩu và CCCD của người thuê: đừng dùng trên wifi người thuê dùng chung.'
