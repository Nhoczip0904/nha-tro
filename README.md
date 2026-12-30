# Quản lý nhà trọ

Web tính tiền phòng hàng tháng, theo dõi ai chưa trả và xem biểu đồ. Dùng ASP.NET Core 10 và PostgreSQL 17.

## Chức năng

**Chi nhánh**
- Quản lý nhiều nhà trọ. Trang chọn chi nhánh có bản đồ, ô tìm và số tổng hợp của tất cả chi nhánh.
- Thêm, sửa, xóa, đổi thứ tự; đặt vị trí bằng cách gõ địa chỉ hoặc bấm lên bản đồ. Chỉ xóa được chi nhánh không còn phòng.
- Mỗi chi nhánh có màu riêng, hiện trên thanh đầu trang để dễ nhận ra.
- Giá điện, giá nước và tài khoản ngân hàng đặt riêng cho từng chi nhánh.

**Tổng quan**
- Đã thu, lãi sau khi chi, tình trạng các phòng, so với tháng trước; biểu đồ doanh thu, tiền chi và điện nước 12 tháng.
- Danh sách ai đang nợ, nợ tháng nào; gọi điện hoặc thu tiền ngay tại đó.
- Mục "Cần để ý": hợp đồng sắp hết hạn (còn 30 ngày trở xuống) hoặc đã hết hạn, và chỗ hỏng chưa sửa.

**Phòng**
- Thêm, sửa, xóa phòng; lọc phòng trống, đang thuê. Phòng đã có hóa đơn thì không xóa được.
- Phí hằng tháng (wifi, gửi xe, rác...) bật tắt hoặc đặt mức riêng cho từng phòng.
- Tiền cọc: ghi nhận, trừ nợ, trừ hư hỏng, tất toán khi trả phòng, mở lại nếu làm nhầm.
- Hợp đồng: ngày bắt đầu, ngày hết hạn, gia hạn.
- Sửa chữa: ghi chỗ hỏng và chi phí. Chọn tính cho khách thì khoản này tự vào hóa đơn cuối tháng.
- Lịch sử từng phòng theo năm: điện, nước, tiền, ai nhận và trả phòng ngày nào.

**Người thuê**
- Tên, số điện thoại, CCCD; một phòng có nhiều người, một người đứng tên hóa đơn. Tìm theo tên, số điện thoại, CCCD, phòng.
- Lịch sử thuê và trả phòng của từng người.
- Trả cả phòng: chốt điện nước, lập hóa đơn cuối theo số ngày ở và tất toán cọc trong một lần.

**Ghi số và lập hóa đơn**
- Ghi số cả nhà trên một trang, theo thứ tự từ tầng thấp lên. Thêm phí phụ một lần cho từng phòng.
- **Lưu số** để đó khi chưa đủ phí, hoặc **Lập** nhiều hóa đơn một lần. Cũng lập được từng phòng, hoặc nhập từ Excel.
- Tính theo số ngày ở khi khách vào giữa tháng.
- Tiền nước có bốn cách tính: **Theo đồng hồ** (số m³ dùng × giá), **Theo đầu người** (số người × giá), **Cố định mỗi phòng**, **Không thu riêng** (đã gồm trong tiền phòng). Đặt chung cho chi nhánh ở **Cài đặt**, phòng nào khác thì chọn riêng khi sửa **Phòng**.
- Chỉ cách theo đồng hồ mới phải ghi số nước. Theo đầu người thì số người lấy theo người đang ở trong phòng, sửa được trên hóa đơn. Khách ở lẻ tháng thì theo đầu người và cố định tính theo số ngày ở.
- Đổi từ cách khác về đồng hồ: web hỏi số nước đang có trên đồng hồ, để không tính phần đã dùng trước đó. Đổi cách tính không làm thay đổi hóa đơn cũ.
- Cảnh báo khi điện hoặc nước dùng gấp từ 2 lần tháng trước (và nhiều hơn ít nhất 30 kWh hoặc 5 m³).
- Hai máy cùng sửa một phòng: web dừng lại cho chọn số nào, không ghi đè.
- Xem hóa đơn dạng sơ đồ phòng hoặc danh sách; sửa, xóa hóa đơn.
- Đối chiếu tiền điện: ở **Hóa đơn**, nhập số kWh và số tiền trên hóa đơn điện lực của tháng. Web so với tổng tiền điện trên hóa đơn các phòng cùng tháng và chi nhánh, rồi ghi số tiền chênh lệch. Đây chỉ là đối chiếu: không chặn lập hóa đơn, không đổi giá.

