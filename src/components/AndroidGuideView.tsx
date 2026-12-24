import React, { useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
} from 'lucide-react';
import type { AndroidDeviceInfo } from '../types/mcpack';
import { STORAGE_PATHS } from '../utils/androidDetect';
import { safeCopyText } from '../utils/safeStorage';

interface AndroidGuideViewProps {
  device: AndroidDeviceInfo;
  onBack: () => void;
  onNotify: (message: string, tone?: 'success' | 'info' | 'warning') => void;
}

type GuideTier = 'under9' | '9_10' | '11_15';

const FAQ_ITEMS = [
  {
    q: 'Tại sao báo lỗi "Duplicate pack detected" khi nhập?',
    a: 'Do gói mới trùng header.uuid hoặc module.uuid với một gói đã có trong Minecraft. Mở gói từ màn hình chính và chọn "Tạo UUID mới".',
  },
  {
    q: 'Vì sao không thấy Minecraft trong danh sách "Mở bằng"?',
    a: 'Một số trình quản lý tệp mặc định trên Android 11–14 bỏ qua đuôi .mcpack. Hãy dùng nút "Chia sẻ vào Minecraft" trực tiếp từ ứng dụng hoặc mở qua ZArchiver.',
  },
  {
    q: 'File tải về bị đổi thành .zip?',
    a: 'Đưa file vào mục Nhập gói hoặc Quét máy — ứng dụng sẽ tự nhận diện và xuất lại file mang đúng đuôi .mcpack chuẩn.',
  },
  {
    q: 'Đã nhập nhưng trong game chưa hiện?',
    a: 'Mở Minecraft → Cài đặt → Tài nguyên chung (hoặc chỉnh sửa Thế giới) → Resource Packs / Behavior Packs → Kích hoạt gói vừa nhập.',
  },
];

