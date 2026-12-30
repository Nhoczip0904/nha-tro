// Common Vietnamese banks that accept VietQR transfers: BIN (6 digits) from the public Napas/VietQR list
// https://api.vietqr.io/v2/banks, read 2026-12-19 (only banks with transferSupported=1; e-wallets and foreign branches left out).
export interface Bank {
  name: string
  shortName: string
  bin: string
}

export const BANKS: Bank[] = [
  { name: 'Ngân hàng TMCP Công thương Việt Nam', shortName: 'VietinBank', bin: '970415' },
  { name: 'Ngân hàng TMCP Ngoại Thương Việt Nam', shortName: 'Vietcombank', bin: '970436' },
  { name: 'Ngân hàng TMCP Đầu tư và Phát triển Việt Nam', shortName: 'BIDV', bin: '970418' },
  { name: 'Ngân hàng Nông nghiệp và Phát triển Nông thôn Việt Nam', shortName: 'Agribank', bin: '970405' },
  { name: 'Ngân hàng TMCP Phương Đông', shortName: 'OCB', bin: '970448' },
  { name: 'Ngân hàng TMCP Quân đội', shortName: 'MBBank', bin: '970422' },
  { name: 'Ngân hàng TMCP Kỹ thương Việt Nam', shortName: 'Techcombank', bin: '970407' },
  { name: 'Ngân hàng TMCP Á Châu', shortName: 'ACB', bin: '970416' },
  { name: 'Ngân hàng TMCP Việt Nam Thịnh Vượng', shortName: 'VPBank', bin: '970432' },
  { name: 'Ngân hàng TMCP Tiên Phong', shortName: 'TPBank', bin: '970423' },
  { name: 'Ngân hàng TMCP Sài Gòn Tài Lộc', shortName: 'Sacombank', bin: '970403' },
  { name: 'Ngân hàng TMCP Phát triển Thành phố Hồ Chí Minh', shortName: 'HDBank', bin: '970437' },
  { name: 'Ngân hàng TMCP Bản Việt', shortName: 'VietCapitalBank', bin: '970454' },
  { name: 'Ngân hàng TMCP Sài Gòn', shortName: 'SCB', bin: '970429' },
  { name: 'Ngân hàng TMCP Quốc tế Việt Nam', shortName: 'VIB', bin: '970441' },
  { name: 'Ngân hàng TMCP Sài Gòn - Hà Nội', shortName: 'SHB', bin: '970443' },
  { name: 'Ngân hàng TMCP Xuất Nhập khẩu Việt Nam', shortName: 'Eximbank', bin: '970431' },
  { name: 'Ngân hàng TMCP Hàng Hải', shortName: 'MSB', bin: '970426' },
  { name: 'Ngân hàng số Timo by Ban Viet Bank (Timo by Ban Viet Bank)', shortName: 'Timo', bin: '963388' },
  { name: 'Ngân hàng TMCP Sài Gòn Công Thương', shortName: 'SaigonBank', bin: '970400' },
  { name: 'Ngân hàng TMCP Bắc Á', shortName: 'BacABank', bin: '970409' },
  { name: 'Ngân hàng TMCP Đại Chúng Việt Nam', shortName: 'PVcomBank', bin: '970412' },
  { name: 'Ngân hàng TNHH MTV Việt Nam Hiện Đại', shortName: 'MBV', bin: '970414' },
  { name: 'Ngân hàng TMCP Quốc Dân', shortName: 'NCB', bin: '970419' },
  { name: 'Ngân hàng TNHH MTV Shinhan Việt Nam', shortName: 'ShinhanBank', bin: '970424' },
  { name: 'Ngân hàng TMCP An Bình', shortName: 'ABBANK', bin: '970425' },
  { name: 'Ngân hàng TMCP Việt Á', shortName: 'VietABank', bin: '970427' },
  { name: 'Ngân hàng TMCP Nam Á', shortName: 'NamABank', bin: '970428' },
  { name: 'Ngân hàng TMCP Thịnh vượng và Phát triển', shortName: 'PGBank', bin: '970430' },
  { name: 'Ngân hàng TMCP Việt Nam Thương Tín', shortName: 'VietBank', bin: '970433' },
  { name: 'Ngân hàng TMCP Bảo Việt', shortName: 'BaoVietBank', bin: '970438' },
  { name: 'Ngân hàng TMCP Đông Nam Á', shortName: 'SeABank', bin: '970440' },
  { name: 'Ngân hàng Hợp tác xã Việt Nam', shortName: 'COOPBANK', bin: '970446' },
  { name: 'Ngân hàng TMCP Lộc Phát Việt Nam', shortName: 'LPBank', bin: '970449' },
  { name: 'Ngân hàng TMCP Kiên Long', shortName: 'KienLongBank', bin: '970452' },
  { name: 'Ngân hàng TNHH Indovina', shortName: 'IndovinaBank', bin: '970434' },
  // CBBank: transferSupported on the public list, added after review. Vikki (970406) and GPBank (970408) are listed with transferSupported=0, so they are left out.
  {
    name: 'Ngân hàng Thương mại trách nhiệm hữu hạn một thành viên Ngoại thương Công nghệ số (Vietcombank Neo Limited)',
    shortName: 'CBBank',
    bin: '970444'
  }
]

export const bankByBin = (bin: string | null | undefined) => BANKS.find((b) => b.bin === bin)
