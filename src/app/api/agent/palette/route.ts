import { currentStaff } from '@/modules/hdu/api';
import { paletteResponse } from './http';

export async function POST(request: Request) {
  return paletteResponse(await currentStaff(), request);
}