export const AndroidGuideView: React.FC<AndroidGuideViewProps> = ({
  device,
  onBack,
  onNotify,
}) => {
  const initialTier: GuideTier = device.isBelowMinimum
    ? 'under9'
    : device.storageTier === 'legacy'
      ? '9_10'
      : '11_15';

  const [tier, setTier] = useState<GuideTier>(initialTier);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [copiedPath, setCopiedPath] = useState<string | null>(null);

  const activePaths =
    tier === '9_10' || tier === 'under9'
      ? STORAGE_PATHS.legacy
      : STORAGE_PATHS.scoped;

  const copyPath = async (value: string) => {
    const ok = await safeCopyText(value);
    if (ok) {
      setCopiedPath(value);
      setTimeout(() => setCopiedPath(null), 1600);
      onNotify('Đã sao chép đường dẫn.', 'success');
    } else {
      onNotify('Không thể sao chép tự động.', 'warning');
    }
  };

  return (
    <div className="animate-subtle-rise space-y-5">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl px-2 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-main)] cursor-pointer"
      >
        <ArrowLeft className="h-4 w-4" aria-hidden="true" />
        <span>Quay lại</span>
      </button>

      <h2 className="text-2xl font-bold tracking-tight text-[var(--text-main)]">
        Hướng dẫn Android
      </h2>

      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-1 rounded-xl bg-[var(--bg-subtle)] p-1 w-fit">
          {(
            [
              { id: 'under9', label: 'Dưới Android 9' },
              { id: '9_10', label: 'Android 9 – 10' },
              { id: '11_15', label: 'Android 11 – 15+' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTier(item.id)}
              className={`min-h-[36px] rounded-lg px-3.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                tier === item.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-main)] shadow-xs'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-main)]'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>

        <div className="mt-5 space-y-3 text-sm leading-relaxed text-[var(--text-muted)]">
          {tier === 'under9' && (
            <>
              <p className="font-semibold text-amber-700 dark:text-amber-400">
                Android 8.1 trở xuống chưa đáp ứng đầy đủ yêu cầu hệ thống:
              </p>
              <ol className="space-y-2 pl-4 list-decimal">
                <li>Chrome/WebView cũ trên Android 5–8.1 hạn chế chia sẻ tệp trực tiếp sang Minecraft và quét thư mục.</li>
                <li>Nếu máy hỗ trợ, hãy nâng lên <strong className="text-[var(--text-main)]">Android 9.0 (Pie) trở lên</strong> và cập nhật Chrome.</li>
                <li>Nếu không nâng cấp được, dùng nút <strong className="text-[var(--text-main)]">Tải .mcpack</strong> rồi mở bằng Quản lý tệp/ZArchiver.</li>
              </ol>
            </>
          )}

          {tier === '9_10' && (
            <>
              <p className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Android 9 – 10 (API 28–29): Đạt chuẩn</span>
              </p>
              <ol className="space-y-2 pl-4 list-decimal">
                <li>Mở tab <strong className="text-[var(--text-main)]">Quét máy</strong> và chọn thư mục <span className="font-mono text-xs">Download</span>.</li>
                <li>Nhấn <strong className="text-[var(--text-main)]">Chia sẻ vào Minecraft</strong> và chọn biểu tượng Minecraft.</li>
                <li>Hoặc chép thủ công vào đường dẫn <span className="font-mono text-xs">games/com.mojang/</span> bên dưới.</li>
              </ol>
            </>
          )}

          {tier === '11_15' && (
            <>
              <p className="flex items-center gap-1.5 font-semibold text-emerald-700 dark:text-emerald-400">
                <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Android 11 – 15+ (API 30+): Đạt chuẩn</span>
              </p>
              <ol className="space-y-2 pl-4 list-decimal">
                <li>Từ Android 11, hệ thống hạn chế truy cập trực tiếp vào <span className="font-mono text-xs">Android/data/</span>.</li>
                <li>Quét file từ <span className="font-mono text-xs">Download</span> rồi nhấn <strong className="text-[var(--text-main)]">Chia sẻ vào Minecraft</strong> để chuyển gói an toàn.</li>
              </ol>
            </>
          )}
        </div>

        <div className="mt-6 space-y-1 border-t border-[var(--border-line)] pt-5">
          <p className="mb-2 text-xs font-semibold text-[var(--text-main)]">
            Đường dẫn Minecraft ({tier === '11_15' ? 'Android 11+' : 'Android 9–10'})
          </p>
          <div className="divide-y divide-[var(--border-line)]">
            {[
              { label: 'Resource Packs', path: activePaths.resource },
              { label: 'Behavior Packs', path: activePaths.behavior },
              { label: 'Skin Packs', path: activePaths.skin },
              { label: 'Worlds', path: activePaths.worlds },
            ].map((row) => (
              <div
                key={row.label}
                className="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0">
                  <p className="text-xs text-[var(--text-muted)]">{row.label}</p>
                  <p className="truncate font-mono text-xs text-[var(--text-main)]">
                    {row.path}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => copyPath(row.path)}
                  className="inline-flex min-h-[36px] w-fit shrink-0 items-center gap-1.5 rounded-lg border border-[var(--border-line)] bg-[var(--bg-subtle)] px-3 text-xs font-medium text-[var(--text-main)] hover:opacity-85 whitespace-nowrap cursor-pointer"
                >
                  {copiedPath === row.path ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                      <span>Đã chép</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" />
                      <span>Sao chép</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-[var(--text-main)]">
          Hướng dẫn &amp; chú thích: Mổ xẻ Minecraft (Tính năng thử nghiệm)
        </h3>
        <div className="mt-3 space-y-4 text-xs leading-relaxed text-[var(--text-muted)]">
          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--text-main)]">
              1. Quét trực tiếp ứng dụng Minecraft (Bản APK Android)
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Ở màn hình chính, chọn mục{' '}
                <strong className="text-[var(--text-main)]">
                  Mổ xẻ Minecraft (Thử nghiệm)
                </strong>{' '}
                rồi nhấn{' '}
                <strong className="text-[var(--text-main)]">
                  Quét trực tiếp Minecraft
                </strong>
                .
              </li>
              <li>
                Trên trình duyệt web / PWA, Android và Chrome chặn hoàn toàn quyền đọc
                trực tiếp ứng dụng khác (<span className="font-mono">com.mojang.minecraftpe</span>).
                Khi đóng gói thành <strong className="text-[var(--text-main)]">APK Android</strong>,
                ứng dụng kết nối qua cầu nối gốc (<span className="font-mono">window.MCPackNativeBridge</span>)
                để đọc thẳng tệp APK và thư mục dữ liệu{' '}
                <span className="font-mono">Android/data/com.mojang.minecraftpe/</span>{' '}
                mà không cần kéo thả hay chọn tệp.
              </li>
              <li>
                Cầu nối Android cần cấp quyền{' '}
                <span className="font-mono">QUERY_ALL_PACKAGES</span> (hoặc{' '}
                <span className="font-mono">&lt;queries&gt; com.mojang.minecraftpe</span>)
                và quyền truy cập dữ liệu (<span className="font-mono">SAF / Shizuku</span>{' '}
                trên Android 11+), đồng thời triển khai các hàm{' '}
                <span className="font-mono">detectMinecraftPackage</span>,{' '}
                <span className="font-mono">scanMinecraftApp</span>,{' '}
                <span className="font-mono">readFileText</span>,{' '}
                <span className="font-mono">writeFileText</span>,{' '}
                <span className="font-mono">deleteFile</span>,{' '}
                <span className="font-mono">renameFile</span>.
              </li>
              <li>
                Toàn bộ tệp được sắp xếp vào đúng từng thư mục y như trong máy.
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--text-main)]">
              2. Chỉnh sửa từng dòng code
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Trình soạn thảo hiển thị số dòng đồng bộ, vị trí dòng/cột hiện tại, nút
                xuống dòng, tìm kiếm trong tệp, nhảy tới dòng cụ thể và hỗ trợ phím{' '}
                <span className="font-mono">Tab</span> (thụt 2 dấu cách).
              </li>
              <li>
                Hỗ trợ tạo <strong className="text-[var(--text-main)]">Tệp mới</strong>{' '}
                ngay trong thư mục đang mở,{' '}
                <strong className="text-[var(--text-main)]">Định dạng JSON</strong>,{' '}
                <strong className="text-[var(--text-main)]">Đổi tên</strong>,{' '}
                <strong className="text-[var(--text-main)]">Xóa</strong> và xem trước ảnh (
                <span className="font-mono">.png, .jpg, .jpeg, .webp</span>).
              </li>
              <li>
                Mỗi lần xác nhận lưu thay đổi tốn{' '}
                <strong className="text-[var(--text-main)]">1 token</strong> và luôn hiện
                hộp thoại xác nhận trước. Nếu lỗi hoặc hủy, không trừ token.
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--text-main)]">
              3. Git cục bộ, khôi phục &amp; tải về
            </p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Khi quét xong (hoặc mở gói), ứng dụng tự tạo mốc{' '}
                <strong className="text-[var(--text-main)]">Original</strong>. Mỗi lần sửa
                tệp, thêm, đổi tên hoặc xóa đều tạo một phiên bản mới kèm mã băm ngắn.
              </li>
              <li>
                Chuyển sang tab <strong className="text-[var(--text-main)]">Git</strong>{' '}
                để xem <strong className="text-[var(--text-main)]">Diff</strong> từng dòng (
                <span className="text-emerald-700 dark:text-emerald-400">+</span> /{' '}
                <span className="text-red-700 dark:text-red-400">-</span>),{' '}
                <strong className="text-[var(--text-main)]">Khôi phục</strong> bất kỳ mốc
                nào hoặc{' '}
                <strong className="text-[var(--text-main)]">Khôi phục bản gốc</strong>{' '}
                miễn phí (0 token).
              </li>
              <li>
                Có thể tải miễn phí (0 token) từng tệp bằng{' '}
                <strong className="text-[var(--text-main)]">Tải tệp</strong>, đóng gói lại
                gói vừa sửa bằng{' '}
                <strong className="text-[var(--text-main)]">Xuất gói</strong>, hoặc tải
                toàn bộ tệp đã chỉnh sửa giữ nguyên cấu trúc thư mục qua nút{' '}
                <strong className="text-[var(--text-main)]">
                  Tải về bản đã chỉnh sửa
                </strong>
                .
              </li>
            </ul>
          </div>

          <div className="space-y-1.5">
            <p className="font-semibold text-[var(--text-main)]">4. Lưu ý kỹ thuật</p>
            <ul className="list-disc space-y-1 pl-4">
              <li>
                Giới hạn đọc/sửa tệp văn bản <strong className="text-[var(--text-main)]">2 MB</strong>/tệp, xem trước ảnh <strong className="text-[var(--text-main)]">4 MB</strong>/ảnh và tự bung gói nén tối đa <strong className="text-[var(--text-main)]">30 MB</strong>/gói.
              </li>
              <li>
                Chế độ Diff so sánh tối đa 250 dòng đầu để giữ mượt trên điện thoại.
              </li>
              <li>
                Dữ liệu quét và lịch sử Git tạm lưu tối đa 25 phiên bản (luôn giữ mốc{' '}
                <strong className="text-[var(--text-main)]">Original</strong>) trong phiên
                đang mở; hãy tải bản đã chỉnh sửa trước khi thoát ứng dụng.
              </li>
            </ul>
          </div>
        </div>
      </section>

      <section className="rounded-2xl border border-[var(--border-line)] bg-[var(--bg-surface)] p-5 sm:p-6">
        <h3 className="text-sm font-semibold text-[var(--text-main)]">
          Câu hỏi thường gặp
        </h3>
        <div className="mt-2 divide-y divide-[var(--border-line)]">
          {FAQ_ITEMS.map((item, idx) => {
            const isOpen = openFaq === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaq(isOpen ? null : idx)}
                  aria-expanded={isOpen}
                  className="flex min-h-[48px] w-full items-center justify-between gap-4 py-3 text-left text-sm font-medium text-[var(--text-main)] cursor-pointer"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`h-4 w-4 shrink-0 text-[var(--text-muted)] transition-transform duration-150 ${
                      isOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
                {isOpen && (
                  <p className="pb-3.5 text-xs leading-relaxed text-[var(--text-muted)]">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>
      </section>
    </div>
  );
};
