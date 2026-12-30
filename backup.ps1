# Sao lưu database vào thư mục backups
# -TuDong: dùng cho tu-dong.ps1. Lưu vào backups/tu-dong, chỉ giữ 30 bản mới nhất ở đó, ghi nhật ký.
param([switch]$TuDong)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

function Write-Log($text) {
    New-Item -ItemType Directory -Force logs | Out-Null
    "$(Get-Date -Format 'dd/MM/yyyy HH:mm:ss')  $text" | Out-File logs/sao-luu.log -Append -Encoding utf8
}

$folder = if ($TuDong) { 'backups/tu-dong' } else { 'backups' }
New-Item -ItemType Directory -Force $folder | Out-Null
$file = "$folder/nhatro-$(Get-Date -Format 'yyyyMMdd-HHmmss').dump"
$inside = if ($TuDong) { '/tmp/backup-tu-dong.dump' } else { '/tmp/backup.dump' } # hai lần sao lưu cùng lúc không ghi đè nhau
try {
    if ($TuDong) {
        # Máy vừa bật thì Docker có thể chưa xong
        $until = (Get-Date).AddMinutes(10)
        while ($true) {
            cmd /c 'docker compose exec -T postgres pg_isready -U nhatro -d nhatro >nul 2>&1'
            if ($LASTEXITCODE -eq 0) { break }
            if ((Get-Date) -gt $until) { throw 'Database chưa bật sau 10 phút chờ.' }
            Start-Sleep 5
        }
    }
    # Ghi trong container rồi chép ra, vì PowerShell 5 làm hỏng dữ liệu nhị phân khi dùng dấu >
    docker compose exec -T postgres pg_dump -U nhatro -d nhatro -Fc -f $inside
    if ($LASTEXITCODE -ne 0) { throw 'Sao lưu thất bại. Database đã bật chưa?' }
    # Chép xong mới đổi tên: file .dump nào cũng là bản đủ
    docker compose cp "postgres:$inside" "$file.tmp"
    if ($LASTEXITCODE -ne 0) { throw 'Không chép được bản sao lưu ra ngoài.' }
    Move-Item "$file.tmp" $file
    if ($TuDong) {
        Get-ChildItem $folder -File -Filter 'nhatro-*.dump' | Sort-Object Name -Descending | Select-Object -Skip 30 | Remove-Item
        Write-Log "Đã sao lưu: $file ($([math]::Ceiling((Get-Item $file).Length / 1KB)) KB)"
    }
} catch {
    if ($TuDong) { Write-Log "LỖI: $($_.Exception.Message)" }
    throw
} finally {
    # Bản sao trong container có đủ dữ liệu khách thuê: không để lại
    Remove-Item "$file.tmp" -ErrorAction SilentlyContinue
    # /tmp/restore.*: bản restore.ps1 cũ từng để lại. Lần tự động không đụng tới, vì có thể đang khôi phục.
    $leftovers = if ($TuDong) { @($inside) } else { $inside, '/tmp/restore.dump', '/tmp/restore.sql' }
    docker compose exec -T postgres rm -f $leftovers
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Chưa xóa được bản sao tạm trong container (có thông tin khách thuê). Khi database đã bật, hãy chạy lại backup.ps1.' }
}
Write-Host "Đã sao lưu: $file"
