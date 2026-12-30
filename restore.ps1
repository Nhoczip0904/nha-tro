# Khôi phục database từ một bản sao lưu. Dữ liệu hiện tại bị thay thế, nên script tự sao lưu trước.
param([Parameter(Mandatory)][string]$File)
$ErrorActionPreference = 'Stop'
$File = (Resolve-Path $File).Path
Set-Location $PSScriptRoot

& "$PSScriptRoot/backup.ps1"
try {
    docker compose cp $File postgres:/tmp/restore.dump
    if ($LASTEXITCODE -ne 0) { throw 'Không chép được bản sao lưu vào database.' }
    # Đổi ra SQL trước: file hỏng sẽ dừng ở đây, chưa đụng tới dữ liệu
    docker compose exec -T postgres pg_restore -f /tmp/restore.sql /tmp/restore.dump
    if ($LASTEXITCODE -ne 0) { throw 'File sao lưu không đọc được. Dữ liệu hiện tại vẫn giữ nguyên.' }
    # Xóa cả schema vì bản sao lưu cũ không biết các bảng thêm về sau; lỗi giữa chừng thì hoàn tác tất cả
    docker compose exec -T postgres psql -U nhatro -d nhatro -q -o /dev/null --single-transaction -v ON_ERROR_STOP=1 -c 'DROP SCHEMA public CASCADE' -c 'CREATE SCHEMA public' -f /tmp/restore.sql
    if ($LASTEXITCODE -ne 0) { throw 'Khôi phục thất bại. Dữ liệu cũ vẫn giữ nguyên.' }
    # Đăng xuất mọi thiết bị: bản sao lưu mang theo mã đăng nhập cũ. Bản sao lưu quá cũ chưa có cột này thì bỏ qua.
    $signOut = @'
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'users' AND column_name = 'SecurityStamp') THEN
    UPDATE users SET "SecurityStamp" = gen_random_uuid()::text;
  END IF;
END $$;
'@
    $signOut | docker compose exec -T postgres psql -U nhatro -d nhatro -q -v ON_ERROR_STOP=1
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Đã khôi phục nhưng chưa đăng xuất được các thiết bị. Mở web, đăng nhập rồi bấm "Đăng xuất mọi thiết bị".' }
} finally {
    # Xóa bản sao và file SQL trong container, kể cả khi lỗi
    docker compose exec -T postgres rm -f /tmp/restore.dump /tmp/restore.sql
    if ($LASTEXITCODE -ne 0) { Write-Warning 'Chưa xóa được bản sao tạm trong container (có thông tin khách thuê). Khi database đã bật, hãy chạy lại backup.ps1.' }
}
Write-Host 'Đã khôi phục. Tên đăng nhập và mật khẩu cũng trở lại như lúc sao lưu. Hãy tắt web (Ctrl+C, hoặc tu-dong.ps1 -Dung nếu web tự bật) rồi chạy lại start.ps1 (hoặc tu-dong.ps1).'
