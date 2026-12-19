import { careMonthResponse } from '@/modules/hdt/api/care-month-http';
import { currentStaff } from '@/modules/hdu/api';

export async function POST(request: Request) {
  return careMonthResponse(await currentStaff(), request, true);
}