**Gửi phiếu**
- **Gửi lần lượt**: hiện phiếu từng phòng còn nợ, sao chép hoặc chia sẻ ảnh, mở Zalo của khách, bấm **Đã gửi** để sang phòng kế. Web nhớ phòng nào đã gửi. Việc gửi ảnh trong Zalo do bạn làm.
- Phiếu có mã QR chuyển khoản, điền sẵn số tiền còn phải trả và nội dung.
- In phiếu khổ A4 hoặc A5, nhiều phiếu trên một tờ.

**Thu tiền**
- Trả đủ hoặc trả một phần, tiền mặt hoặc chuyển khoản. Tiền trừ vào nợ cũ trước.
- Nợ cũ được cộng vào phiếu tháng này. Xem lại từng lần trả, xóa lần thu ghi nhầm.
- Web không tự nhận biết tiền đã vào tài khoản: bạn ghi thu bằng tay.

**Tài khoản và tiện ích**
- Nhiều chủ trọ, mỗi người chỉ thấy dữ liệu của mình. Người mới đăng ký, xác nhận email rồi chờ quản trị viên duyệt.
- Đổi mật khẩu, quên mật khẩu (mã gửi qua email), đăng xuất mọi thiết bị.
- Mở trên điện thoại cùng wifi bằng mã QR.
- Giao diện sáng, tối. Bấm Ctrl + K để tìm phòng, trang hoặc lệnh.
- Tự bật web khi đăng nhập Windows, tự sao lưu mỗi ngày, khôi phục từ bản sao lưu.

## Chạy

Cần Docker Desktop đang chạy, .NET SDK 10 và Node.js 22 trở lên (để build giao diện; không có Node.js thì dùng bản đã build sẵn).

```powershell
powershell -ExecutionPolicy Bypass -File .\start.ps1
```

Mở http://localhost:5287. Lần đầu, trang web yêu cầu tạo tài khoản chủ trọ. Tài khoản này là quản trị viên. Người khác muốn dùng thì đăng ký, cần cài đặt gửi mail trước (mục dưới).

Thứ tự nên làm: chọn cách tính tiền nước và nhập đơn giá ở **Cài đặt**, thêm **Phòng** cùng chỉ số điện nước hiện tại, thêm **Người thuê** vào phòng (mỗi phòng có một người đứng tên hóa đơn), rồi lập **Hóa đơn**. Phí hằng tháng (wifi, gửi xe, rác...) tạo ở **Cài đặt**, rồi bật tắt hoặc đặt mức riêng cho từng phòng khi sửa **Phòng**; hóa đơn tự cộng các phí đang bật. Khoản phát sinh một lần (sửa khóa...) thêm ngay trên hóa đơn và không lặp sang tháng sau.

Lịch sử từng phòng (điện, nước, tiền theo tháng, ai nhận và trả phòng ngày nào): ở **Phòng**, mở một phòng rồi bấm **Lịch sử**.

Lập nhiều hóa đơn cùng lúc: ở **Hóa đơn**, bấm **Tải file mẫu** (có sẵn các phòng chưa lập hóa đơn tháng đó), điền số điện, nước mới và các khoản phát sinh (tối đa ba khoản mỗi phòng; phòng không tính nước theo đồng hồ thì ô số nước bị khóa, cứ để trống) rồi bấm **Nhập từ Excel**. Web hiện bảng xem trước, bấm **Lập** thì mới lưu. Hàng để trống thì bỏ qua; hàng có lỗi không được lập nhưng không chặn các hàng đúng. Khoản phát sinh dưới 1.000 đ bị báo lỗi. Giá điện nước, tiền phòng và phí hằng tháng luôn lấy từ web, không lấy từ file.

In phiếu: ở **Hóa đơn**, chọn giấy A4 hoặc A5 rồi bấm in. Nhiều phiếu nhỏ được xếp kín trên một tờ, cắt theo đường đứt: cắt dọc theo cột trước, rồi cắt ngang từng phiếu. Trong hộp thoại in, để tỉ lệ 100% và chọn đúng khổ giấy.

## Gửi mail, đăng ký và duyệt

Chưa cài đặt gửi mail thì web không nhận đăng ký và không có "Quên mật khẩu"; đăng nhập vẫn như thường.

1. Dùng một địa chỉ Gmail, bật **Xác minh 2 bước** trong tài khoản Google.
2. Mở https://myaccount.google.com/apppasswords, tạo một **Mật khẩu ứng dụng** (16 chữ cái).
3. Chép `src\NhaTro\email.mau.json` thành `src\NhaTro\email.json` rồi điền:

```json
{
  "Email": {
    "From": "diachi@gmail.com",
    "AppPassword": "abcd efgh ijkl mnop"
  }
}
```

