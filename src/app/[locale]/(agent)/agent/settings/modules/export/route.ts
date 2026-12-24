import { isHdrError } from '@/modules/hdr/api';
import { exportModules } from '@/modules/hdr/api/modules';
import { currentStaff } from '@/modules/hdu/api';

// Действующие модули продукта файлом JSON (план HDR2, 0.1): тот же вид принимает загрузка. Только администратор.
export const dynamic = 'force-dynamic';

const HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };

export async function GET(): Promise<Response> {
  const staff = await currentStaff();
  if (!staff) return new Response(null, { status: 401, headers: HEADERS });
  try {
    return new Response(await exportModules(staff), {
      headers: { ...HEADERS, 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="smartup-hub-modules.json"' },
    });
  } catch (error) {
    if (!isHdrError(error)) throw error;
    return new Response(null, { status: 403, headers: HEADERS });
  }
}
