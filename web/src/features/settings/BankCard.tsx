import { useState, type FormEvent } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { confirmDialog } from '@/components/Dialogs'
import { ErrorBox, Field, selectClass, useAction } from '@/components/forms'
import { QrCode } from '@/components/QrCode'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { bankKey, type BankAccount } from '@/features/invoices/qr'
import { api } from '@/lib/api'
import { BANKS, bankByBin } from '@/lib/banks'
import { Icon } from '@/lib/icons'
import { vietqrPayload } from '@/lib/vietqr'

const EMPTY: BankAccount = { bankBin: null, accountNo: null, accountName: null }
const SAMPLE_AMOUNT = 1000

// Where tenants' transfers go: printed as a QR on slips and shown in the invoice panel.
export function BankCard({ branchId }: { branchId: number }) {
  const BANK_KEY = bankKey(branchId)
  const qc = useQueryClient()
  const query = useQuery({
    queryKey: BANK_KEY,
    queryFn: () => api<BankAccount | null>('GET', `/settings/bank?branchId=${branchId}`)
  })
  const { busy, error, run } = useAction()
  const [ok, setOk] = useState('')
  const saved = query.data ?? EMPTY
  const set = !!(saved.bankBin && saved.accountNo)
  const store = (next: BankAccount | null) => qc.setQueryData(BANK_KEY, next ?? EMPTY)

  const submit = (ev: FormEvent<HTMLFormElement>) => {
    ev.preventDefault()
    setOk('')
    const data = new FormData(ev.currentTarget)
    run(async () => {
      store(
        await api<BankAccount>('PUT', `/settings/bank?branchId=${branchId}`, {
          bankBin: String(data.get('bankBin')),
          accountNo: String(data.get('accountNo')).trim(),
          accountName: String(data.get('accountName')).trim() || null
        })
      )
      setOk('Đã lưu. Phiếu in và hóa đơn chưa thu từ giờ có mã QR này.')
    })
  }
  const clear = async () => {
    if (
      !(await confirmDialog({ title: 'Xóa tài khoản nhận tiền?', body: 'Phiếu in sẽ không còn mã QR.', okText: 'Xóa' }))
    ) {
      return
    }
    setOk('')
    run(async () => {
      await api('PUT', `/settings/bank?branchId=${branchId}`, EMPTY)
      store(EMPTY)
    })
  }
  const bank = bankByBin(saved.bankBin)
  // Never offer an empty form that Save would use to overwrite an account we simply failed to read.
  if (query.data === undefined) {
    return (
      <Card className='bank'>
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-lg'>
            <Icon name='wallet' size={20} />
            Tài khoản nhận tiền
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-3'>
          {query.isError ? (
            <>
              <ErrorBox message={`Không tải được tài khoản nhận tiền. ${query.error.message}`} />
              <Button type='button' variant='outline' className='justify-self-start' onClick={() => query.refetch()}>
                Thử lại
              </Button>
            </>
          ) : (
            <p className='text-sm text-muted-foreground' role='status'>
              Đang tải…
            </p>
          )}
        </CardContent>
      </Card>
    )
  }
  return (
    <Card className='bank'>
      <form
        className='grid gap-6'
        onInput={() => setOk('')}
        onSubmit={submit}
        key={`${saved.bankBin}/${saved.accountNo}/${saved.accountName}`}
      >
        <CardHeader>
          <CardTitle className='flex items-center gap-2 text-lg'>
            <Icon name='wallet' size={20} />
            Tài khoản nhận tiền
          </CardTitle>
        </CardHeader>
        <CardContent className='grid gap-4'>
          {!set && query.isSuccess && <p className='text-sm text-muted-foreground'>Thêm tài khoản để in mã QR.</p>}
          <Field label='Ngân hàng'>
            <select name='bankBin' required defaultValue={saved.bankBin ?? ''} className={selectClass}>
              <option value='' disabled>
                Chọn ngân hàng
              </option>
              {BANKS.map((b) => (
                <option key={b.bin} value={b.bin}>{`${b.shortName} – ${b.name}`}</option>
              ))}
            </select>
          </Field>
          <div className='grid gap-4 sm:grid-cols-2'>
            <Field label='Số tài khoản' hint='6 đến 19 chữ số.'>
              <Input
                name='accountNo'
                required
                inputMode='numeric'
                autoComplete='off'
                pattern='[0-9]{6,19}'
                title='6 đến 19 chữ số'
                maxLength={19}
                defaultValue={saved.accountNo ?? ''}
                className='tabular-nums'
              />
            </Field>
            <Field label='Tên chủ tài khoản' hint='Tự đổi thành chữ in hoa không dấu.'>
              <Input
                name='accountName'
                autoComplete='off'
                maxLength={50}
                placeholder='NGUYEN VAN A'
                defaultValue={saved.accountName ?? ''}
              />
            </Field>
          </div>
          <ErrorBox message={error} />
          <p className='ok text-sm font-medium text-brand-700 empty:hidden dark:text-primary' role='status'>
            {ok}
          </p>
          <div className='flex flex-wrap gap-2'>
            <Button type='submit' disabled={busy}>
              Lưu tài khoản
            </Button>
            {set && (
              <Button type='button' variant='ghost' disabled={busy} onClick={clear}>
                Xóa tài khoản
              </Button>
            )}
          </div>
          {set && (
            <div className='flex items-center gap-4 border-t pt-4'>
              <div className='shrink-0 rounded-md border bg-white p-2'>
                <QrCode
                  size={112}
                  label='QR xem thử 1.000 đ'
                  value={vietqrPayload({
                    bin: saved.bankBin!,
                    account: saved.accountNo!,
                    amount: SAMPLE_AMOUNT,
                    note: 'QR THU'
                  })}
                />
              </div>
              <p className='min-w-0 text-sm text-muted-foreground [overflow-wrap:anywhere]'>
                <strong className='text-foreground'>Xem thử: 1.000 đ.</strong> Quét bằng app ngân hàng để kiểm tra đúng
                tài khoản{bank ? ` ${bank.shortName}` : ''}, đừng chuyển.
              </p>
            </div>
          )}
        </CardContent>
      </form>
    </Card>
  )
}