Web tự đọc lại file, không cần tắt mở. **Đừng gửi file này hay Mật khẩu ứng dụng cho ai:** có nó là gửi được thư dưới tên bạn. File không được đưa lên Git. Lộ thì vào trang trên xóa mật khẩu đó và tạo cái mới.

**Đăng ký:** người mới điền họ tên, email, số điện thoại, mật khẩu, rồi nhập mã 6 số nhận qua email. Sau đó tài khoản **chờ duyệt**. Bạn đăng nhập, bấm avatar, chọn **Quản trị** để duyệt hoặc từ chối. Duyệt xong người đó có sẵn "Chi nhánh 1" và nhận thư báo (thư không đi được thì trang báo rõ, bạn tự nhắn họ). Khóa tài khoản thì người đó bị đăng xuất ngay. Bạn chỉ thấy họ tên, email, số điện thoại, ngày đăng ký, trạng thái, số chi nhánh và số phòng của họ.

**Giới hạn:** mã dùng được 10 phút, nhập sai 5 lần thì hủy; gửi lại sau 60 giây; mỗi tài khoản được thử tối đa 25 mã một ngày; tối đa 5 thư một ngày cho mỗi hộp thư và 100 thư một ngày cho cả web, trong đó đăng ký dùng tối đa 60 (thư báo duyệt không bị chặn). Chạm giới hạn thì web không gửi nữa mà người dùng không được báo; nhật ký của web có một dòng cảnh báo. Một tên miền riêng có tối đa 5 tài khoản đang chờ. Viết sai `email.json` thì web vẫn chạy nhưng không gửi được mail. Tối đa 200 tài khoản đang chờ; tài khoản chưa xác nhận quá 24 giờ bị xóa khi có người đăng ký mới.

## Mở trên điện thoại

Một lần duy nhất, mở PowerShell bằng quyền quản trị (chuột phải, **Run as administrator**) trong thư mục này rồi chạy:

```powershell
powershell -ExecutionPolicy Bypass -File .\mo-cho-dien-thoai.ps1
```

Bình thường web chỉ mở trên máy này. Lệnh trên thêm đúng một luật tường lửa (cổng TCP 5287, chỉ mạng **Private**, chỉ máy cùng mạng); khi thấy luật này, `start.ps1` mới nhận kết nối từ wifi. Tắt web rồi chạy lại `start.ps1` một lần, đăng nhập trên máy tính, bấm avatar (góc trên bên phải), chọn **Tài khoản, mật khẩu**, rồi quét mã QR ở mục **Mở trên điện thoại** bằng điện thoại.

Điện thoại và máy tính phải cùng wifi, máy tính phải đang bật và đang chạy web. Kết nối không mã hóa. **Người khác trên cùng wifi có thể đọc được mật khẩu và CCCD của người thuê**, nên đừng dùng trên wifi mà người thuê cũng dùng. Đổi mật khẩu: bấm avatar (góc trên bên phải), chọn **Tài khoản, mật khẩu** (nên đổi ngay trên máy tính); các thiết bị khác sẽ bị đăng xuất. **Đăng xuất mọi thiết bị** cũng đăng xuất cả máy tính lẫn điện thoại. Điện thoại phải đăng nhập lại sau 30 ngày.

**Đóng lại:** chạy lệnh trên với `-Tat` ở cuối, rồi tắt web và chạy lại `start.ps1`: từ đó không máy nào trên wifi vào được. Nếu trong **Allow an app through Windows Firewall** có mục NhaTro thì bỏ dấu chọn luôn; script không đụng tới mục đó.

Nếu Windows hỏi có cho NhaTro qua tường lửa không: chỉ để dấu chọn ở **Private**, bỏ **Public**, rồi bấm Allow. Bấm Cancel thì Windows chặn NhaTro và điện thoại không vào được.

## Mở từ xa qua Internet

```powershell
.\tunnel.ps1
```

Lệnh in ra một link `https://….trycloudflare.com`, mở được từ bất cứ đâu khi máy tính đang bật và đang chạy web. Cần `cloudflared` (`winget install --id Cloudflare.cloudflared`), không cần tài khoản Cloudflare. Mỗi lần chạy là một link mới; tắt hay khởi động lại máy thì link đóng. Đóng ngay:

```powershell
.\tunnel.ps1 -Tat
```

**Ai có link cũng thấy trang đăng nhập (và đăng ký được nếu đã cài gửi mail), và chỉ còn mật khẩu bảo vệ tên, số điện thoại, CCCD của người thuê.** Đặt mật khẩu dài, không dùng ở nơi khác, đừng gửi link cho người khác, và đóng link khi không cần. Dữ liệu đi qua máy chủ Cloudflare. Quá nhiều lần thử mật khẩu thì web từ chối đăng nhập từ xa trong một phút; máy tính đang chạy web không bị ảnh hưởng.

