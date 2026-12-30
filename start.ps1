# Bật database rồi chạy web tại http://localhost:5287 (máy khác cùng wifi chỉ vào được sau khi chạy mo-cho-dien-thoai.ps1)
# -Ngam: dùng cho tu-dong.ps1. Tự mở Docker, không build lại giao diện, ghi nhật ký vào thư mục logs.
param([switch]$Ngam)
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (Get-NetTCPConnection -LocalPort 5287 -State Listen -ErrorAction SilentlyContinue) {
    Write-Host 'Web đang chạy rồi: http://localhost:5287. Muốn chạy lại thì tắt trước: tu-dong.ps1 -Dung'
    exit 0
}

if ($Ngam) {
    New-Item -ItemType Directory -Force logs | Out-Null
    Start-Transcript logs/bat-web.log | Out-Null
    # cmd: PowerShell 5 coi chữ docker ghi ra stderr là lỗi khi chuyển hướng
    cmd /c 'docker desktop start 2>&1'
    $until = (Get-Date).AddMinutes(5)
    while ($true) {
        cmd /c 'docker ps >nul 2>&1'
        if ($LASTEXITCODE -eq 0) { break }
        if ((Get-Date) -gt $until) { throw 'Docker chưa sẵn sàng sau 5 phút.' }
        Start-Sleep 3
    }
}

# Chỉ mở cho máy khác khi luật tường lửa của mo-cho-dien-thoai.ps1 đang bật.
# Đọc từ registry (không cần quyền quản trị): Get-NetFirewallRule mất hơn 20 giây khi chưa có luật.
function Get-ListenUrl {
    try {
        $rules = Get-ItemProperty 'HKLM:\SYSTEM\CurrentControlSet\Services\SharedAccess\Parameters\FirewallPolicy\FirewallRules' -ErrorAction Stop
        $rule = $rules.'NhaTro-DienThoai'
        if ($rule -like '*|Action=Allow|*' -and $rule -like '*|Active=TRUE|*') { return 'http://0.0.0.0:5287' }
    } catch { Write-Host 'Không đọc được luật tường lửa nên web chỉ mở trên máy này.' }
    'http://localhost:5287'
}

if (-not (Test-Path .env)) {
    $oldData = docker volume ls -q --filter 'name=^nha-tro_data$'
    if ($LASTEXITCODE -ne 0) { throw 'Docker chưa chạy. Hãy mở Docker Desktop rồi chạy lại.' }
    if ($oldData) {
        throw 'Đã có dữ liệu cũ nhưng thiếu file .env chứa mật khẩu. Hãy chép lại file .env cũ rồi chạy lại.'
    }
    $bytes = New-Object byte[] 24
    [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    'POSTGRES_PASSWORD=' + (($bytes | ForEach-Object { $_.ToString('x2') }) -join '') | Out-File .env -Encoding ascii
    Write-Host 'Đã tạo .env với mật khẩu database ngẫu nhiên. Hãy giữ file này.'
}
$password = ((Get-Content .env | Where-Object { $_ -like 'POSTGRES_PASSWORD=*' }) -split '=', 2)[1]

# Build the React UI into src/NhaTro/wwwroot; without Node.js the committed build there is used
if ($Ngam) {
    Write-Host 'Dùng bản giao diện đã build sẵn.'
} elseif (Get-Command node -ErrorAction SilentlyContinue) {
    Push-Location web
    try {
        npx --yes pnpm@10.10.0 install --frozen-lockfile
        if ($LASTEXITCODE -ne 0) { throw 'Không cài được thư viện giao diện (pnpm install).' }
        npx --yes pnpm@10.10.0 build
        if ($LASTEXITCODE -ne 0) { throw 'Không build được giao diện (pnpm build).' }
    } finally { Pop-Location }
} else {
    Write-Warning 'Không tìm thấy Node.js, dùng bản giao diện đã build sẵn.'
}

docker compose up -d --wait
if ($LASTEXITCODE -ne 0) { throw 'Không bật được database. Hãy kiểm tra Docker Desktop đã chạy chưa.' }

$env:ConnectionStrings__Default = "Host=127.0.0.1;Port=5434;Database=nhatro;Username=nhatro;Password=$password"
Write-Host 'Mở http://localhost:5287 (nhấn Ctrl+C để tắt web)'
$url = Get-ListenUrl
if ($url -like '*0.0.0.0*') { Write-Host 'Đang mở cho điện thoại cùng wifi (xem địa chỉ trong web: bấm avatar, chọn Tài khoản, mật khẩu). Người khác trên cùng wifi có thể đọc được mật khẩu và CCCD của người thuê.' }
else { Write-Host 'Chỉ mở trên máy này. Muốn mở trên điện thoại: chạy mo-cho-dien-thoai.ps1 bằng quyền quản trị, rồi chạy lại start.ps1.' }
Push-Location src/NhaTro
try {
    if ($Ngam) { cmd /c "dotnet run -c Release --no-launch-profile --urls $url > ..\..\logs\web.log 2>&1" }
    else { dotnet run -c Release --no-launch-profile --urls $url }
} finally { Pop-Location }