## Sao lưu và khôi phục

```powershell
powershell -ExecutionPolicy Bypass -File .\backup.ps1
```

```powershell
powershell -ExecutionPolicy Bypass -File .\restore.ps1 -File .\backups\TEN-FILE.dump
```

Khôi phục sẽ thay toàn bộ dữ liệu hiện tại (script tự sao lưu trước). Tắt web trước khi khôi phục, xong thì chạy lại `start.ps1`. Tên đăng nhập và mật khẩu cũng trở lại như lúc sao lưu, và mọi thiết bị phải đăng nhập lại. Nên chép thư mục `backups` sang một ổ khác mà chỉ bạn dùng. File sao lưu chứa tên, số điện thoại và CCCD của người thuê, chưa mã hóa: đừng gửi cho ai, và đừng đưa lên mạng nếu chưa nén có đặt mật khẩu.

## Tự bật web và tự sao lưu

```powershell
powershell -ExecutionPolicy Bypass -File .\tu-dong.ps1
```

Từ đó, mỗi lần đăng nhập Windows, web tự bật ngầm (tự mở cả Docker Desktop), không cần mở cửa sổ nào. Mỗi ngày lúc 12:00 dữ liệu được sao lưu vào `backups\tu-dong`, giữ 30 bản mới nhất; máy tắt lúc đó thì sao lưu bù khi mở máy. Các bản sao lưu khác không bị xóa.

- Tắt web: chạy lệnh trên với `-Dung` ở cuối. Cần tắt trước khi khôi phục dữ liệu. Bật lại: chạy lệnh trên.
- Nếu đã mở cho điện thoại thì lần nào tự bật web cũng mở cho wifi, không mã hóa.
- Gỡ hẳn: `-Tat` ở cuối.
- Nhật ký: `logs\sao-luu.log` (sao lưu), `logs\bat-web.log` và `logs\web.log` (web).

Bản sao lưu nằm cùng máy và chưa mã hóa: thỉnh thoảng nên chép sang USB chỉ bạn dùng.

## Khi gặp sự cố

**Quên mật khẩu:** bấm **Quên mật khẩu** ở trang đăng nhập, nhập email, rồi nhập mã nhận được và mật khẩu mới. Mọi thiết bị bị đăng xuất. Tài khoản tạo lần đầu chưa có email: nên thêm ngay ở **Tài khoản, mật khẩu** để dùng được cách này.

Chủ máy chưa cài gửi mail hoặc chưa thêm email thì đặt lại mật khẩu ngay trên máy đang chạy web. Mở PowerShell trong thư mục này (web đã từng chạy bằng `start.ps1`, Docker Desktop đang bật):

```powershell
docker compose up -d --wait
$env:ConnectionStrings__Default = "Host=127.0.0.1;Port=5434;Database=nhatro;Username=nhatro;Password=" + ((Get-Content .env | Where-Object { $_ -like 'POSTGRES_PASSWORD=*' }) -split '=', 2)[1]
cd src\NhaTro
dotnet run -c Release --no-build --no-launch-profile -- --dat-lai-mat-khau
cd ..\..
```

Gõ mật khẩu mới hai lần (không hiện chữ). Lệnh chỉ đổi mật khẩu của tài khoản đầu tiên (quản trị viên), không mở web, không đụng dữ liệu. Chủ trọ khác quên mật khẩu thì dùng email.

**Đừng xóa dòng trong bảng `users`** để đặt lại mật khẩu.

**Thay đồng hồ điện hoặc nước:** số mới nhỏ hơn số cũ nên web không cho lưu. Đổi tên phòng cũ (ví dụ "P101 cũ"), bỏ chọn "Đang cho thuê", rồi thêm phòng P101 mới với số trên đồng hồ mới.

**Không thấy phòng trong tháng cần lập:** phòng đó đã có hóa đơn của tháng sau. Xóa hóa đơn tháng sau trước, rồi lập theo thứ tự.

## Lưu ý

- Dữ liệu nằm trong Docker volume `nha-tro_data`. **Lệnh `docker compose down -v` sẽ xóa hết.**
- File `.env` chứa mật khẩu database, không đưa lên Git. Mất file này thì web không vào được database cũ.
- Database chỉ mở trên máy này. Web cũng vậy, trừ khi đã chạy `mo-cho-dien-thoai.ps1`; khi đó máy cùng mạng nhà vào được, không mã hóa. Không mở ra Internet (đừng chuyển cổng trên router); muốn vậy cần thêm HTTPS.

## Test

```powershell
dotnet test
```

```powershell
cd web; npx pnpm@10.10.0 test
```
